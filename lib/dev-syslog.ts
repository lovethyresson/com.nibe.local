// Dev logging: on a build installed with the Homey CLI (`homey app install` or `homey app run`),
// every console line of the app, its drivers and devices is also sent by UDP to the syslog server
// named in the app setting `run_log_syslog` ("host:port"). One RFC 5424 message per line, app name
// com.nibe.local, a JSON line {t, l: 'log' | 'err', m} as its text. A syslog server on the LAN then
// keeps the whole history, the last lines before a crash included, with nothing kept on the Homey.
//
// A store install (live or test channel) never sends: the app's origin, read once over the Homey
// API at start (control priority, so the gateway's quiet start does not hold it), must be a devkit one. Until the origin is known the lines wait in memory (the
// newest MAX_PENDING), so the start-up lines are sent too; on a store install they are dropped.
// The setting is read again when it changes. Set it over the Homey API:
//   homey api apps set-app-setting --id com.nibe.local --name run_log_syslog --value 10.136.0.3:5514
import {createSocket, Socket} from 'dgram';
import {promises as fs} from 'fs';
import {format} from 'util';
import {PRIORITY, gatewayFor} from './gateway';

/** The app setting naming the syslog server. env.json does not reach an installed app, so it is a
 *  setting. The name predates dev logging and is kept so a Homey that has it set keeps working. */
export const SYSLOG_SETTING = 'run_log_syslog';
/** A line longer than this is cut: a stack trace or a dump must not fill a datagram. */
export const MAX_LINE = 4_000;
/** Lines held until the origin is known; the oldest go first. */
export const MAX_PENDING = 2_000;

export interface LogLine {t: string; l: 'log' | 'err'; m: string}

/** One console call as a line. Pure. */
export function logLine(at: number, level: LogLine['l'], args: unknown[]): LogLine {
    const m = format(...args);
    return {t: new Date(at).toISOString(), l: level, m: m.length > MAX_LINE ? `${m.slice(0, MAX_LINE)}…` : m};
}

/** "host:port" as a syslog target, or undefined. Pure. */
export function syslogTarget(value: unknown): {host: string; port: number} | undefined {
    const m = typeof value === 'string' ? /^([\w.-]+):(\d{1,5})$/.exec(value.trim()) : null;
    const port = m ? Number(m[2]) : NaN;
    return m && port > 0 && port < 65536 ? {host: m[1], port} : undefined;
}

/** One line as an RFC 5424 message: facility user, severity info or error. Pure. */
export function syslogMessage(line: LogLine, json: string): string {
    return `<${line.l === 'err' ? 11 : 14}>1 ${line.t} homey com.nibe.local - - - ${json}`;
}

/** Whether an app with this origin is a pre-release build: installed or run with the Homey CLI
 *  (`devkit_install`, `devkit_run`). Anything else, or no answer, is a store install. Pure. */
export function isDevBuild(origin: unknown): boolean {
    return typeof origin === 'string' && origin.startsWith('devkit');
}

/** The files the old run log left in /userdata, removed at start. Pure. */
export function isOldRunLog(name: string): boolean {
    return /^[\w-]+\.run\.jsonl(\.1|\.tmp)?$/.test(name);
}

interface HomeyLike {
    manifest: {id: string};
    settings: {get(key: string): unknown; on(event: 'set', fn: (key: string) => void): unknown};
}

let started = false;
/** undefined while the origin is unknown, then whether this build sends. */
let dev: boolean | undefined;
let pending: [LogLine, string][] = [];
let syslog: {socket: Socket; host: string; port: number} | undefined;
/** The console before the tee: a note about sending itself must not be sent. */
let quiet: (...args: any[]) => void = () => undefined;
let sendFailed = false;

function send(line: LogLine, json: string) {
    if (!syslog) return;
    const {socket, host, port} = syslog;
    // UDP: a lost line is lost. The first failure in a row is said once, to Homey's own log only.
    socket.send(syslogMessage(line, json), port, host, (error) => {
        if (error && !sendFailed) quiet(`Dev logging: sending to ${host}:${port} failed: ${error.message}`);
        sendFailed = Boolean(error);
    });
}

/** Opens, moves or closes the socket for the setting's value, and returns what to say about it. */
function configure(value: unknown): string {
    const target = syslogTarget(value);
    if (syslog && (!target || target.host !== syslog.host || target.port !== syslog.port)) {
        try { syslog.socket.close(); } catch { /* already closed */ }
        syslog = undefined;
    }
    sendFailed = false;
    if (!target) return `Dev logging: off (${SYSLOG_SETTING} ${value == null ? 'not set' : 'not host:port'}).`;
    if (syslog) return `Dev logging: to syslog ${target.host}:${target.port}.`;
    try {
        const socket = createSocket('udp4');
        socket.on('error', () => undefined);
        socket.unref();
        syslog = {socket, ...target};
        return `Dev logging: to syslog ${target.host}:${target.port}.`;
    } catch (error: any) {
        return `Dev logging: off, the socket failed: ${error?.message ?? error}.`;
    }
}

/** Removes the old run log's files from /userdata. Errors are ignored: there may be none. */
async function removeOldRunLog() {
    for (const name of await fs.readdir('/userdata').catch(() => [] as string[]))
        if (isOldRunLog(name)) await fs.unlink(`/userdata/${name}`).catch(() => undefined);
}

/** Tees console.log and console.error. Called once, first thing in the app's onInit, so every
 *  driver and device line after it is caught. */
export function startDevSyslog(homey: HomeyLike) {
    if (started) return;
    started = true;
    removeOldRunLog().catch(() => undefined);
    const tee = (level: LogLine['l'], original: (...args: any[]) => void) => (...args: any[]) => {
        original(...args);
        if (dev === false) return;
        try {
            const line = logLine(Date.now(), level, args);
            const json = JSON.stringify(line);
            if (dev) { send(line, json); return; }
            pending.push([line, json]);
            if (pending.length > MAX_PENDING) pending.splice(0, pending.length - MAX_PENDING);
        } catch { /* unserialisable: skip */ }
    };
    quiet = console.log.bind(console);
    console.log = tee('log', console.log.bind(console));
    console.error = tee('err', console.error.bind(console));
    gatewayFor(homey).call((api: any) => api.apps.getApp({id: homey.manifest.id}), PRIORITY.control)
        .then((app: any) => ({origin: app?.origin as unknown}), (error: any) => ({error: String(error?.message ?? error)}))
        .then((read: {origin?: unknown; error?: string}) => {
            dev = isDevBuild(read.origin);
            const held = pending;
            pending = [];
            // Said either way, so a dev build that stays off says why; on a store build it is one line.
            if (!dev) {
                console.log(read.error ? `Dev logging: off, the app's origin could not be read: ${read.error}.`
                    : `Dev logging: off (origin ${String(read.origin)}, not a Homey CLI install).`);
                return;
            }
            const note = configure(homey.settings.get(SYSLOG_SETTING));
            for (const [line, json] of held) send(line, json);
            console.log(note);
            homey.settings.on('set', (key) => {
                if (key === SYSLOG_SETTING) console.log(configure(homey.settings.get(SYSLOG_SETTING)));
            });
        });
}
