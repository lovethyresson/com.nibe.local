// TEMP(run log): the app's own log lines, also kept in a file in /userdata, so the heating and
// hot water test can be followed from an installed app (no `homey app run` stream, no Athom cloud
// call). JSON lines {t, l: 'log' | 'err', m}. The file sits beside the Heating device's history
// file, under its unguessable name: smart-<hex>.run.jsonl. Past 4 MB it is renamed to
// smart-<hex>.run.jsonl.1, replacing the one before, so the newest 4–8 MB are kept. It is never read
// back: reading the whole 8 MB file for an hourly trim took the heap from 30 to 78 MB, and Homey
// stops the app at about 150 MB (12 Dec). Read over the LAN, older file first:
//   curl http://<homey-ip>/app/com.nibe.local/userdata/smart-<hex>.run.jsonl.1
//   curl http://<homey-ip>/app/com.nibe.local/userdata/smart-<hex>.run.jsonl
// When the app setting run_log_syslog is "host:port", each line is also sent there by UDP as an
// RFC 5424 message, app name com.nibe.local, the JSON line as its text: a syslog server on the
// LAN keeps the whole history and gets the last lines before a crash. UDP has no retry, so the
// file stays as the backup.
// Removed before release with the other TEMP( code.
import {createSocket, Socket} from 'dgram';
import {promises as fs} from 'fs';
import {format} from 'util';

const DIR = '/userdata';
/** Past this the file is renamed to `.1`, replacing the one before. */
export const RUN_LOG_ROTATE_BYTES = 4_000_000;
/** A line longer than this is cut: a stack trace or a dump must not fill the file. */
export const MAX_LINE = 4_000;
/** Lines held until the file is named; the oldest go first. */
export const MAX_PENDING = 2_000;
const FLUSH_MS = 2_000;
const ROTATE_CHECK_MS = 600_000;

export interface RunLine {t: string; l: 'log' | 'err'; m: string}

/** One console call as a line. Pure. */
export function runLine(at: number, level: RunLine['l'], args: unknown[]): RunLine {
    const m = format(...args);
    return {t: new Date(at).toISOString(), l: level, m: m.length > MAX_LINE ? `${m.slice(0, MAX_LINE)}…` : m};
}

/** Whether a file this size is moved aside. Pure. */
export function shouldRotate(bytes: number, limit = RUN_LOG_ROTATE_BYTES): boolean {
    return bytes > limit;
}

/** "host:port" as a syslog target, or undefined. Pure. */
export function syslogTarget(value: unknown): {host: string; port: number} | undefined {
    const m = typeof value === 'string' ? /^([\w.-]+):(\d{1,5})$/.exec(value.trim()) : null;
    const port = m ? Number(m[2]) : NaN;
    return m && port > 0 && port < 65536 ? {host: m[1], port} : undefined;
}

/** One line as an RFC 5424 message: facility user, severity info or error. Pure. */
export function syslogMessage(line: RunLine, json: string): string {
    return `<${line.l === 'err' ? 11 : 14}>1 ${line.t} homey com.nibe.local - - - ${json}`;
}

/** The run log's file, beside a history file. Pure. */
export function runLogName(historyFile: string): string | undefined {
    return /^[\w-]+\.bin$/.test(historyFile) ? historyFile.replace(/\.bin$/, '.run.jsonl') : undefined;
}

interface SettingsLike {get(key: string): unknown; on?(event: 'set', fn: (key: string) => void): unknown}
interface TimersLike {setInterval(fn: () => void, ms: number): any; settings?: SettingsLike}

/** TEMP(run log): the app setting naming the syslog server. env.json does not reach an installed app
 *  (`homey app install` passes it, Homey.env stayed empty, 12 Dec), so it is a setting, set
 *  over the Homey API: PUT /api/manager/apps/app/com.nibe.local/setting/run_log_syslog. */
