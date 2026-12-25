// Compare the worktree to a trusted local git revision, without switching branches.
// Usage: node --import tsx dev/qualification/replay.ts <ref> tank=<file> csv=<file> log=<file> ...
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {setImmediate as tick} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {Dir, Register} from '../../lib/registers';
import type {PumpObservation} from '../../lib/pump-observation';
import type {PumpRuntime} from '../../lib/pump-runtime';
import type {ModelProfile} from '../../lib/profile';
import type {HotwaterRun} from '../../lib/hotwater-runs';
import {Capture, captureKeys, Frame, parseCapture, startsSegment} from './history';
import {deviceClass, makeDevice} from './homey';

const root = path.resolve(__dirname, '../..');
const key = (r: Register) => (r.direction === Dir.In ? 'i' : 'h') + r.address;
interface Outcome {
    values: Record<string, unknown>;
    running?: boolean;
    run: HotwaterRun | null;
    writes: number[][];
    allocation: [string, number, number][];
    priorityCache?: number;
    announcements: (number | undefined)[][];
}

function engine(directory: string, time: () => number) {
    // Frames drive the poll directly. Disable scheduling and fail closed if a
    // future implementation ever tries to open a live link during replay.
    const runtime: PumpRuntime = {
        clock: {now: time, elapsed: time, after: () => () => {}, every: () => () => {}},
        createLink() { throw new Error('Offline replay cannot open a socket'); }
    };
    const {PumpConnection} = require(directory + '/lib/connection');
    const {sProfile: profile}: {sProfile: ModelProfile} = require(directory + '/drivers/nibe_s/profile');
    const {HotwaterRunRecorder} = require(directory + '/lib/hotwater-runs');
    const Device = deviceClass(directory);
    const registers = profile.registers.filter(r => captureKeys.has(key(r)) && !r.secondary && !r.picker
        && (r.address !== 697 || r.bool));
    const priority = profile.role.priorityRegisterName!;
    return () => {
        let frame: Frame, error: Error | undefined;
        let values: Record<string, unknown>, running: boolean | undefined;
        let run: HotwaterRun | null, completions: number;
        let writes: number[][], allocation: [string, number, number][], announcements: (number | undefined)[][];
        // No socket ever exists. Substitute I/O below the production poll, keeping
        // both releases' real constructor, register table, dispatch and reset logic.
        class Offline extends PumpConnection {
            constructor() { super('offline.invalid', profile, profile.transport, runtime); }
            openSocket() {}
            async readRegisterRaw(r: Register) { return frame.raw[key(r)]; }
            async writeSingleRegister(address: number, raw: number, valid?: () => boolean) {
                if (!valid || valid()) writes.push([address, raw]);
            }
            async writeMultipleRegisters() { error = new Error('Unexpected multi-word command'); }
            log(message: string) { if (/failed/i.test(message)) error = new Error(message); }
        }
        const c = new Offline();
        const device = makeDevice(Device, profile, c as any, 'hotwater');
        const recorder = new HotwaterRunRecorder();
        for (const role of ['main', 'hotwater', 'heating', 'pool', 'cooling']) {
            const main = role === 'main';
            c.attach({
                role, wantedRegisters: () => main ? registers : [], pollSeconds: () => 5,
                onConnectionDown() {}, onConnectionUp() {},
                onRegisterRaw(r: Register, raw: number) {
                    values[key(r)] = r.name === priority ? raw : device.fromRegisterValue(r, raw);
                },
                onEnergy(kwh: number, watts: number) {
                    if (kwh || watts) allocation.push([role, kwh, watts]);
                },
                onPriorityChange(from: number | undefined, to: number | undefined) {
                    if (main) announcements.push([from, to]);
                },
                onPollComplete(names: PumpObservation | Set<string>) {
                    if (!main) return;
                    completions++;
                    running = device.hotwaterHeating(names);
                    if (running !== undefined) run = recorder.feed({
                        at: frame.at, running, topC: values.i8 ?? null, lowerC: values.i9 ?? null,
                        counterKwh: values.i1575 ?? null, litresShown: frame.litres ?? null
                    });
                }
            });
        }
        c.connected = true;
        return async (next: Frame): Promise<Outcome> => {
            frame = next;
            values = {};
            running = undefined;
            run = null;
            completions = 0;
            allocation = [];
            writes = [];
            announcements = [];
            c.poll();
            await tick();
            if (error) throw error;
            assert.ok(!c.polling && !(c.commandPending?.() ?? c.commands) && completions === 1, 'Incomplete offline poll');
            return {values, running, run, writes, allocation,
                priorityCache: c.lastRawFor(priority), announcements};
        };
    };
}

const totals = () => ({decoded: 0, cycles: 0, producedKwh: 0, resets: 0, resetsDuringInjectedGap: 0, measuredIntervals: 0,
    meteredKwh: 0, priorityDisagreements: 0, transitions: 0});
