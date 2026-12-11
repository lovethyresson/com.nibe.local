// Does the house fit depend on where it starts, and which way of starting predicts indoor best?
// The live fit refits the whole history every hour; the history is a ring, so its first slot moves
// each hour, and the fit was seen to flip (2026-12-11: τ 61 h to over 6000 h for starts an hour apart).
// At cut-offs every `--step` hours, fits each variant on the slots before the cut and scores it
// open-loop on the next 24 h and 48 h of measured indoor, on the heat actually delivered. Reads only.
//
//   npx tsx dev/fit-start-variants.mts <history .bin> --from 2026-11-23T00:00:00Z --to 2026-12-09T12:00:00Z
//       [--window-days 10] [--step 3] [--variants live,anchored,carry,mass]
//
// Variants:
//   live      slots in the last `window-days` before the cut, fitted fresh (what the app does, with its ring)
//   anchored  as live, the start moved to the local midnight on or after the window's first slot
//   carry     every slot since the history's first, as a filter carried forward would have seen them
//   mass      as live, the mass rate's prior held to a narrow spread (the data cannot place it)
//   anchoredmass  anchored and mass together
//   warm      as live, started from the previous cut's fit (spread `--warm-sd`) instead of a fresh guess
//
// Prediction is scored on one cut per day (00:00 UTC) inside `--score-from`/`--score-to`, so days
// do not share their scored hours; steadiness on every cut there. The shift response is how much
// warmer the fit says indoor is 3 h and 6 h after 1 kW more heat from the cut: what the plan leans on.
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history';
import {modelSlotsFromHistory} from '../lib/autopilot/house';
import {HouseParams, ModelSlot, PARAMS, balanceHeatLoss, ekfParams, ekfStep, envelopeTau, newEkf, priorFor, stepHouse} from '../lib/autopilot/model';
import {slotHour} from '../lib/autopilot/daily-profile';

const opt = (name: string, fallback?: string) => {
    const at = process.argv.indexOf(`--${name}`);
    return at > 0 ? process.argv[at + 1] : fallback;
};
const file = fs.readFileSync(process.argv[2]);
const history = History.deserialize(file)!;
const journal = fs.existsSync(`${process.argv[2]}.journal`) ? fs.readFileSync(`${process.argv[2]}.journal`) : undefined;
if (journal?.length) applyJournal(history, journal, History.fieldCount(file));
const all = modelSlotsFromHistory(history);
const SLOT_MS = 900_000, DAY = 96;
const hourOf = slotHour('Europe/Stockholm');
const from = Date.parse(opt('from', '2026-11-23T00:00:00Z')!) / SLOT_MS;
const to = Date.parse(opt('to', '2026-12-09T12:00:00Z')!) / SLOT_MS;
const windowSlots = Number(opt('window-days', '10')) * DAY;
const step = Number(opt('step', '3')) * 4;
const variants = opt('variants', 'live,anchored,carry,mass')!.split(',');
const MASS_SD = Number(opt('mass-sd', '0.2'));
const WARM_SD = Number(opt('warm-sd', '0.3'));
const scoreFrom = Date.parse(opt('score-from', opt('from', '2026-11-23T00:00:00Z'))!) / SLOT_MS;
const scoreTo = Date.parse(opt('score-to', opt('to', '2026-12-09T12:00:00Z'))!) / SLOT_MS;
const warmPrior: Record<string, HouseParams | undefined> = {};

