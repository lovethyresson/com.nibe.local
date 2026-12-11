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
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history';
import {modelSlotsFromHistory} from '../lib/autopilot/house';
import {ModelSlot, PARAMS, balanceHeatLoss, ekfParams, ekfStep, envelopeTau, newEkf, priorFor, stepHouse} from '../lib/autopilot/model';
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

function fit(slots: ModelSlot[], massSd?: number) {
    const warmup = Math.max(1, Math.min(3 * DAY, slots.length));
    const prior = priorFor('unknown', 'unknown', balanceHeatLoss(slots.slice(0, warmup)));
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
    return {tau: envelopeTau(p), heatLoss: p.heatLoss * 1000, cm: p.cm, g24: mean(g[24]), g48: mean(g[48])};
}
const out: Record<string, {cut: number; tau: number; heatLoss: number; cm: number; g24: number; g48: number}[]> = {};
for (const v of variants) out[v] = [];
for (let cut = from; cut <= to; cut += step) {
    const before = all.filter((s) => s.slot < cut);
    for (const v of variants) {
        let slots = before;
        if (v === 'live' || v === 'mass') slots = before.filter((s) => s.slot >= cut - windowSlots);
        if (v === 'anchored' || v === 'anchoredmass') {
            let start = cut - windowSlots;
            while (Math.abs(hourOf(start) - 0.125) > 1e-6) start++;
            slots = before.filter((s) => s.slot >= start);
        }
        const r = score(fit(slots, v === 'mass' || v === 'anchoredmass' ? MASS_SD : undefined), cut);
        out[v].push({cut, ...r});
    }
    process.stderr.write(`${new Date(cut * SLOT_MS).toISOString().slice(5, 16)} ${variants.map((v) => `${v} τ ${out[v].at(-1)!.tau.toFixed(0)}`).join(' ')}\n`);
}
const rms = (a: number[]) => Math.sqrt(a.filter(Number.isFinite).reduce((s, x) => s + x * x, 0) / Math.max(1, a.filter(Number.isFinite).length));
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
console.log(`window ${windowSlots / DAY} d, step ${step / 4} h, ${out[variants[0]].length} cuts`);
console.log('variant     24 h bias  24 h gap rms  48 h gap rms  worst 48 h   τ median  τ min–max      median |Δτ| per step  heat loss min–max');
for (const v of variants) {
    const r = out[v];
    const dTau = r.slice(1).map((x, i) => Math.abs(Math.log(x.tau / r[i].tau)));
    const worst = r.reduce((m, x) => Math.abs(x.g48) > Math.abs(m) ? x.g48 : m, 0);
    const bias = r.map((x) => x.g24).filter(Number.isFinite);
    console.log(v.padEnd(12), (bias.reduce((a, b) => a + b, 0) / bias.length).toFixed(2).padStart(9), rms(r.map((x) => x.g24)).toFixed(2).padStart(12), rms(r.map((x) => x.g48)).toFixed(2).padStart(13),
        worst.toFixed(2).padStart(11), median(r.map((x) => x.tau)).toFixed(0).padStart(10),
        `${Math.min(...r.map((x) => x.tau)).toFixed(0)}–${Math.max(...r.map((x) => x.tau)).toFixed(0)}`.padStart(11),
        `${(100 * median(dTau)).toFixed(1)} %`.padStart(22),
        `${Math.min(...r.map((x) => x.heatLoss)).toFixed(0)}–${Math.max(...r.map((x) => x.heatLoss)).toFixed(0)}`.padStart(19));
}
if (opt('json')) fs.writeFileSync(opt('json')!, JSON.stringify(out));