export const SYSLOG_SETTING = 'run_log_syslog';

let path: string | undefined;
let pending: string[] = [];
let writing: Promise<void> = Promise.resolve();
let started = false;
let syslog: {socket: Socket; host: string; port: number} | undefined;

let syslogNote: string | undefined;
let sendFailed = false;

function send(line: RunLine, json: string) {
    if (!syslog) return;
    const {socket, host, port} = syslog;
    socket.send(syslogMessage(line, json), port, host, (error) => {
        // Said once, into the file only (console would send it again).
        if (error && !sendFailed) pending.push(`${JSON.stringify(runLine(Date.now(), 'err', [`Run log: syslog send failed: ${error.message}`]))}\n`);
        sendFailed = Boolean(error);
    });
}

/** Opens, moves or closes the socket for a setting's value, and says so in `syslogNote`. */
function configureSyslog(value: unknown) {
    const target = syslogTarget(value);
    if (syslog && (!target || target.host !== syslog.host || target.port !== syslog.port)) {
        try { syslog.socket.close(); } catch { /* already closed */ }
        syslog = undefined;
    }
    sendFailed = false;
    if (!target) {
        syslogNote = `Run log: no syslog (${SYSLOG_SETTING} ${value === undefined || value === null ? 'not set' : 'not host:port'}).`;
        return;
    }
    if (syslog) return;
    try {
        const socket = createSocket('udp4');
        socket.on('error', () => undefined);
        socket.unref();
        syslog = {socket, ...target};
        syslogNote = `Run log: also sent to syslog ${target.host}:${target.port}.`;
    } catch (error: any) {
        syslogNote = `Run log: no syslog, the socket failed: ${error?.message ?? error}.`;
    }
}

function flush() {
    if (!path || !pending.length) return;
    const text = pending.join('');
    pending = [];
    const to = path;
    writing = writing.then(() => fs.appendFile(to, text)).catch(() => undefined);
}

/** Only the file's size is read, never its text. */
function rotate() {
    if (!path) return;
    const to = path;
    writing = writing.then(async () => {
        if (shouldRotate((await fs.stat(to)).size)) await fs.rename(to, `${to}.1`);
    }).catch(() => undefined);
}

/** Tees console.log and console.error into the run log. Called once, first thing in the app's
 *  onInit, so every driver and device line after it is kept; they wait until `nameRunLog`. A
 *  write that fails is dropped quietly: logging it would log again. */
export function startRunLog(timers: TimersLike) {
    if (started) return;
    started = true;
    configureSyslog(timers.settings?.get(SYSLOG_SETTING));
    timers.settings?.on?.('set', (key) => {
        if (key !== SYSLOG_SETTING) return;
        configureSyslog(timers.settings?.get(SYSLOG_SETTING));
        console.log(syslogNote);
    });
    const tee = (level: RunLine['l'], original: (...args: any[]) => void) => (...args: any[]) => {
        original(...args);
        try {
            const line = runLine(Date.now(), level, args);
            const json = JSON.stringify(line);
            pending.push(`${json}\n`);
            send(line, json);
            if (pending.length > MAX_PENDING) pending.splice(0, pending.length - MAX_PENDING);
        } catch { /* unserialisable: skip */ }
    };
    console.log = tee('log', console.log.bind(console));
    console.error = tee('err', console.error.bind(console));
    console.log(syslogNote);
    timers.setInterval(flush, FLUSH_MS);
    timers.setInterval(rotate, ROTATE_CHECK_MS);
}

/** The Heating device names the file once it has its history file. The first name stays. */
export function nameRunLog(historyFile: string) {
    if (path) return;
    const name = runLogName(historyFile);
    if (!name) return;
    path = `${DIR}/${name}`;
    // Left by the old read-and-rewrite trim if the app was stopped mid-trim.
    fs.unlink(`${path}.tmp`).catch(() => undefined);
    rotate();
    flush();
}
