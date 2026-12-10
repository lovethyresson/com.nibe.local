// TEMP(run log): the app's own log lines, also kept in a file in /userdata, so the heating and
// hot water test can be followed from an installed app (no `homey app run` stream, no Athom cloud
// call). JSON lines {t, l: 'log' | 'err', m}, the last 14 days, at most 8 MB. The file sits beside the Heating
// device's history file, under its unguessable name: smart-<hex>.run.jsonl. Read over the LAN:
//   curl http://<homey-ip>/app/com.nibe.local/userdata/smart-<hex>.run.jsonl
// Removed before release with the other TEMP( code.
import {promises as fs} from 'fs';
import {format} from 'util';

const DIR = '/userdata';
/** Lines older than this go at the hourly trim. */
export const RUN_LOG_KEEP_MS = 14 * 24 * 3_600_000;
/** And the file never keeps more than this: the oldest lines go first. */
export const RUN_LOG_MAX_BYTES = 8_000_000;
/** A line longer than this is cut: a stack trace or a dump must not fill the file. */
export const MAX_LINE = 4_000;
/** Lines held until the file is named; the oldest go first. */
export const MAX_PENDING = 2_000;
const FLUSH_MS = 2_000;
const TRIM_MS = 3_600_000;

export interface RunLine {t: string; l: 'log' | 'err'; m: string}

/** One console call as a line. Pure. */
export function runLine(at: number, level: RunLine['l'], args: unknown[]): RunLine {
    const m = format(...args);
    return {t: new Date(at).toISOString(), l: level, m: m.length > MAX_LINE ? `${m.slice(0, MAX_LINE)}…` : m};
}

/** The lines still inside the window and the size cap, as file text. Lines that do not parse
 *  go. Pure. */
export function keptText(text: string, now: number, keepMs = RUN_LOG_KEEP_MS, maxBytes = RUN_LOG_MAX_BYTES): string {
    const kept = text.split('\n').filter((line) => {
        if (!line) return false;
        try { return now - Date.parse(JSON.parse(line).t) <= keepMs; } catch { return false; }
    });
    let bytes = 0;
    let from = kept.length;
    while (from > 0 && bytes + Buffer.byteLength(kept[from - 1]) + 1 <= maxBytes) bytes += Buffer.byteLength(kept[--from]) + 1;
    const out = kept.slice(from);
    return out.length ? `${out.join('\n')}\n` : '';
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

function trim() {
    if (!path) return;
    const to = path;
    writing = writing.then(async () => {
        const text = await fs.readFile(to, 'utf8');
        await fs.writeFile(`${to}.tmp`, keptText(text, Date.now()));
        await fs.rename(`${to}.tmp`, to);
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
    timers.setInterval(trim, TRIM_MS);
}

/** The Heating device names the file once it has its history file. The first name stays. */
export function nameRunLog(historyFile: string) {
    if (path) return;
    const name = runLogName(historyFile);
    if (!name) return;
    path = `${DIR}/${name}`;
    trim();
    flush();
}
