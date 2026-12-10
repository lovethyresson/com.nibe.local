/** TEMP(hw trial): the hot water trial. From 10 Dec one mode is in control per week and the other two
 *  are planned alongside as shadows; the days from 3 to 9 Dec alternated the Planner and Night + top-ups. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TRIAL_SETTING, TRIAL_WEEKS, shadowModes, trialArm, trialMode} from '../lib/autopilot/hotwater-trial';
import {HotwaterAutopilot, ShadowStepInput, comfortInputs, hotwaterShadowStep, modeShadow} from '../lib/autopilot/hotwater-shadow';
import {HotwaterModel, KWH_PER_LITRE, chargeMinutes, localClock} from '../lib/autopilot/hotwater-learner';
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

test('the mode in control: the owner\'s until the first trial week, then each week\'s, and none without the setting', () => {
    assert.equal(trialMode(true, '2026-12-15'), undefined, 'before the first week: the owner\'s choice');
    assert.equal(trialMode(true, '2026-12-21'), 'save_some');
    assert.equal(trialMode(true, '2026-12-27'), 'save_some');
    assert.equal(trialMode(true, '2026-12-28'), 'save_most');
    assert.equal(trialMode(true, '2027-01-10'), 'comfortable', 'the last week stays');
    assert.equal(trialMode(false, '2026-12-22'), undefined, 'no trial on other installs');
    assert.ok(TRIAL_WEEKS.every(([d], i) => i === 0 || d > TRIAL_WEEKS[i - 1][0]), 'in date order');
    assert.deepEqual(shadowModes('save_some'), ['comfortable', 'save_most']);
});

// 18:00, a cheap night and an expensive evening.
const T0 = Date.UTC(2026, 11, 2);
const S0 = slotOf(T0);
const prices = new Map(Array.from({length: 144}, (_, k) => {
    const h = (k / 4) % 24;
    return [S0 + k, {price: h >= 2 && h < 4 ? 0.5 : h >= 17 && h < 20 ? 3 : 1.5}];
}));
const slotInput = (litres: number, mode: 'comfortable' | 'save_some' | 'save_most'): ShadowStepInput =>
    ({slot: S0 + 72, prices, model, tank, clock, now: {litres, top: 42, powerW: 0}, ...comfortInputs(mode, 40)});

test('a shadow is the plan its own mode would make on the same input', () => {
    // 20 L at 18:00 with the evening's showers to come: Prioritize comfort heats now, Prioritize savings has no minimum.
    const comfort = modeShadow(slotInput(20, 'comfortable'));
    const savings = modeShadow(slotInput(20, 'save_most'));
    const plain = hotwaterShadowStep(slotInput(20, 'save_most'));
    assert.ok(!('skip' in plain));
    if ('skip' in plain) return;
    assert.equal(savings.action, plain.entry.action, 'the same planner, the same answer');
    assert.deepEqual(savings.next, plain.entry.next);
    assert.equal(comfort.action, 'rescue');
    // Every mode: a heat-now action comes with the start it would make, a wait with none.
    for (const mode of ['comfortable', 'save_some', 'save_most'] as const) for (const litres of [5, 20, 30, 60, 150]) {
        const m = modeShadow(slotInput(litres, mode));
        assert.equal(m.action === 'start' || m.action === 'rescue', !!m.start, `${mode} at ${litres} L: ${JSON.stringify(m)}`);
    }
    assert.ok(comfort.start && comfort.start.reason === 'reserve' && comfort.start.targetC >= 45, 'the start it would make');
});

test('with the trial on, the week\'s mode is in control and the line carries the other two', () => {
    const settings = new Map<string, any>([[TRIAL_SETTING, '2026-12-03']]);
    const store = new Map<string, any>();
    const homey = {__: (k: string) => k, clock: {getTimezone: () => 'UTC'}, setTimeout, clearTimeout,
        settings: {get: (k: string) => settings.get(k)}, notifications: {createNotification: async () => undefined}};
    const logs: string[] = [];
    const hooks: any = {mode: () => 'live', reserveLitres: () => 40, comfort: () => 'comfortable', solar: () => false, surplus: () => undefined,
        reserveSurplus() {}, dayType: () => undefined, household: () => undefined, track() {}, warn() {}, charged() {},
        store: {get: (k: string) => store.get(k), set: async (k: string, v: any) => { store.set(k, v); }}};
    const ap = new HotwaterAutopilot(homey, 'hw', 'file', {} as any, () => ({now: {}}), (...a: any[]) => logs.push(a.join(' ')), hooks);
    (ap as any).model = model;
    const week = Date.UTC(2026, 11, 22, 18);
    const input: ShadowStepInput = (ap as any).input(week, {litres: 20, top: 42, powerW: 0}, tank);
    assert.equal(input.comfort, 'save_some', 'Balanced\'s week');
    const shadows = (ap as any).shadowsOf({...input, prices}, {action: 'wait', charging: false});
    assert.deepEqual(Object.keys(shadows.shadows).sort(), ['comfortable', 'save_most']);
    assert.ok(Number.isFinite(shadows.shadowMs));
    assert.ok(logs.some((l) => l.includes('save_some is in control')), logs.join('\n'));
    settings.clear();
    const off: ShadowStepInput = (ap as any).input(week, {litres: 20, top: 42, powerW: 0}, tank);
    assert.equal(off.comfort, 'comfortable', 'no setting: the owner\'s mode');
    assert.deepEqual((ap as any).shadowsOf(off, {action: 'wait', charging: false}), {}, 'and no shadows');
});

test('the charge time matches the pump\'s measured runs to 56 °C', () => {
    const line = {...model.charge!, heatPerHour: 5.57, perKwh: -1.42, atStored: 6.23, producedPerHour: 5.9};
    const to = heatAt(tank, 56);
    const now = chargeMinutes(line, 177 * KWH_PER_LITRE, to), dec4 = chargeMinutes(line, 57 * KWH_PER_LITRE, to);
    assert.ok(now >= 45 && now <= 120, `6 Dec from 177 L: ${now} min, measured 90`);
    assert.ok(dec4 >= 75 && dec4 <= 150, `4 Dec from 57 L: ${dec4} min, measured 105`);
});
