// Do the house fit's capacities come out wrong because of how it is fitted? Fits the history up to a
// cut-off with variants of the estimator (filter noise, Setup answers), then scores each on the days after
// it, open-loop over 3 h from every hour on the heat actually delivered. Split by what the heat did over
// those 3 h against the 3 h before: a pre-heat (more than +1 kW) or a coast (less than −1 kW). A model that
// gets the house's speed right has a mean error near 0 on both. Reads only.
//
//   node --import tsx dev/fit-variants.mjs <history .bin> [--cut "2026-12-01 00:00"]
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history.ts';
import {modelSlotsFromHistory} from '../lib/autopilot/house.ts';
import {TUNING, ekfParams, ekfStep, fitSeries, stepHouse} from '../lib/autopilot/model.ts';

const source = process.argv[2];
const option = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const file = fs.readFileSync(source);
const history = History.deserialize(file);
if (fs.existsSync(`${source}.journal`)) applyJournal(history, fs.readFileSync(`${source}.journal`), History.fieldCount(file));
const SLOT_MS = 15 * 60_000;
const cut = Math.floor(new Date(option('cut', '2026-12-01 00:00').replace(' ', 'T')).getTime() / SLOT_MS);
const all = modelSlotsFromHistory(history);
const train = all.filter((s) => s.slot < cut), test = all.filter((s) => s.slot >= cut);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const rms = (a) => Math.sqrt(mean(a.map((v) => v * v)));
const f = (v, d = 2, w = 7) => (Number.isFinite(v) ? v.toFixed(d) : '-').padStart(w);

const variants = [
    {name: 'app (unknown, state sd 0.03/0.01)', system: 'unknown', tuning: TUNING},
    {name: 'radiators', system: 'radiators', tuning: TUNING},
    {name: 'state sd 0.01/0.005', system: 'unknown', tuning: {...TUNING, stateSd: [0.01, 0.005]}},
    {name: 'state sd 0.005/0.002', system: 'unknown', tuning: {...TUNING, stateSd: [0.005, 0.002]}},
    {name: 'measurement sd 0.1', system: 'unknown', tuning: {...TUNING, measurementSd: 0.1}},
    {name: 'state 0.01 + radiators', system: 'radiators', tuning: {...TUNING, stateSd: [0.01, 0.005]}},
];

console.log(`train ${train.length} slots, test ${test.length} slots from ${new Date(cut * SLOT_MS).toISOString().slice(0, 16)}Z`);
console.log('variant                              Ci     Cm    rim     f    τ h   3h rms  pre-heat (n, mean)  coast (n, mean)   flat mean');
for (const v of variants) {
    const fit = fitSeries(train, v.system, 'unknown', {tuning: v.tuning});
    if (!fit.ekf) { console.log(v.name, 'no fit'); continue; }
    const p = ekfParams(fit.ekf);
    // States through the test days with the parameters frozen: the filter only tracks indoor and mass.
    let ekf = {...fit.ekf, P: fit.ekf.P.map((row, i) => row.map((x, j) => (i < 2 && j < 2 ? x : 0)))};
    const states = new Map();
    for (const s of test) { ekf = ekfStep(ekf, s, {...v.tuning, paramSd: 0}); if (ekf.slot === s.slot) states.set(s.slot, [ekf.z[0], ekf.z[1]]); }
    const bySlot = new Map(all.map((s) => [s.slot, s]));
    const errs = {pre: [], coast: [], flat: [], all: []};
    for (const s of test) {
        if (s.slot % 4 !== 0 || !states.has(s.slot)) continue;
        const before = [], after = [];
        let ok = true;
        for (let k = -12; k < 12; k++) { const x = bySlot.get(s.slot + k); if (!x) { ok = false; break; } (k < 0 ? before : after).push(x.inputs.q / 0.25); }
        const end = bySlot.get(s.slot + 12);
        if (!ok || !end || !Number.isFinite(end.ti)) continue;
        let [ti, tm] = states.get(s.slot);
        for (let k = 1; k <= 12; k++) [ti, tm] = stepHouse(p, ti, tm, bySlot.get(s.slot + k).inputs);
        const e = end.ti - ti, dq = mean(after) - mean(before);
        errs.all.push(e);
        (dq > 1 ? errs.pre : dq < -1 ? errs.coast : errs.flat).push(e);
    }
    console.log(v.name.padEnd(34), f(p.ci), f(p.cm), f(p.rim), f(p.f, 3, 6), f((p.ci + p.cm) / p.heatLoss, 0, 6), f(rms(errs.all), 3, 8),
        `   ${String(errs.pre.length).padStart(3)} ${f(mean(errs.pre), 3)}     ${String(errs.coast.length).padStart(3)} ${f(mean(errs.coast), 3)}   ${f(mean(errs.flat), 3)}`);
}
