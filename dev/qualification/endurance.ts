// Run each series in its own process. Both use the same loopback address, and
// the production registry deliberately permits only one connection per host.
import assert from 'node:assert/strict';
import path from 'node:path';
import {setImmediate as tick, setTimeout as sleep} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {PumpConnection, existingConnection} from '../../lib/connection';
import {sProfile} from '../../drivers/nibe_s/profile';
import {fProfile} from '../../drivers/nibe_f/profile';
import {deviceClass, makeDevice} from './homey';
import {LOOPBACK, simulator} from './pump';

const CYCLE = 60;
const PERIOD = 5;
const MB = 1024 * 1024;

export async function endurance(series: 's' | 'f', polls: number, fast: boolean,
                                report: (sample: object) => void = () => {}) {
    assert.ok(series === 's' || series === 'f');
    assert.ok(Number.isSafeInteger(polls) && polls >= 2 * CYCLE && polls % CYCLE === 0);
    const s = series === 's';
    const profile = s ? sProfile : fProfile;
    const Device = deviceClass(path.resolve(__dirname, '../..'));
    const pump = await simulator(series);
    const connection = PumpConnection.get(LOOPBACK, profile, pump.transport);
    // Inspect private queues in this test only. Keep the actual scheduler and
    // reconnect delays for the wall-clock run. Fast mode drives the same poll body.
    const c = connection as any;
    const poll = c.poll.bind(connection);
    const alarm = makeDevice(Device, profile, connection, 'main', () => stats.alarms++);
    const hw = makeDevice(Device, profile, connection, 'hotwater');
    const mode = profile.registerByName[s ? 'hotwater_demand_NIBE.h56_hotwater_demand_mode'
        : 'hotwater_demand_NIBE.h47041_comfort'];
    const priority = profile.role.priorityRegisterName!;
    const addresses = s ? [1028, 1975, 697, 5, 8, 9, 56, 1, 37] : [43086, 45001, 40004, 40008, 40013, 40014, 47041];
    const wanted = profile.registers.filter(r => addresses.includes(r.address));
    const stats = {polls: 0, reconnects: 0, noData: 0, alarms: 0, transitions: 0, resets: 0,
        verifiedCommands: 0, rejectedCommands: 0, invalidations: 0, unavailable: 0,
        peakQueue: 0, maxPollMs: 0, maxCommandMs: 0, maxQueueMs: 0, energyKwh: 0, expectedKwh: 0};
    const started = performance.now();
    let baseline: number | undefined, highHeap = 0, slow = 0;
    let completions = 0, published: number | undefined, fatal: Error | undefined;
    let prior: number | undefined, lastWatts: number | undefined, lastAt = 0;
    const events: (number | undefined)[][] = [];
    const allocations: [string, number, number][] = [];
    const status = (state: string) => {
        global.gc?.();
        const {heapUsed, rss} = process.memoryUsage();
        if (stats.polls >= 120 && baseline === undefined) baseline = heapUsed;
        const growth = (heapUsed - (baseline ?? heapUsed)) / MB;
        highHeap = growth > 16 ? highHeap + 1 : 0;
        const sample = {at: new Date().toISOString(), state, series, fast, target: polls, ...stats,
            ...pump.stats(), elapsedSec: Math.round((performance.now() - started) / 1000),
            heapMB: heapUsed / MB, heapGrowthMB: growth, rssMB: rss / MB};
        assert.ok(!global.gc || highHeap < 3, 'retained heap growth >16 MiB for three samples');
        report(sample);
        return sample;
    };
    c.log = (msg: string) => {
        if (/failed|Error writing|deadline|did not read/i.test(msg)) fatal = new Error(msg);
    };
    // Observe the timer edge. In fast mode the timer is ignored, including
    // the initial 200 ms timer scheduled after each reconnect.
    let due = 0;
    c.poll = () => { if (!fast) due++; };
    if (fast) c.retryDelaysMs = [1];
    let connected = 0;
    for (const role of ['main', 'heating', 'hotwater'] as const) {
        const main = role === 'main';
        connection.attach({
            role, pollSeconds: () => PERIOD, wantedRegisters: () => main ? wanted : [],
            onConnectionUp() { if (main) connected++; },
            onConnectionDown(reason) { if (main && reason === 'no_data') stats.noData++; },
            onEnergy(kwh, watts) { allocations.push([role, kwh, watts]); },
            onEnergyUnavailable() { if (main) stats.unavailable++; },
            onRegisterRaw(r, raw) {
                if (r.name === priority) published = raw;
                if (r.name === 'alarm_text_NIBE') alarm.onRegisterRaw(r, raw);
            },
            onPollComplete() { if (main) completions++; },
            onPriorityChange(from, to) { if (main) events.push([from, to]); }
        });
    }
    const wait = async (ready: () => boolean, timeout = 15000) => {
        const end = performance.now() + timeout;
        while (!ready()) {
            if (fatal) throw fatal;
            if (performance.now() > end) throw new Error('Timeout at poll ' + stats.polls);
            if (fast) await tick(); else await sleep(10);
        }
    };
    try {
        status('starting');
        while (stats.polls < polls) {
            const step = stats.polls % CYCLE;
            await wait(() => connection.isConnected() && (fast || due > 0));
            assert.equal(due, fast ? 0 : 1, 'overlapping poll timers');
            due = 0;
            const start = performance.now();
            pump.begin(step, [7, 8].includes(step) ? (fast ? 5 : 250) : 0);
            events.length = allocations.length = completions = 0;
            published = undefined;
            poll();
            stats.peakQueue = Math.max(stats.peakQueue, c.wire.queued);
            if (step === 8) {
                connection.selectionChanged();
                stats.invalidations++;
            }
            if (step === 7) {
                // Both commands contend with a delayed poll and each other.
                await Promise.all(['2', '1'].map(value => hw.writeRegister(mode, value)));
                stats.maxCommandMs = Math.max(stats.maxCommandMs, performance.now() - start);
                stats.verifiedCommands += 2;
            }
            await wait(() => !c.polling && !c.wire.busy && !connection.commandPending());
            await tick();
            if (fatal) throw fatal;
            const ms = performance.now() - start;
            stats.maxPollMs = Math.max(stats.maxPollMs, ms);
            slow = ms > PERIOD * 1000 ? slow + 1 : 0;
            assert.ok(slow < 2, 'two consecutive polls exceeded the interval');
            for (const sample of c.readDiagnostics.values())
                stats.maxQueueMs = Math.max(stats.maxQueueMs, sample.queueMs);
            assert.equal(c.wire.queued, 0, 'wire backlog');
            const reset = s && step === 5;
            const expectedWrites = step === 7 ? [2, 1].map(word => [s ? 6 : 16, s ? 56 : 47041, word])
                : reset ? [[6, 697, 0]] : [];
            if (step === 10) {
                assert.equal(connection.canWrite(), false);
                await assert.rejects(hw.writeRegister(mode, '2'), /data/);
                stats.rejectedCommands++;
                lastWatts = prior = undefined;
            }
            assert.deepEqual(pump.writes, expectedWrites, 'unexpected, missing or reordered write');
            if (reset) stats.resets++;
            const valid = step !== 8 && step !== 10;
            assert.equal(completions, Number(valid));
            assert.equal(alarm.alarms.code, step >= 2 && step <= 4 ? 438 : 0);
            assert.equal(stats.alarms, Math.floor(stats.polls / CYCLE) + Number(step >= 2));
            const charging = step >= 2 && step <= 4;
            const expected = !valid || (s && step === 3) ? undefined : charging ? 20 : step === 5 ? 10 : 30;
            assert.equal(published, expected);
            assert.equal(connection.lastRawFor(priority), expected);
            assert.deepEqual(events, expected !== undefined && prior !== expected ? [[prior, expected]] : []);
            if (expected !== undefined) prior = expected;
            stats.transitions += events.filter(([from]) => from !== undefined).length;
            if (valid && step !== 6) {
                const watts = charging ? 1800 : step === 5 ? 30 : 1200;
                const target = expected === 20 ? 'hotwater' : expected === 30 ? 'heating' : 'main';
                const now = c.lastPollTime;
                assert.ok(now >= start && now <= performance.now());
                const delta = lastWatts === undefined ? 0 : (watts + lastWatts) / 2 * (now - lastAt) / 3.6e9;
                assert.equal(allocations.length, 3);
                for (const [role, kwh, shown] of allocations) {
                    assert.equal(shown, role === target ? watts : 0);
                    assert.ok(Math.abs(kwh - (role === target ? delta : 0)) < 1e-10);
                    stats.energyKwh += kwh;
                }
                stats.expectedKwh += delta;
                lastAt = now;
                lastWatts = watts;
            } else {
                assert.deepEqual(allocations, []);
                if (step === 6) lastWatts = undefined;
            }
            stats.polls++;
            if (stats.polls % CYCLE === 0) {
                const cycles = stats.polls / CYCLE;
                assert.equal(stats.noData, cycles);
                assert.equal(stats.unavailable, cycles);
                assert.equal(connected, cycles * 2, 'unexpected availability change');
                assert.deepEqual([pump.stats().sockets, pump.stats().connections], [1, cycles]);
                assert.ok(Math.abs(stats.energyKwh - stats.expectedKwh) < 1e-8);
                if (stats.polls < polls) {
                    if (!fast || cycles % 10 === 0 || cycles <= 2) status('running');
                    const generation = connection.sessionGeneration();
                    pump.drop();
                    await wait(() => connection.sessionGeneration() !== generation);
                    lastWatts = prior = undefined;
                    stats.reconnects++;
                }
            }
        }
    } catch (error) {
        status('failed');
        throw error;
    } finally {
        connection.shutdown();
        await pump.close();
    }
    await wait(() => pump.stats().sockets === 0);
    assert.equal(existingConnection(LOOPBACK), undefined);
    return status('passed');
}

if (require.main === module) {
    const [series, mode, count] = process.argv.slice(2);
    assert.ok(series === 's' || series === 'f');
    assert.ok(mode === 'fast' || mode === 'wall');
    endurance(series, Number(count ?? 34560), mode === 'fast', row => console.log(JSON.stringify(row)))
        .catch(error => { console.error(error); process.exitCode = 1; });
}
