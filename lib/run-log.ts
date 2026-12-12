// TEMP(run log): the app's own log lines, also kept in a file in /userdata, so the heating and
// hot water test can be followed from an installed app (no `homey app run` stream, no Athom cloud
// call). JSON lines {t, l: 'log' | 'err', m}. The file sits beside the Heating device's history
// file, under its unguessable name: smart-<hex>.run.jsonl. Past 4 MB it is renamed to
// smart-<hex>.run.jsonl.1, replacing the one before, so the newest 4–8 MB are kept. It is never read
// back: reading the whole 8 MB file for an hourly trim took the heap from 30 to 78 MB, and Homey
// stops the app at about 150 MB (12 Dec). Read over the LAN, older file first:
//   curl http://<homey-ip>/app/com.nibe.local/userdata/smart-<hex>.run.jsonl.1
//   curl http://<homey-ip>/app/com.nibe.local/userdata/smart-<hex>.run.jsonl
// Removed before release with the other TEMP( code.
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

/** The run log's file, beside a history file. Pure. */
export function runLogName(historyFile: string): string | undefined {
    return /^[\w-]+\.bin$/.test(historyFile) ? historyFile.replace(/\.bin$/, '.run.jsonl') : undefined;
}

interface TimersLike {setInterval(fn: () => void, ms: number): any}

let path: string | undefined;
let pending: string[] = [];
let writing: Promise<void> = Promise.resolve();
let started = false;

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
    const tee = (level: RunLine['l'], original: (...args: any[]) => void) => (...args: any[]) => {
        original(...args);
        try {
            pending.push(`${JSON.stringify(runLine(Date.now(), level, args))}\n`);
            if (pending.length > MAX_PENDING) pending.splice(0, pending.length - MAX_PENDING);
        } catch { /* unserialisable: skip */ }
    };
    console.log = tee('log', console.log.bind(console));
    console.error = tee('err', console.error.bind(console));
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
