import {test} from 'node:test';
import assert from 'node:assert';
import {HotwaterModel, localClock, weekdayEvening} from '../lib/autopilot/hotwater-learner';
import {autopilotCharge, comfortInputs, hotwaterShadowStep, MIN_C, balancedRescueC, planFrom, rescueForUseC, rescueOutlook, rescueWait, usedWhileLow} from '../lib/autopilot/hotwater-shadow';
import {COMFORT_RULES, DEFAULT_HOTWATER_COMFORT, HOTWATER_COMFORTS, OFFERED_HOTWATER_COMFORTS, hotwaterComfort, isOfferedComfort} from '../lib/autopilot/hotwater-comfort';
import {SLOT_MS, slotOf} from '../lib/autopilot/prices';
import {heatAt, reserveKwh} from '../lib/autopilot/hotwater-planner';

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

test('Balanced heats under the minimum for the use expected before the next planned heating', () => {
    assert.deepStrictEqual(COMFORT_RULES.save_some, {drawBlend: 0, minimum: true, rescueForUse: true, rescueOnlyIfNeeded: true});
    // 18:00, the evening's showers under way: Balanced heats now, for those showers and the minimum after.
    const evening = S0 + 18 * 4;
    const full = autopilotCharge(at(evening, 20, 40, 'comfortable'));
    const input = at(evening, 20, 40, 'save_some');
    const balanced = autopilotCharge(input);
    assert.ok(!('skip' in full) && !('skip' in balanced));
    if ('skip' in full || 'skip' in balanced) return;
    assert.strictEqual(balanced.reason, 'reserve');
    // Its plan without the minimum heats now too, for the showers: that run's target, not more.
    const free = planFrom({...input, reserveLitres: 0}, true);
    assert.ok(!('skip' in free) && free.plan.charges[0]?.start === 0);
    if ('skip' in free) return;
    assert.strictEqual(balanced.targetC, Math.min(balancedRescueC(input, 99), free.plan.charges[0].targetC));
    assert.ok(balanced.targetC! >= MIN_C);
    assert.ok(balanced.minutes !== undefined && balanced.minutes >= 15 && balanced.minutes % 15 === 0);
});

test('rescueForUseC: the use and the minimum, at least the lowest charge temperature, at most the plan', () => {
    assert.strictEqual(rescueForUseC(tank, 0, 0, 56), MIN_C, 'little use: the lowest charge');
    assert.strictEqual(rescueForUseC(tank, 100, 40, 56), 56, 'more than the plan heats: the plan');
    const c = rescueForUseC(tank, 6, 40, 56);
    assert.ok(c > MIN_C && c < 56);
    assert.ok(heatAt(tank, c) >= 6 + reserveKwh(40) && heatAt(tank, c - 1) < 6 + reserveKwh(40), `the lowest degree (${c})`);
});

/** Two days of the same prices: cheap night, expensive evening. */
const twoDays = new Map(Array.from({length: 192}, (_, k) => {
    const h = Math.floor(k / 4) % 24;
    return [S0 + k, {price: h < 6 ? 1.2 : h >= 16 && h < 21 ? 3.3 : 2.7}];
}));
const late = (slot: number, litres: number, top: number, comfort: 'comfortable' | 'save_some') =>
    ({slot, prices: twoDays, model, tank, clock, now: {litres, top}, ...comfortInputs(comfort, 40)});

test('Balanced, 21:15 after the last shower: no use expected before the night\'s planned heating, so it waits', () => {
    // 7 Dec 2026: 24 L at 21:15, top 44 °C, a cheap run planned for the night, nothing used before it.
    // This household's showers run to 22:00, so its 21:15 is 22:15 here.
    const slot = S0 + 22 * 4 + 1;
    const comfort = autopilotCharge(late(slot, 24, 44, 'comfortable'));
    assert.ok(!('skip' in comfort) && comfort.reason === 'reserve', 'Prioritize comfort heats now, as it did');
    const wait = rescueWait(late(slot, 24, 44, 'save_some'));
    assert.ok(wait && wait.until !== undefined, 'Balanced waits for a planned heating');
    const until = new Date(wait!.until!);
    assert.ok(until.getUTCHours() < 6, `the night's run, before the morning draw (${until.toISOString()})`);
    assert.deepStrictEqual(autopilotCharge(late(slot, 24, 44, 'save_some')), {skip: 'waiting for planned heating'});
});

test('Balanced heats now, for that use, when the evening\'s use comes before the next planned heating', () => {
    // 21:15 with 24 L: showers forecast until 22:00, the next planned heating in the night.
    const slot = S0 + 21 * 4 + 1;
    const input = late(slot, 24, 44, 'save_some');
    assert.strictEqual(rescueWait(input), undefined);
    const e = autopilotCharge(input);
    assert.ok(!('skip' in e) && e.reason === 'reserve');
    if ('skip' in e) return;
    assert.strictEqual(e.targetC, balancedRescueC(input, 99), 'for the use, not the plan with the minimum');
    assert.ok(e.targetC! >= MIN_C);
    // 17:00 with 20 L: a run is already planned for 17:30, before the 18:00 showers, so it waits for that.
    const w = rescueWait(late(S0 + 17 * 4, 20, 40, 'save_some'));
    assert.strictEqual(w && new Date(w.until!).getUTCHours(), 17);
});

