// Input adapters for captures from ONE S-series installation per file.
// Keys are Modbus table + logical address. Keep the two register spaces separate.
export interface Frame {
    at: number;
    raw: Record<string, number>;
    litres?: number;
    isolated?: boolean;
    faultStep?: number;
}
export interface Capture {
    kind: 'tank' | 'csv' | 'log' | 'faults';
    frames: Frame[];
    skipped: number;
}

const scaled = (value: number, width = 16) => {
    const n = Math.round(value * 10);
    if (!Number.isFinite(value) || n < -(2 ** (width - 1)) || n >= 2 ** (width - 1))
        throw new Error('Value outside register range');
    return n < 0 ? 2 ** width + n : n;
};

function tank(line: string): Frame | undefined {
    const row = JSON.parse(line);
    if (!Number.isInteger(row.prio)) return;
    const raw: Record<string, number> = {i1028: row.prio};
    for (const [field, key] of Object.entries({bt6: 'i9', bt7: 'i8', heat: 'i1575', hz: 'i1046', stop62: 'h62'}))
        if (row[field] != null) raw[key] = scaled(row[field], field === 'heat' ? 32 : 16);
    // The trace records a boolean. Reconstruct only on/off, never a boost duration.
    if (row.more === 0 || row.more === 1) raw.h697 = row.more * 2;
    return {at: Date.parse(row.t), raw, litres: row.litres};
}

// live.csv is one record per line. Commas in quoted status messages are common.
function fields(line: string) {
    return Array.from((line + ',').matchAll(/(?:"((?:[^"]|"")*)"|([^,]*)),/g), m => m[1] ?? m[2]);
}

function heating(line: string, header: string[]): Frame | undefined {
    const cells = fields(line);
    if (cells.length !== header.length) throw new Error('Incomplete CSV row');
    const raw: Record<string, number> = {};
    // Heating's measure_power is already attributed. It cannot stand in for
    // either of the pump power sources. The selected room/zone is also unknown.
    for (const [field, key] of Object.entries({bt1: 'i1', bt1_avg: 'i37', supply: 'i5',
        calc_supply: 'i1017', dm: 'h11'})) {
        const cell = cells[header.indexOf(field)];
        if (cell?.trim()) raw[key] = scaled(Number(cell), field === 'dm' ? 32 : 16);
    }
    if (Object.keys(raw).length) return {at: Date.parse(cells[header.indexOf('ts')]), raw};
}

export const captureKeys = new Set(['i1028', 'i3804', 'h697', 'i2305', 'i2166', 'i1975', 'i8', 'i9',
    'i1575', 'i1', 'i5', 'i37', 'i1017', 'h11', 'i1046', 'h62']);

// Raw sample bursts from syslog and old console dumps. Never integrate
// between event-only lines. A priority headline alone can be post-correction.
function logs(lines: string[]): Frame[] {
    const points: Frame[] = [];
    let burst: Frame | undefined;
    const add = (at: number, key: string, raw: number) => {
        if (!captureKeys.has(key)) return;
        if (!burst || at < burst.at || at - burst.at > 1500) {
            burst = {at, raw: {}};
            points.push(burst);
        }
        // A disagreement within a burst is ambiguous. There is no poll ID.
        if (key in burst.raw && burst.raw[key] !== raw) burst.raw[key] = NaN;
        else burst.raw[key] = raw;
    };
    for (const line of lines) {
        const json = line.startsWith('{') ? JSON.parse(line) : undefined;
        const text: string = json?.m ?? line;
        const at = Date.parse(json?.t ?? text.split(' ', 1)[0]);
        if (!Number.isFinite(at)) continue;
        const pair = text.match(/3804 change: raw=(\d+) .*1028 currently raw=(\d+)/)
            ?? text.match(/Priority change: raw=(\d+) .*1028 itself still reads (\d+); corrected via 3804/);
        if (pair) {
            points.push({at, isolated: true, raw: {i3804: Number(pair[1]), i1028: Number(pair[2])}});
            continue;
        }
        const sample = text.match(/Read sample \d+\/\d+ ([\w.]+) NIBE=(\d+): .*FC([34]) address=(\d+) count=([12]) words=\[([0-9a-fx, ]+)\]/i);
        if (sample && !sample[1].startsWith('__') && sample[2] === sample[4]) {
            const words = sample[6].split(',').map(Number);
            if (words.length === Number(sample[5]))
                add(at, (sample[3] === '4' ? 'i' : 'h') + sample[2], words[0] + (words[1] ?? 0) * 65536);
        }
        for (const m of text.matchAll(/ (\d+) ([\w.]+)=[^|]*?\(raw (\d+)\)/g)) {
            const table = m[2] === 'alarm_text_NIBE' ? 'i' : m[2].match(/\.([ih])\d+/)?.[1];
            if (table) add(at, table + m[1], Number(m[3]));
        }
    }
    return points.filter(frame => {
        for (const key of Object.keys(frame.raw))
            if (!Number.isFinite(frame.raw[key])) delete frame.raw[key];
        return frame.raw.i1028 !== undefined;
    }).sort((a, b) => a.at - b.at);
}

// A labelled counterfactual, kept completely separate from observed data.
// Take the first boosted sample of each observed charge. Leave its tank and
// boost inputs intact and simulate four polls with 1028 stuck at idle.
export function injectFaults(tank: Capture): Capture {
    if (tank.kind !== 'tank') throw new Error('Expected a tank trace');
    const frames: Frame[] = [];
    tank.frames.forEach(({at, raw}, i) => {
        if (startsSegment(tank, i) || tank.frames[i - 1].raw.i1028 === 20
            || raw.i1028 !== 20 || raw.h697 !== 2) return;
        [20, undefined, 20, 10].forEach((secondary, faultStep) => {
            const copy = {...raw, i1028: 10};
            if (secondary !== undefined) Object.assign(copy, {i3804: secondary});
            frames.push({at: at + faultStep * 5000, raw: copy, faultStep});
        });
    });
    if (!frames.length) throw new Error('No observed boost starts');
    return {kind: 'faults', frames, skipped: 0};
}

export function parseCapture(kind: Capture['kind'], text: string): Capture {
    if (kind === 'faults') return injectFaults(parseCapture('tank', text));
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const header = kind === 'csv' ? fields(lines.shift() ?? '') : [];
    const frames = kind === 'log' ? logs(lines)
        : lines.map(l => kind === 'csv' ? heating(l, header) : tank(l)).filter((x): x is Frame => !!x);
    if (!frames.length) throw new Error('No usable ' + kind + ' samples');
    frames.forEach((frame, i) => {
        if (!Number.isFinite(frame.at) || (i && frame.at <= frames[i - 1].at && kind !== 'log'))
            throw new Error('Invalid or non-increasing timestamp at sample ' + (i + 1));
    });
    return {kind, frames, skipped: kind === 'log' ? 0 : lines.length - frames.length};
}

export function startsSegment(capture: Capture, i: number) {
    const frame = capture.frames[i], prev = capture.frames[i - 1];
    if (!prev || frame.isolated || prev.isolated) return true;
    const gap = frame.at - prev.at;
    return frame.faultStep === 0 || gap <= 0 || gap > {tank: 90000, csv: 180000, log: 15000, faults: 5000}[capture.kind];
}
