// Maintainer tool (not shipped). Does planning with the daily profile (lib/autopilot/daily-profile.ts)
// remove the warm nights? Closed loop, hour by hour, over the given days: the house is the model
// fitted on the history before them plus the daily profile it learned there, standing in for the
// real house, which ran warm at night and in the evening. The planner plans each hour as live does
// (live.ts `planLive`, the learned curve and COP, the given range), once without the profile and once
// with it in the forecast. Prices, outdoor and sun are the history's. Also prints what the house really
// did on those days, to see whether the closed loop without the profile looks like it. Reads only.
//
//   npx tsx dev/replay-daily-profile.mts <smart-….bin> [--from "2026-12-01 00:00"] [--days 3]
//       [--comfort 22.5] [--range comfortable] [--weight 6 --margin 0.2] [--tz Europe/Stockholm]
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history';
import {fitHistory, modelSlotsFromHistory} from '../lib/autopilot/house';
import {profileAt, profileLine, slotHour} from '../lib/autopilot/daily-profile';
import {ForecastSlot, PlanState, simulate} from '../lib/autopilot/planner';
import {fedValue} from '../lib/autopilot/actuator';
import {PROFILE_LIMITS, ShiftInput, livePump, planLive} from '../lib/autopilot/live';
import {PresetId} from '../lib/autopilot/presets';

const SLOT_MS = 900_000, H = 96;
const source = process.argv[2];
const option = (name: string, fallback: string) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const file = fs.readFileSync(source);
const full = History.deserialize(file)!;
if (fs.existsSync(`${source}.journal`)) applyJournal(full, fs.readFileSync(`${source}.journal`), History.fieldCount(file));
const from = Math.floor(new Date(option('from', '2026-12-01 00:00').replace(' ', 'T')).getTime() / SLOT_MS);
const days = Number(option('days', '3'));
const comfort = Number(option('comfort', '22.5'));
// --weight and --margin override the range's, to compare with earlier settings.
const limits = {...PROFILE_LIMITS[option('range', 'comfortable') as PresetId],
    ...process.argv.includes('--weight') ? {weight: Number(option('weight', '3'))} : {},
    ...process.argv.includes('--margin') ? {margin: Number(option('margin', '0'))} : {}};
const hourOf = slotHour(option('tz', 'Europe/Stockholm'));

// The house as the app would have had it at the start: fitted on the history before `from`.
const before = new History(full.capacity);
for (const slot of full.range()) if (slot < from) before.put(slot, full.get(slot)!);
const fit = fitHistory(before, {system: 'unknown', era: 'unknown'}, hourOf);
const house = fit.params!, profile = fit.profile!;
console.log(`fitted to ${new Date(from * SLOT_MS).toISOString()}: ${profileLine(profile, true)}`);
const gains = (slot: number) => profileAt(profile, hourOf(slot));

const all = new Map(modelSlotsFromHistory(full).map((s) => [s.slot, s]));
const price = (slot: number) => { for (let s = slot; s > slot - 96; s--) { const p = full.get(s)?.price; if (Number.isFinite(p)) return p!; } return 1; };
const lastSlot = Math.max(...all.keys());
const weather = (slot: number): ForecastSlot => {
    let s = slot;
    while (!all.has(s) && s > from - 96) s--;
    const u = all.get(s)!.inputs;
    return {te: u.te, sun: u.sun, sunE: u.sunE, sunW: u.sunW, price: price(slot)};
};
const shiftInput = (state: PlanState, forecast: ForecastSlot[], previous?: number[]): ShiftInput => ({house, lever: fit.lever!,
    ti: state.ti, tm: state.tm, mean: comfort, gap: 0, curve: state.curve, bias: state.bias, forecast, previous,
    ...fit.pump?.supply && fit.pump.heatPerSupplyK! > 0 ? {supply: fit.pump.supply, heatPerSupplyK: fit.pump.heatPerSupplyK, cop: fit.pump.cop} : {}});
const pump = livePump(shiftInput({ti: comfort, tm: comfort, curve: 0, bias: 0}, []));
const bands = [[0, 6], [6, 10], [10, 14], [14, 17], [17, 21], [21, 24]];

function run(knows: boolean) {
    // Start where the house settles at comfort with the real first hour's outdoor.
    let state: PlanState = {ti: comfort, tm: comfort, curve: weather(from).te, bias: 0};
    let previous: number[] | undefined;
    const ti: {slot: number; ti: number}[] = [];
    let cost = 0, heat = 0, preheat = 0;
    for (let k = from; k < from + days * 96; k += 4) {
        const n = Math.min(H, lastSlot - k + 1);
        const forecast = Array.from({length: n}, (_, j) => ({...weather(k + j), ...knows ? {gains: gains(k + j)} : {}}));
        const plan = planLive(shiftInput(state, forecast, previous), limits);
        previous = plan.biases.slice(4);
        const applied: number[] = [];
        let last = state.bias;
        for (let j = 0; j < 4; j++) {
            const o = fedValue({real: forecast[j].te, bias: plan.biases[j], previousBias: last, comfortBias: 0, maxBias: limits.maxBias,
                maxCoastBias: limits.maxCoastBias, auto: false, thresholds: {stopHeating: 17, startCooling: 25}} as any);
            applied.push(o.bias); last = o.bias; preheat += Math.max(0, o.bias) / 4;
        }
        // The house always has its daily rhythm: that is what the profile stands for.
        const truth = Array.from({length: 4}, (_, j) => ({...weather(k + j), gains: gains(k + j)}));
        const sim = simulate(house, comfort, state, truth, applied, pump);
        cost += sim.cost; heat += sim.heat.reduce((a, b) => a + b, 0);
        sim.ti.forEach((t, j) => ti.push({slot: k + j, ti: t}));
        state = {ti: sim.ti[3], tm: sim.tm[3], curve: sim.curveEnd, bias: applied[3]};
    }
    return {ti, cost, heat, preheat};
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const byBand = (rows: {slot: number; ti: number}[]) => bands.map(([a, b]) => {
    const g = rows.filter((r) => { const h = hourOf(r.slot); return h >= a && h < b; }).map((r) => r.ti - comfort);
    return `${String(a).padStart(2)}–${String(b).padEnd(2)} ${(mean(g) >= 0 ? '+' : '') + mean(g).toFixed(2)}`;
}).join('  ');
const real: {slot: number; ti: number}[] = [];
for (let s = from; s < from + days * 96; s++) { const v = full.get(s); if (v && Number.isFinite(v.ti)) real.push({slot: s, ti: v.ti}); }
console.log(`${days} days from ${new Date(from * SLOT_MS).toISOString()}, comfort ${comfort} °C, range ${option('range', 'comfortable')} (weight ${limits.weight}, margin ${limits.margin}); indoor minus comfort by local hour, K`);
console.log(`  the real house          ${byBand(real)}   mean ${(mean(real.map((r) => r.ti)) - comfort).toFixed(2)}`);
for (const knows of [false, true]) {
    const r = run(knows);
    const sq = Math.sqrt(mean(r.ti.map((x) => (x.ti - comfort) ** 2)));
    console.log(`  ${knows ? 'with the profile   ' : 'without the profile'}     ${byBand(r.ti)}   mean ${(mean(r.ti.map((x) => x.ti)) - comfort).toFixed(2)}, rms ${sq.toFixed(2)} K, `
        + `${(r.heat / days).toFixed(1)} kWh heat/day, ${(r.cost / days).toFixed(2)} cost/day, pre-heat ${(r.preheat / days).toFixed(0)} K·h/day`);
}