function count(sum: ReturnType<typeof totals>, result: Outcome, frame: Frame) {
    sum.decoded += Object.keys(result.values).length;
    if (result.run) {
        sum.cycles++;
        sum.producedKwh = Math.round((sum.producedKwh + result.run.kwh) * 10) / 10;
    }
    sum.resets += result.writes.length;
    if (frame.faultStep === 1) sum.resetsDuringInjectedGap += result.writes.length;
    sum.transitions += result.announcements.filter(([from]) => from !== undefined).length;
    if (result.values.i1028 !== undefined && result.values.i1028 !== result.priorityCache)
        sum.priorityDisagreements++;
    for (const [, kwh] of result.allocation) {
        if (kwh > 0) sum.measuredIntervals++;
        sum.meteredKwh += kwh;
    }
}

export async function compare(capture: Capture, baseline: string, candidate = root) {
    let now = 0;
    const time = () => now;
    const old = engine(baseline, time), current = engine(candidate, time);
    let a!: ReturnType<typeof old>, b!: ReturnType<typeof current>;
    const changes: Record<string, number> = {};
    const examples: {at: string; field: string; before: unknown; after: unknown}[] = [];
    const before = totals(), after = totals();
    const coverage = {segments: 0, primary: 0, pairedPriority: 0, boost: 0, power: 0, starts: 0, resetEdges: 0};
    let previous: number | undefined;
    // Only the pre-runtime 1.6.1 baseline needs the legacy clock shim. The
    // candidate always gets its own recorded clock, including in parallel tests.
    const legacy = !['.js', '.ts'].some(ext => fs.existsSync(path.join(baseline, 'lib/pump-runtime' + ext)));
    const real = Object.getOwnPropertyDescriptor(performance, 'now');
    if (legacy) Object.defineProperty(performance, 'now', {configurable: true, value: time});
    try {
        for (const [i, frame] of capture.frames.entries()) {
            now = frame.at;
            if (startsSegment(capture, i)) {
                a = old();
                b = current();
                previous = undefined;
                coverage.segments++;
            }
            const {i1028, i3804, h697, i2305, i2166} = frame.raw;
            if (i1028 !== undefined) coverage.primary++;
            if (i1028 !== undefined && i3804 !== undefined) coverage.pairedPriority++;
            if (h697 !== undefined) coverage.boost++;
            const powered = i2305 !== undefined || i2166 !== undefined;
            if (powered) coverage.power++;
            if (previous !== undefined && previous !== 20 && i1028 === 20) coverage.starts++;
            if (previous === 20 && i1028 === 10) coverage.resetEdges++;
            previous = i1028;
            const x = await a(frame), y = await b(frame);
            count(before, x, frame);
            count(after, y, frame);
            if (capture.kind === 'faults')
                assert.deepEqual(y.writes, frame.faultStep === 3 ? [[697, 0]] : [], 'Unsafe or missing reset');
            for (const field of Object.keys(x) as (keyof Outcome)[]) {
                if (isDeepStrictEqual(x[field], y[field])) continue;
                // Unrecorded power is not evidence that the actual pump had no
                // power reading. Report this counterfactual separately.
                const name = field === 'announcements' && !powered ? 'announcementsWithoutPowerInput' : field;
                changes[name] = (changes[name] ?? 0) + 1;
                if (changes[name] <= 3) examples.push({at: new Date(now).toISOString(),
                    field: name, before: x[field] ?? null, after: y[field] ?? null});
            }
        }
    } finally {
        if (legacy && real) Object.defineProperty(performance, 'now', real);
        else if (legacy) Reflect.deleteProperty(performance, 'now');
    }
    assert.ok(before.decoded && after.decoded, 'No register values decoded');
    return {kind: capture.kind, samples: capture.frames.length, skipped: capture.skipped,
        first: new Date(capture.frames[0].at).toISOString(),
        last: new Date(capture.frames[capture.frames.length - 1].at).toISOString(),
        coverage, before, after, changes, examples};
}

async function replay(ref: string, sources: string[]) {
    assert.ok(ref && sources.length, 'Supply a trusted local git ref and one or more kind=file arguments');
    const commit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
        {cwd: root, encoding: 'utf8'}).trim();
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nibe-baseline-'));
    try {
        const archive = execFileSync('git', ['archive', commit, 'lib', 'drivers', 'tsconfig.json'],
            {cwd: root, maxBuffer: 32 * 1024 * 1024});
        execFileSync('tar', ['-xf', '-', '-C', base], {input: archive});
        fs.symlinkSync(path.join(root, 'node_modules'), path.join(base, 'node_modules'), 'dir');
        // tsx can apply native class field ordering outside the repository.
        // Compile both trees with their shipping targets into the temporary directory.
        for (const [source, name] of [[base, 'old'], [root, 'new']])
            execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', source,
                '--outDir', path.join(base, name)], {cwd: root, stdio: 'inherit'});
        const reports = [];
        for (const source of sources) {
            const [kind, ...file] = source.split('=');
            assert.ok(kind === 'tank' || kind === 'csv' || kind === 'log' || kind === 'faults', 'Unknown capture type');
            const capture = parseCapture(kind, fs.readFileSync(file.join('='), 'utf8'));
            reports.push(await compare(capture, path.join(base, 'old'), path.join(base, 'new')));
        }
        console.log(JSON.stringify({commit, reports}, null, 2));
    } finally {
        fs.rmSync(base, {recursive: true, force: true});
    }
}
if (require.main === module)
    replay(process.argv[2], process.argv.slice(3)).catch(error => { console.error(error); process.exitCode = 1; });
