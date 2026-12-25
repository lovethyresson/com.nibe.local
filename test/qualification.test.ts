import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {endurance} from '../dev/qualification/endurance';
import {injectFaults, parseCapture, startsSegment} from '../dev/qualification/history';
import {compare} from '../dev/qualification/replay';

const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, second)).toISOString();
const tank = [30, 20, 20, 30].map((prio, i) => JSON.stringify({
    t: at(i * 60), bt6: 34.2, bt7: 43.1, heat: 88.8, prio, more: Number(prio === 20)
})).join('\n');

test('heating CSV keeps signed values and quoted commas, omits blanks and already allocated watts', () => {
    const {frames, skipped} = parseCapture('csv', [
        'ts,reason,bt1,dm,power', at(0) + ',"a, b",-1.2,-300.7,2220',
        at(120) + ',offline,,,', at(240) + ',normal,0,,1100'
    ].join('\n'));
    assert.equal(skipped, 1);
    assert.deepEqual(frames.map(f => f.raw), [{i1: 65524, h11: 2 ** 32 - 3007}, {i1: 0}]);
    assert.ok(startsSegment({kind: 'csv', frames, skipped}, 1));
    assert.throws(() => parseCapture('csv', 'ts,bt1\nbad,5'), /timestamp/);
    assert.throws(() => parseCapture('tank', tank + '\n' + tank), /increasing/);
});

test('syslog combines words within bursts and does not invent continuity from priority events', () => {
    const sample = (address: number, words: string) => JSON.stringify({t: at(0),
        m: 'Read sample 2/3 field NIBE=' + address + ': FC4 address=' + address +
            ' count=' + words.split(',').length + ' words=[' + words + ']'});
    const trace = parseCapture('log', [sample(1028, '0x001e'), sample(2305, '0x0001,0x0002'),
        sample(8, '0x0030'), sample(8, '0x0031'),
        at(2) + ' 3804 change: raw=20 (was 10) — 1028 currently raw=10 role=main draw=10W',
        at(4) + ' Priority change: raw=30 -> role=heating draw=10W',
        at(7) + '   core: 1028 measure_enum_NIBE.i1028_priority=Off (raw 10)'
    ].join('\n'));
    assert.deepEqual(trace.frames.map(f => f.raw),
        [{i1028: 30, i2305: 131073}, {i1028: 10, i3804: 20}, {i1028: 10}]);
    assert.ok(startsSegment(trace, 1) && startsSegment(trace, 2));
});

test('offline replay isolates injected gaps, verifies reset timing and restores monotonic time', async () => {
    const capture = parseCapture('tank', tank);
    const faults = injectFaults(capture);
    assert.equal(capture.frames[1].raw.i1028, 20);
    assert.equal(capture.frames[1].raw.i3804, undefined);
    const now = performance.now;
    const comparison = await compare(faults, path.resolve(__dirname, '..'));
    assert.equal(performance.now, now);
    assert.deepEqual(comparison.changes, {});
    assert.equal(comparison.after.resets, 1);
    assert.equal(comparison.after.resetsDuringInjectedGap, 0);
    assert.equal(comparison.after.transitions, 1);
    assert.equal(comparison.after.priorityDisagreements, 0);
});

for (const series of ['s', 'f'] as const) {
    test(series + ' endurance fixture observes real wire writes and a complete reconnect', {timeout: 30000}, async () => {
        const result = await endurance(series, 120, true);
        assert.equal(result.state, 'passed');
        assert.equal(result.resets, series === 's' ? 2 : 0);
        assert.equal(result.verifiedCommands, 4);
        assert.equal(result.rejectedCommands, 2);
        assert.equal(result.reconnects, 1);
        assert.equal(result.sockets, 0);
        assert.equal(result.alarms, 2);
        assert.equal(result.transitions, 6);
        assert.ok(result.energyKwh > 0);
    });
}

test('the room probe waits for a settled restoration even after a lost reply', async () => {
    const {restoreProbe} = await import('../dev/probe-restore.mjs');
    for (const mode of ['ok', 'discarded', 'lost reply', 'failed read']) {
        const events: string[] = [];
        let value = 21.5;
        const attempt = restoreProbe(2505, 20, async () => {
            events.push('restore');
            value = 20;
            if (mode === 'lost reply') throw Error('timeout');
        }, async () => {
            events.push('settle');
            if (mode === 'discarded') value = 21.5;
        }, async () => {
            events.push('read');
            if (mode === 'failed read') throw Error('timeout');
            return value;
        });
        if (mode === 'discarded' || mode === 'failed read') await assert.rejects(attempt, /2505 to 20/);
        else await attempt;
        assert.deepEqual(events, ['restore', 'settle', 'read']);
    }
});
