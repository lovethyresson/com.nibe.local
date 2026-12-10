// Scores predicted hot water run lengths against the runs in the tank trace (TEMP tank trace).
//
//   node --import tsx dev/run-length-score.mts <trace.jsonl> <autopilot-….model.json> [--litres 175] [--inlet 8]
//
// A run is the minutes the pump is on hot water (prio 20, compressor on). Runs with water drawn
// during them (meter moved > 5 L) are left out: a draw lengthens a run by an amount no estimate
// can see. Each run is predicted with the app's own chargeMinutes and the learned charge model,
// from the litres estimate (as before 2026-12-10) and from the tank's heat above the inlet
// (tankHeat), to the tank at its end temperature. Read-only; downloads nothing.
import {readFileSync} from 'node:fs';
import {chargeMinutes, KWH_PER_LITRE} from '../lib/autopilot/hotwater-learner';
import {heatAt, tankHeat} from '../lib/autopilot/hotwater-planner';

const args = process.argv.slice(2);
const opt = (name: string, dflt: number) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : dflt; };
const [traceFile, modelFile] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const charge = JSON.parse(readFileSync(modelFile, 'utf8')).model.charge;
const tank = {litres: opt('litres', 175), inletC: opt('inlet', 8)};
const points = readFileSync(traceFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

const runs: {a: any; b: any}[] = [];
let open: any;
for (let i = 0; i < points.length; i++) {
    const p = points[i], on = p.prio === 20 && p.hz > 0;
    if (on && !open) open = {a: points[i - 1] ?? p};
    if (!on && open) { runs.push({...open, b: p}); open = undefined; }
}
const rows = runs.map(({a, b}) => ({a, b, min: Math.round((Date.parse(b.t) - Date.parse(a.t)) / 60_000), drawn: b.water - a.water}))
    .filter((r) => r.min >= 15 && r.drawn <= 5)
    .map(({a, b, min}) => {
        const to = heatAt(tank, Math.max(b.bt6, b.bt7));
        return {start: a.t.slice(0, 16), from: `${a.bt6}/${a.bt7} °C`, to: Math.max(b.bt6, b.bt7), measured: min,
            litres: chargeMinutes(charge, a.litres * KWH_PER_LITRE, to),
            heat: chargeMinutes(charge, Math.max(a.litres * KWH_PER_LITRE, tankHeat(tank, a.bt7, a.bt6) ?? 0), to)};
    });
console.table(rows);
for (const k of ['litres', 'heat'] as const) {
    const e = rows.map((r) => r[k] - r.measured);
    console.log(`from ${k}: mean error ${(e.reduce((s, x) => s + Math.abs(x), 0) / e.length).toFixed(0)} min, `
        + `bias ${(e.reduce((s, x) => s + x, 0) / e.length).toFixed(0)}, worst ${Math.max(...e.map(Math.abs))}, runs ${e.length}`);
}
