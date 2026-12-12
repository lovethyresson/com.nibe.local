// TEMP(mem): memory once a minute, to find what makes Homey stop the app with no error (11 Dec:
// crashes at 12:27, 14:31 and 16:36 UTC, crash journal empty, the same silence as the memory
// stops of 20–21 Nov). V8's own figures every minute; every 5 minutes also Homey's figure for the
// app, the one it stops the app on. Remove before the release is packaged (tasks/todo.md).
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

export function startMemProbe(homey: any) {
    let minute = 0;
    homey.setInterval(() => {
        // A timer callback that throws ends the app: nothing here may.
        try {
            const line = `TEMP(mem) ${heap()}`;
            if (minute++ % 5 !== 0) { homey.app?.log?.(line); return; }
            gatewayFor(homey).call((api: any) => api.apps.getAppUsage({id: homey.manifest.id}), PRIORITY.background)
                .then((usage: any) => homey.app?.log?.(`${line}; Homey ${mb(usage?.mem?.rss ?? usage?.mem ?? NaN)} MB rss, ${mb(usage?.mem?.pss ?? NaN)} pss`))
                .catch((error: any) => homey.app?.log?.(`${line}; Homey n/a (${error?.message ?? error})`));
        } catch (error: any) {
            homey.app?.error?.('TEMP(mem) failed:', error?.message ?? error);
        }
    }, 60_000);
}
