// TEMP(mem): memory once a minute, to find what makes Homey stop the app with no error (11 Dec:
// crashes at 12:27, 14:31 and 16:36 UTC, crash journal empty, the same silence as the memory
// stops of 20–21 Nov). V8's own figures every minute; every 5 minutes also Homey's figure for the
// app, the one it stops the app on. Remove before the release is packaged (tasks/todo.md).
import {readFileSync} from 'fs';
import {getHeapSpaceStatistics, getHeapStatistics} from 'v8';
import {PRIORITY, gatewayFor} from './gateway';

const mb = (v: number) => Math.round(v / 1048576);

/** Homey's sandbox refuses process.memoryUsage() (no resident set size): V8's own figures. */
function heap(): string {
    try {
        const h = getHeapStatistics();
        // The young generation: one fit on the app's thread grew it to 32 MB (fit-worker.ts).
        const young = getHeapSpaceStatistics().find((s) => s.space_name === 'new_space')?.space_size ?? NaN;
        return `heap ${mb(h.used_heap_size)}/${mb(h.total_heap_size)} MB, young ${mb(young)}, external ${mb(h.external_memory)}, malloc ${mb(h.malloced_memory)}`;
    } catch (error: any) {
        return `heap n/a (${error?.message ?? error})`;
    }
}

/** The process's own memory map, where the sandbox lets it be read: anonymous memory outside the
 *  heap grew 130 → 145 MB with the heap flat (12 Dec), and this says which kind it is. */
function proc(): string {
    const parts: string[] = [];
    try {
        const status = readFileSync('/proc/self/status', 'utf8');
        for (const key of ['VmRSS', 'RssAnon', 'RssFile', 'RssShmem', 'VmData', 'Threads']) {
            const m = status.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
            if (m) parts.push(`${key} ${key === 'Threads' ? m[1] : Math.round(+m[1] / 1024)}`);
        }
    } catch (error: any) {
        parts.push(`status n/a (${error?.code ?? error?.message ?? error})`);
    }
    try {
        const rollup = readFileSync('/proc/self/smaps_rollup', 'utf8');
        for (const key of ['Private_Dirty', 'Anonymous', 'Swap']) {
            const m = rollup.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
            if (m) parts.push(`${key} ${Math.round(+m[1] / 1024)}`);
        }
    } catch { /* not readable here */ }
    return parts.join(', ');
}

/** Intl objects made since start: each holds ICU memory outside the heap (lib/intl.ts). */
let intlMade = 0;
function countIntl() {
    for (const name of ['DateTimeFormat', 'NumberFormat', 'Collator', 'PluralRules', 'RelativeTimeFormat', 'ListFormat'] as const) {
        const Original = (Intl as any)[name];
        if (typeof Original !== 'function') continue;
        const Counted = function (this: any, ...args: any[]) { intlMade++; return new Original(...args); } as any;
        Counted.prototype = Original.prototype;
        Counted.supportedLocalesOf = Original.supportedLocalesOf;
        try { (Intl as any)[name] = Counted; } catch { /* frozen */ }
    }
}

export function startMemProbe(homey: any) {
    countIntl();
    let minute = 0;
    homey.setInterval(() => {
        // A timer callback that throws ends the app: nothing here may.
        try {
            const line = `TEMP(mem) ${heap()}; ${proc()}; Intl made ${intlMade}`;
            if (minute++ % 5 !== 0) { homey.app?.log?.(line); return; }
            gatewayFor(homey).call((api: any) => api.apps.getAppUsage({id: homey.manifest.id}), PRIORITY.background)
                .then((usage: any) => homey.app?.log?.(`${line}; Homey ${mb(usage?.mem?.rss ?? usage?.mem ?? NaN)} MB rss, ${mb(usage?.mem?.pss ?? NaN)} pss`))
                .catch((error: any) => homey.app?.log?.(`${line}; Homey n/a (${error?.message ?? error})`));
        } catch (error: any) {
            homey.app?.error?.('TEMP(mem) failed:', error?.message ?? error);
        }
    }, 60_000);
}
