import {test} from 'node:test';
import assert from 'node:assert';
import {HotwaterModel, localClock} from '../lib/autopilot/hotwater-learner';
import {autopilotCharge, comfortInputs, hotwaterShadowStep, hotwaterStatusText, MIN_C} from '../lib/autopilot/hotwater-shadow';
import {COMFORT_RULES, DEFAULT_HOTWATER_COMFORT, HOTWATER_COMFORTS, OFFERED_HOTWATER_COMFORTS, hotwaterComfort, isOfferedComfort} from '../lib/autopilot/hotwater-comfort';
import {SLOT_MS, slotOf} from '../lib/autopilot/prices';

const clock = localClock('UTC');
const T0 = Date.UTC(2026, 10, 9);
const S0 = slotOf(T0);
const tank = {litres: 176, inletC: 10};
const hours = Array.from({length: 24}, (_, h) => h === 6 ? 1.6 : h >= 18 && h <= 21 ? 1.5 : 0);
const model: HotwaterModel = {
    loss: {base: 0.03, perKwh: 0.01, samples: 50},
    charge: {heatPerHour: 6, cop: 2.9, copPerK: -0.02, atTop: 48, samples: 50},
    profiles: {any: {days: 30, hours, p80: hours.map((v) => v * 1.3), daily: 7.6, dailyP80: 10}},
    away: [], days: 30,
};
/** Cheap night, expensive evening. */
const prices = new Map(Array.from({length: 96}, (_, k) => {
    const h = Math.floor(k / 4);
    return [S0 + k, {price: h < 6 ? 1.2 : h >= 16 && h < 21 ? 3.3 : 2.7}];
}));
const at = (slot: number, litres: number, top: number, comfort = DEFAULT_HOTWATER_COMFORT) =>
    ({slot, prices, model, tank, clock, now: {litres, top}, ...comfortInputs(comfort, 40)});

test('an unknown or missing comfort is Prioritize comfort; Balanced is built but not offered yet', () => {
    assert.strictEqual(hotwaterComfort(undefined), 'comfortable');
    assert.strictEqual(hotwaterComfort('nonsense'), 'comfortable');
    assert.strictEqual(hotwaterComfort('save_most'), 'save_most');
    assert.deepStrictEqual(HOTWATER_COMFORTS, ['comfortable', 'save_some', 'save_most']);
    assert.ok(!OFFERED_HOTWATER_COMFORTS.includes('save_some'));
    assert.ok(isOfferedComfort('save_most') && !isOfferedComfort('save_some') && !isOfferedComfort('x'));
});

test('Prioritize comfort is today\'s plan exactly: the owner\'s minimum and nothing else', () => {
    assert.deepStrictEqual(comfortInputs('comfortable', 60), {reserveLitres: 60, comfort: 'comfortable'});
    // The same decisions as an input that never heard of comfort, over a day of tank states.
    for (let k = 0; k < 96; k += 3) for (const [litres, top] of [[200, 52], [90, 48], [30, 40], [10, 30]]) {
        const before = autopilotCharge({slot: S0 + k, prices, model, tank, clock, now: {litres, top}, reserveLitres: 40});
        const now = autopilotCharge(at(S0 + k, litres, top));
        assert.deepStrictEqual(now, before, `slot ${k}, ${litres} L`);
    }
});

test('Prioritize savings has no minimum: under 40 L it does not heat outside the plan', () => {
    assert.deepStrictEqual(comfortInputs('save_most', 60), {reserveLitres: 0, comfort: 'save_most', drawBlend: 0});
    // 17:00, expensive, 20 L with a cold top: Prioritize comfort heats now, Prioritize savings waits.
    const evening = S0 + 17 * 4;
    const comfort = autopilotCharge(at(evening, 20, 40, 'comfortable'));
    assert.ok(!('skip' in comfort) && comfort.reason === 'reserve', 'comfort heats now');
    const savings = autopilotCharge(at(evening, 20, 40, 'save_most'));
    assert.ok('skip' in savings || savings.reason !== 'reserve', 'no rescue under savings');
    assert.notStrictEqual((hotwaterShadowStep(at(evening, 20, 40, 'save_most')) as any).entry?.action, 'rescue');
});

test('Balanced rescues only to the lowest charge temperature, for as long as that takes', () => {
    assert.deepStrictEqual(COMFORT_RULES.save_some, {drawBlend: 0, minimum: true, smallRescue: true});
    const evening = S0 + 17 * 4;
    const full = autopilotCharge(at(evening, 20, 40, 'comfortable'));
    const small = autopilotCharge(at(evening, 20, 40, 'save_some'));
    assert.ok(!('skip' in full) && !('skip' in small));
    if ('skip' in full || 'skip' in small) return;
    assert.strictEqual(small.reason, 'reserve');
    assert.strictEqual(small.targetC, MIN_C);
    assert.ok(small.minutes !== undefined && small.minutes >= 15 && small.minutes % 15 === 0);
    assert.ok((full.targetC ?? 0) >= MIN_C);
});

test('the status line tells a Prioritize savings owner how to heat now', () => {
    const t = (key: string, tokens?: Record<string, string | number>) => `${key}${tokens ? JSON.stringify(tokens) : ''}`;
    const when = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const next = {at: T0 + 3 * 3600_000, targetC: 50, reason: 'cheap' as const, minutes: 60, surplusShare: 0, solar: false};
    assert.strictEqual(hotwaterStatusText({state: 'planned', next: next as any, until: T0, now: T0, low: true}, t, when, false),
        'hotwater_status.low{"time":"03:00"}');
    assert.strictEqual(hotwaterStatusText({state: 'planned', until: T0, now: T0, low: true}, t, when, false), 'hotwater_status.low_none');
    assert.match(hotwaterStatusText({state: 'planned', next: next as any, until: T0, now: T0}, t, when, false), /^hotwater_status\.next/);
    void SLOT_MS;
});
