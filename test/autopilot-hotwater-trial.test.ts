/** TEMP(hw trial): the hot water trial. Days alternate the Planner and Night + top-ups within each
 *  day type; Night + top-ups plans a night charge in the cheapest night block and rescues under the
 *  minimum; on a Night + top-ups day its due charge goes through the same lever as the Planner's. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nightTopUpsPlan, trialArm} from '../lib/autopilot/hotwater-trial';
import {HotwaterAutopilot, WRITES_KEY} from '../lib/autopilot/hotwater-shadow';
import {HotwaterModel, chargeMinutes, localClock} from '../lib/autopilot/hotwater-learner';
import {KWH_PER_LITRE} from '../lib/autopilot/hotwater-learner';
import {SLOT_MS, slotOf} from '../lib/autopilot/prices';
import {heatAt} from '../lib/autopilot/hotwater-planner';

const clock = localClock('UTC');
const tank = {litres: 176, inletC: 10};
const hours = Array.from({length: 24}, (_, h) => h === 6 ? 1.6 : h >= 18 && h <= 21 ? 1.5 : 0);
const model: HotwaterModel = {
    loss: {base: 0.03, perKwh: 0.01, samples: 50},
    charge: {heatPerHour: 6, cop: 2.9, copPerK: -0.02, atTop: 48, samples: 50, kw: 2},
    profiles: {any: {days: 30, hours, p80: hours.map((v) => v * 1.3), daily: 7.6, dailyP80: 10},
        working: {days: 20, hours, p80: hours.map((v) => v * 1.3), daily: 7.6, dailyP80: 10}},
    away: [], days: 30,
} as HotwaterModel;

test('days alternate within each day type, the Planner first, from the start date only', () => {
    const type = (d: string) => (['2026-12-05', '2026-12-06'].includes(d) ? 'free' : 'working') as 'free' | 'working';
    const arms = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']
        .map((d) => trialArm('2026-12-01', d, type));
    assert.deepEqual(arms, ['planner', 'nightTopUps', 'planner', 'nightTopUps', 'planner', 'nightTopUps', 'planner'], 'working days pair, and the weekend pairs on its own');
    assert.equal(trialArm('2026-12-01', '2026-11-30', type), 'planner', 'before the trial: the Planner');
    assert.equal(trialArm(undefined, '2026-12-02', type), 'planner', 'no trial set: the Planner');
});

// From 18:00 with a mid tank: prices cheap 02:00–04:00, dear in the evening.
const T0 = Date.UTC(2026, 11, 2);
const S0 = slotOf(T0);
const prices = new Map(Array.from({length: 144}, (_, k) => {
    const h = (k / 4) % 24;
    return [S0 + k, {price: h >= 2 && h < 4 ? 0.5 : h >= 17 && h < 20 ? 3 : 1.5}];
}));
const plan = (litres: number, slot = S0 + 72) => nightTopUpsPlan({slot, prices, clock, model, tank, storedKwh: litres * KWH_PER_LITRE,
    reserveLitres: 40, maxC: 55, dayTypeOf: () => 'working'})!;

test('Night + top-ups heats at night in the cheapest block, to what the morning needs', () => {
    const p = plan(150);
    const night = p.find((c) => c.reason === 'cheap');
    assert.ok(night, JSON.stringify(p));
    const h = new Date(night!.at).getUTCHours();
    assert.ok(h >= 2 && h < 4, `in the cheap hours, at ${h}:00`);
    assert.ok(night!.targetC <= 55);
});

test('under the minimum, Night + top-ups rescues now', () => {
    const p = plan(20);
    assert.equal(p[0]?.reason, 'reserve');
    assert.equal(p[0]?.at, (S0 + 72) * SLOT_MS);
});

test('on a Night + top-ups day the due charge goes through the lever as the Planner\'s would', async () => {
    const writes: [string, any][] = [];
    const store = new Map<string, any>([[WRITES_KEY, {date: '2026-12-02', starts: 0, stops: 0}]]);
    const homey = {__: (k: string) => k, clock: {getTimezone: () => 'UTC'}, setTimeout, clearTimeout,
        notifications: {createNotification: async () => undefined}};
    const hooks: any = {mode: () => 'live', reserveLitres: () => 40, solar: () => false, surplus: () => undefined, reserveSurplus() {},
        dayType: () => undefined, household: () => undefined, track() {}, warn() {}, status() {}, charged() {},
        pumpFacts: async () => ({top: 30, largeStopC: 45, demandMode: 0, allowed: true, spaHotwater: false}),
        write: async (what: string, value: any) => { writes.push([what, value]); },
        store: {get: (k: string) => store.get(k), set: async (k: string, v: any) => { store.set(k, v); }}};
    const ap = new HotwaterAutopilot(homey, 'hw', 'file', {} as any, () => ({now: {}}), () => {}, hooks);
    const at = (S0 + 72) * SLOT_MS;
    const input = {slot: S0 + 72, prices, model, tank, clock, now: {litres: 20, top: 30, powerW: 0}, reserveLitres: 40};
    await (ap as any).watchStarts(input, at, plan(20));
    assert.deepEqual(writes.map(([w]) => w), ['stop', 'more'], 'the lever writes 62 to Night + top-ups\' target, then 697');
    assert.equal(store.get(WRITES_KEY).starts, 1, 'counted in the day\'s budget');
});

test('with the day\'s starts used Night + top-ups plans no start before midnight, but still rescues; no loss model hands the day to the Planner', () => {
    const midnight = T0 + 24 * 3_600_000;
    const capped = nightTopUpsPlan({slot: S0 + 72, prices, clock, model, tank, storedKwh: 150 * KWH_PER_LITRE, reserveLitres: 40, maxC: 55,
        dayTypeOf: () => 'working', noStartBefore: midnight})!;
    assert.ok(capped.every((c) => c.reason === 'reserve' || c.at >= midnight), JSON.stringify(capped));
    const low = nightTopUpsPlan({slot: S0 + 72, prices, clock, model, tank, storedKwh: 20 * KWH_PER_LITRE, reserveLitres: 40, maxC: 55,
        dayTypeOf: () => 'working', noStartBefore: midnight})!;
    assert.equal(low[0]?.reason, 'reserve');
    assert.equal(nightTopUpsPlan({slot: S0 + 72, prices, clock, model: {...model, loss: undefined} as any, tank, storedKwh: 1, reserveLitres: 40,
        maxC: 55, dayTypeOf: () => 'working'}), undefined);
});

test('a Night + top-ups run is booked for as long as the compressor runs, not as long as the forecast use keeps the tank under its target', () => {
    // The learned line on the maintainer's tank (6 Dec): fast when empty, about 1 kWh/h near full.
    // With the morning's forecast use taken off each slot, the simulated tank stays under 55 °C for
    // hours; the pump heats it in about an hour and a quarter (6 Dec: 1 h 30 measured).
    const busy = Array.from({length: 24}, () => 1.4);
    const line = {...model, charge: {...model.charge!, heatPerHour: 5.57, perKwh: -1.42, atStored: 6.23, producedPerHour: 5.9},
        profiles: {any: {days: 30, hours: busy, p80: busy, daily: 33.6, dailyP80: 33.6},
            working: {days: 20, hours: busy, p80: busy, daily: 33.6, dailyP80: 33.6}}} as HotwaterModel;
    const morning = new Map([...prices].map(([k, v]) => [k, {price: (k - S0) % 96 >= 20 && (k - S0) % 96 < 28 ? 0.2 : v.price}]));
    const p = nightTopUpsPlan({slot: S0 + 72, prices: morning, clock, model: line, tank, storedKwh: 177 * KWH_PER_LITRE, reserveLitres: 40, maxC: 55,
        dayTypeOf: () => 'working'})!;
    assert.ok(p.length > 0, 'it still plans');
    for (const c of p) {
        const expected = Math.max(15, Math.ceil(chargeMinutes(line.charge!, 0, heatAt(tank, c.targetC)) / 15) * 15);
        assert.ok(c.minutes <= expected, `booked ${c.minutes} min, at most ${expected} from empty`);
    }
    assert.ok(p.every((c) => c.minutes <= 150), JSON.stringify(p.map((c) => c.minutes)));
});

test('the charge time matches the pump\'s measured runs to 56 °C', () => {
    const line = {...model.charge!, heatPerHour: 5.57, perKwh: -1.42, atStored: 6.23, producedPerHour: 5.9};
    const to = heatAt(tank, 56);
    const now = chargeMinutes(line, 177 * KWH_PER_LITRE, to), dec4 = chargeMinutes(line, 57 * KWH_PER_LITRE, to);
    assert.ok(now >= 45 && now <= 120, `6 Dec from 177 L: ${now} min, measured 90`);
    assert.ok(dec4 >= 75 && dec4 <= 150, `4 Dec from 57 L: ${dec4} min, measured 105`);
});
