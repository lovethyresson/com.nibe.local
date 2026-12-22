import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AlarmState, prependAlarm} from '../lib/alarms';
import {CopState} from '../lib/energy-state';
import {dayNumber} from '../lib/hotwater';
import {TankState, keepColdSamples} from '../lib/tank-state';

test('a standing alarm is logged once, and only subsequent new faults trigger', () => {
    const alarms = new AlarmState();
    assert.deepEqual(alarms.observe(7), {previous: undefined, active: true, raised: false});
    assert.equal(alarms.observe(7), undefined);
    assert.deepEqual(alarms.observe(0), {previous: 7, active: false, raised: false});
    assert.deepEqual(alarms.observe(7), {previous: 0, active: true, raised: true});
    assert.deepEqual(alarms.observe(8), {previous: 7, active: true, raised: true});
    const old = Array.from({length: 50}, (_, i) => ({t: 50 - i, code: i, text: 'alarm'}));
    const newest = {t: 51, code: 8, text: 'new'};
    assert.deepEqual(prependAlarm(old, newest, 'app'), [newest, ...old.slice(0, 49)]);
    assert.deepEqual(prependAlarm(old, newest, 'device'), [newest, ...old.slice(0, 19)]);
    assert.equal(old.length, 50);
});

test('missing tank readings break threshold comparisons and daily minima roll independently', () => {
    const at = Date.UTC(2026, 11, 1, 12);
    const tank = new TankState(at);
    tank.temperatures(at, 52, 33, false);
    const first = tank.volume(200, 8);
    assert.ok(first.current !== null);
    tank.temperatures(at + 1, null, 14, undefined);
    assert.deepEqual(tank.volume(200, 8), {previous: first.current, current: null});
    tank.temperatures(at + 2, 45, 28, false);
    assert.equal(tank.volume(200, 8).previous, null);
    assert.equal(tank.closeDay().sinceAt, at);
    const day = dayNumber(at);
    const finished = tank.temperatures(at + 86400_000, 44, 30, true);
    assert.deepEqual(finished, {day, minC: 14});
    assert.deepEqual(keepColdSamples([{day, minC: 15}, {day: day - 29, minC: 10}], finished!, day + 1),
        [{day, minC: 14}]);
    assert.deepEqual(tank.closeDay(), {sinceAt: null, runs: [], shownMinL: null, shownMaxL: null});
});

test('an interrupted tank run cannot become a calibration sample on reconnect', () => {
    for (const disconnect of [false, true]) {
        const tank = new TankState(0);
        const poll = (minute: number, active: boolean, heat: number) => {
            tank.temperatures(minute * 60000, 50, 25, active);
            tank.volume(200, 8);
            tank.record(minute * 60000, active, heat);
        };
        poll(0, false, 10);
        poll(1, true, 10);
        if (disconnect) tank.disconnect();
        poll(2, true, 12);
        poll(3, false, 13);
        poll(9, false, 13);
        assert.equal(tank.closeDay().runs.length, disconnect ? 0 : 1);
    }
});

test('function production never spans missing power, missing heat, disconnect or counter rollback', () => {
    const cop = new CopState();
    cop.restoreProduction(7);
    cop.allocate(2);
    cop.functionCounter(100);
    cop.powerGap();
    cop.functionCounter(105);
    cop.allocate(2);
    cop.functionCounter(109);
    assert.equal(cop.productionKwh, 7);
    cop.functionCounter(110);
    cop.productionGap();
    cop.functionCounter(125);
    cop.disconnect();
    cop.allocate(3);
    cop.functionCounter(130);
    assert.equal(cop.productionKwh, 8);
    assert.equal(cop.functionCounter(1), true);
    cop.functionCounter(3);
    assert.equal(cop.productionKwh, 10);
    const restarted = new CopState();
    restarted.restoreProduction(cop.productionKwh);
    restarted.allocate(4);
    restarted.functionCounter(250);
    const result = restarted.estimate(3600_000, () => [{t: 0, p: 7, u: 3}]);
    assert.deepEqual(result, {value: 3, save: undefined});
});

test('main COP uses its own counters, six-hour snapshots and the last 30 days', () => {
    const cop = new CopState();
    const step = 6 * 3600_000;
    const estimate = (now: number, heat: number, used: number) => {
        cop.mainCounter('produced', heat);
        cop.mainCounter('used', used);
        return cop.estimate(now, () => [])!;
    };
    const first = estimate(0, 0, 0);
    assert.equal(estimate(1, 1, 0.1).value, null);
    assert.deepEqual(estimate(2, 1, 0.25), {value: 4, save: undefined});
    cop.powerGap();
    for (let i = 1; i <= 122; i++) {
        const result = estimate(i * step, 10 + i * 3, i);
        assert.ok(result.save);
        if (i > 120) assert.equal(result.value, 3);
    }
    assert.equal(first.save?.length, 1);
    assert.deepEqual(estimate(1, 500, 140), {value: null, save: [{t: 1, p: 500, u: 140}]});
});