function fit(slots: ModelSlot[], massSd?: number, from?: HouseParams) {
    const warmup = Math.max(1, Math.min(3 * DAY, slots.length));
    const prior = priorFor('unknown', 'unknown', balanceHeatLoss(slots.slice(0, warmup)));
    if (from) { prior.params = from; prior.sd = prior.sd.map(() => WARM_SD); }
    if (massSd !== undefined) prior.sd[PARAMS.indexOf('mi')] = massSd;
    let ekf = newEkf(prior);
    for (const s of slots) ekf = ekfStep(ekf, s);
    return ekf;
}
function score(ekf: ReturnType<typeof fit>, cut: number) {
    const p = ekfParams(ekf);
    let ti = ekf.z[0], tm = ekf.z[1];
    const g: Record<number, number[]> = {24: [], 48: []};
    // Open loop from the filter's last state, stepped to the cut first on the measured inputs.
    for (const s of all) {
        if (s.slot <= (ekf.slot ?? cut)) continue;
        if (s.slot > cut + 48 * 4) break;
        [ti, tm] = stepHouse(p, ti, tm, s.inputs);
        if (s.slot < cut || !Number.isFinite(s.ti)) continue;
        if (s.slot <= cut + 24 * 4) g[24].push(s.ti - ti);
        g[48].push(s.ti - ti);
    }
    const mean = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
    // Heating ahead: 1 kW more heat for the 3 h from the cut, then the same inputs as measured;
    // how much warmer indoor is 3, 6, 12 and 24 h after the cut (what is left of it when coasting).
    let a = [ekf.z[0], ekf.z[1]] as [number, number], b = [...a] as [number, number];
    const resp: number[] = [];
    const at = [11, 23, 47, 95];
    for (const s of all) {
        if (s.slot <= (ekf.slot ?? cut)) continue;
        if (s.slot >= cut) {
            b = stepHouse(p, b[0], b[1], {...s.inputs, q: s.inputs.q + (s.slot < cut + 12 ? 0.25 : 0)});
            a = stepHouse(p, a[0], a[1], s.inputs);
            if (at.includes(s.slot - cut)) resp.push(b[0] - a[0]);
            if (s.slot >= cut + 95) break;
        } else { a = stepHouse(p, a[0], a[1], s.inputs); b = [...a] as [number, number]; }
    }
    return {tau: envelopeTau(p), heatLoss: p.heatLoss * 1000, cm: p.cm, g24: mean(g[24]), g48: mean(g[48]), r3: resp[0] ?? NaN, r6: resp[1] ?? NaN, r12: resp[2] ?? NaN, r24: resp[3] ?? NaN, p};
}
type Row = {cut: number; tau: number; heatLoss: number; cm: number; g24: number; g48: number; r3: number; r6: number; r12: number; r24: number; p: HouseParams};
const out: Record<string, Row[]> = {};
for (const v of variants) out[v] = [];
for (let cut = from; cut <= to; cut += step) {
    const before = all.filter((s) => s.slot < cut);
    for (const v of variants) {
        let slots = before;
        if (v === 'live' || v === 'mass' || v === 'warm') slots = before.filter((s) => s.slot >= cut - windowSlots);
        if (v === 'anchored' || v === 'anchoredmass') {
            let start = cut - windowSlots;
            while (Math.abs(hourOf(start) - 0.125) > 1e-6) start++;
            slots = before.filter((s) => s.slot >= start);
        }
        const r = score(fit(slots, v === 'mass' || v === 'anchoredmass' ? MASS_SD : undefined, v === 'warm' ? warmPrior[v] : undefined), cut);
        if (v === 'warm') warmPrior[v] = r.p;
        out[v].push({cut, ...r});
    }
    process.stderr.write(`${new Date(cut * SLOT_MS).toISOString().slice(5, 16)} ${variants.map((v) => `${v} τ ${out[v].at(-1)!.tau.toFixed(0)}`).join(' ')}\n`);
}
const finite = (a: number[]) => a.filter(Number.isFinite);
const rms = (a: number[]) => Math.sqrt(finite(a).reduce((s, x) => s + x * x, 0) / Math.max(1, finite(a).length));
const median = (a: number[]) => { const b = [...finite(a)].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const inScore = (x: Row) => x.cut >= scoreFrom && x.cut <= scoreTo;
const daily = (x: Row) => inScore(x) && x.cut % DAY === 0;
const base = variants[0];
const days = out[base].filter(daily).length;
console.log(`window ${windowSlots / DAY} d; scored ${new Date(scoreFrom * SLOT_MS).toISOString().slice(0, 10)} to ${new Date(scoreTo * SLOT_MS).toISOString().slice(0, 10)}: ${days} daily cuts, ${out[base].filter(inScore).length} cuts for steadiness`);
console.log('variant       24 h rms  48 h rms   vs ' + base.padEnd(6) + ' (24 h, ±se)   τ min–max    Δτ/3 h   3 h response min–max   Δresp/3 h');
for (const v of variants) {
    const all = out[v].filter(inScore), d = out[v].filter(daily), b = out[base].filter(daily);
    const diff = d.map((x, i) => Math.abs(x.g24) - Math.abs(b[i].g24)).filter(Number.isFinite);
    const m = diff.reduce((x, y) => x + y, 0) / diff.length;
    const se = Math.sqrt(diff.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, diff.length - 1) / diff.length);
    const step = (f: (x: Row) => number) => median(all.slice(1).map((x, i) => Math.abs(Math.log(f(x) / f(all[i])))));
    const r3 = finite(all.map((x) => x.r3));
    console.log(v.padEnd(13), rms(d.map((x) => x.g24)).toFixed(2).padStart(8), rms(d.map((x) => x.g48)).toFixed(2).padStart(9),
        `${m >= 0 ? '+' : ''}${m.toFixed(3)} ±${se.toFixed(3)}`.padStart(22),
        `${Math.min(...all.map((x) => x.tau)).toFixed(0)}–${Math.max(...all.map((x) => x.tau)).toFixed(0)}`.padStart(13),
        `${(100 * step((x) => x.tau)).toFixed(1)} %`.padStart(9),
        `${Math.min(...r3).toFixed(2)}–${Math.max(...r3).toFixed(2)} K`.padStart(22),
        `${(100 * step((x) => x.r3)).toFixed(1)} %`.padStart(11));
}
console.log('heating ahead: 1 kW more for 3 h, indoor warmer by (K): median [min–max], median change per step');
console.log('variant              3 h                     6 h                     12 h                    24 h');
for (const v of variants) {
    const rows = out[v].filter(inScore);
    const cell = (f: (x: Row) => number) => {
        const xs = finite(rows.map(f));
        const step = median(rows.slice(1).map((x, i) => Math.abs(Math.log(f(x) / f(rows[i])))));
        return `${median(xs).toFixed(2)} [${Math.min(...xs).toFixed(2)}–${Math.max(...xs).toFixed(2)}] ${(100 * step).toFixed(0)}%`.padEnd(24);
    };
    console.log(v.padEnd(13), cell((x) => x.r3), cell((x) => x.r6), cell((x) => x.r12), cell((x) => x.r24));
}
