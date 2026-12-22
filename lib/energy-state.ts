// Device-local energy and COP accounting. Persistence and capability updates
// belong to the host. All inputs here are kWh and epoch milliseconds.
export type CopSample = {t: number; p: number; u: number};
const WINDOW_MS = 30 * 24 * 3600_000;
const SNAPSHOT_MS = 6 * 3600_000;
const SAVE_STEP = 0.01;

export class EnergyMeter {
    private total = 0;
    private saved = 0;

    get kwh() { return this.total; }

    restore(kwh: number) {
        this.saved = this.total = kwh;
    }

    add(delta: number) { this.total += delta; }
    needsSave(force = false) { return force ? this.total !== this.saved : Math.abs(this.total - this.saved) >= SAVE_STEP; }
    savedAt(kwh: number) { this.saved = kwh; }
}

export class CopState {
    private produced: number | null = null;
    private used: number | null = null;
    private lastCounter: number | null = null;
    private history?: CopSample[];
    private accumulated = 0;
    private saved = 0;
    private live = false;
    private source?: number;

    get productionKwh() { return this.accumulated; }
    get measuring() { return this.live; }
    get productionAddress() { return this.source; }

    restoreProduction(kwh: number) {
        this.accumulated = this.saved = kwh;
        this.lastCounter = null;
    }

    needsSave(force = false) { return force ? this.accumulated !== this.saved : this.accumulated - this.saved >= SAVE_STEP; }
    savedAt(kwh: number) { this.saved = kwh; }

    resetHistory() {
        this.history = [];
    }

    selectSource(address: number) {
        this.source = address;
        this.lastCounter = null;
    }

    powerGap() {
        this.live = false;
        this.productionGap();
    }

    productionGap() { this.lastCounter = null; }

    disconnect() {
        this.powerGap();
        this.produced = this.used = null;
    }

    // Main has a paired set of lifetime counters and needs no allocator.
    mainCounter(kind: 'produced' | 'used', value: number | null): boolean {
        const previous = this[kind];
        this[kind] = value;
        return previous !== null && value !== null && value < previous;
    }

    editMeter(kwh: number) {
        this.used = kwh;
        this.productionGap();
    }

    allocate(kwh: number) {
        this.live = true;
        this.used = kwh;
    }

    // A pump's delivered-energy counter runs even while the app is offline.
    // Only advance across two consecutive covered observations. In particular,
    // a counter received DURING a power gap cannot seed the next interval.
    functionCounter(value: number | null): boolean {
        const previous = this.lastCounter;
        this.lastCounter = this.live ? value : null;
        const reset = previous !== null && value !== null && value < previous;
        if (previous !== null && value !== null && this.live && !reset)
            this.accumulated += value - previous;
        this.produced = this.accumulated;
        return reset;
    }

    // Load the existing Homey sample format once. Return a detached snapshot
    // only when the six-hour history needs to be saved.
    estimate(now: number, load: () => readonly CopSample[]) {
        if (this.produced === null || this.used === null) return;
        const samples = this.history ??= [...load()];
        const latest = samples[samples.length - 1];
        if (latest && (latest.t > now || latest.p > this.produced || latest.u > this.used))
            samples.length = 0;
        const last = samples[samples.length - 1];
        let changed = false;
        if (!last || now - last.t >= SNAPSHOT_MS) {
            samples.push({t: now, p: this.produced, u: this.used});
            changed = true;
        }
        while (samples.length > 2 && now - samples[1].t > WINDOW_MS) {
            samples.shift();
            changed = true;
        }
        const reference = samples.find(s => now - s.t <= WINDOW_MS) ?? samples[0];
        const produced = this.produced - reference.p;
        const used = this.used - reference.u;
        const value = used > 0.1 && produced >= 0 ? Math.round((produced / used) * 100) / 100 : null;
        return {value, save: changed ? [...samples] : undefined};
    }
}