test('the wait only applies under the minimum, and never to Prioritize comfort', () => {
    assert.strictEqual(rescueWait(late(S0 + 85, 120, 50, 'save_some')), undefined);
    assert.strictEqual(rescueWait(late(S0 + 85, 24, 44, 'comfortable')), undefined);
});

test('water used while Balanced waits ends the wait', () => {
    const slot = S0 + 22 * 4 + 1;
    assert.ok(rescueWait(late(slot, 24, 44, 'save_some')), 'waits');
    assert.strictEqual(rescueWait({...late(slot, 24, 44, 'save_some'), usedWhileLow: true}), undefined);
    const e = autopilotCharge({...late(slot, 24, 44, 'save_some'), usedWhileLow: true});
    assert.ok(!('skip' in e) && e.reason === 'reserve');
});

test('an empty tank waits like any other when no use is expected before the planned heating', () => {
    for (const litres of [0, 24]) {
        assert.ok(rescueWait(late(S0 + 22 * 4 + 1, litres, 44, 'save_some'))?.until, `22:15 with ${litres} L waits`);
        assert.strictEqual(rescueWait(late(S0 + 21 * 4 + 1, litres, 44, 'save_some')), undefined, `21:15 with ${litres} L heats`);
    }
});

/** A Monday (T0) and the two Mondays before it, whose evenings end at `last` (showers 18:00 to it). */
const mondays = (last: number) => ['2026-10-26', '2026-11-02'].map((date) =>
    ({date, dayType: 'working' as const, w: 1, hours: Array.from({length: 24}, (_, h) => h >= 18 && h < last ? 1.5 : 0)}));

test('Balanced\'s evening forecast: the earlier evening of the same weekday that drew most from now on', () => {
    const m: HotwaterModel = {...model, eveDays: [...mondays(21), {...mondays(23)[0], date: '2026-10-19'}]};
    assert.strictEqual(weekdayEvening(m, '2026-11-09', 'working', 21)![22], 1.5, 'the Monday that ran to 23:00');
    assert.strictEqual(weekdayEvening(m, '2026-11-09', 'free', 20), undefined, 'not a free day');
    assert.strictEqual(weekdayEvening(m, '2026-11-10', 'working', 20), undefined, 'not a Tuesday');
    assert.strictEqual(weekdayEvening({...m, eveDays: m.eveDays!.slice(0, 1)}, '2026-11-09', 'working', 20), undefined,
        'one Monday is not enough');
    assert.strictEqual(weekdayEvening(m, '2026-10-26', 'working', 20), undefined, 'only earlier evenings count');
});

test('Balanced waits after the evening\'s last shower when this weekday\'s evenings end early, not only the day type\'s', () => {
    // 21:15 with 24 L: the day type's profile still has showers at 21:00, so on its own Balanced heats now.
    const slot = S0 + 21 * 4 + 1;
    const early = {...late(slot, 24, 44, 'save_some'), model: {...model, eveDays: mondays(21)}, dayType: 'working' as const};
    assert.strictEqual(rescueWait(late(slot, 24, 44, 'save_some')), undefined, 'the profile alone heats now');
    const o = rescueOutlook(early);
    assert.ok(o?.weekday && o.need < 0.2, `the Mondays drew nothing after 21:00 (${o?.need})`);
    assert.ok(rescueWait(early)?.until, 'it waits for the night\'s planned heating');
    // Mondays whose showers run to 23:00: heat now, a short top-up.
    const lateMondays = {...late(slot, 24, 44, 'save_some'), model: {...model, eveDays: mondays(23)}, dayType: 'working' as const};
    assert.strictEqual(rescueWait(lateMondays), undefined);
});

test('water used while low: a fall of more than 10 L since the slot before, under the minimum', () => {
    assert.strictEqual(usedWhileLow({slot: 9, litres: 38}, 10, 24, 40), true);
    assert.strictEqual(usedWhileLow({slot: 9, litres: 30}, 10, 24, 40), false, 'a 6 L fall is the estimate settling');
    assert.strictEqual(usedWhileLow({slot: 8, litres: 38}, 10, 24, 40), false, 'not the slot just before');
    assert.strictEqual(usedWhileLow({slot: 9, litres: 70}, 10, 50, 40), false, 'still over the minimum');
    assert.strictEqual(usedWhileLow({slot: 9, litres: 20}, 10, 34, 40), false, 'litres rising');
    assert.strictEqual(usedWhileLow(undefined, 10, 24, 40), false);
});

test('above the minimum Balanced plans like Prioritize savings, with no floor', () => {
    const as = (slot: number, litres: number, comfort: 'save_some' | 'save_most') =>
        ({slot, prices: twoDays, model, tank, clock, now: {litres, top: 50}, ...comfortInputs(comfort, 40)});
    for (const hour of [6, 15, 19]) for (const litres of [45, 80, 160]) {
        const b = hotwaterShadowStep(as(S0 + hour * 4, litres, 'save_some')), s = hotwaterShadowStep(as(S0 + hour * 4, litres, 'save_most'));
        assert.ok(!('skip' in b) && !('skip' in s));
        assert.deepStrictEqual(b.entry.next, s.entry.next, `${hour}:00 with ${litres} L`);
    }
});
