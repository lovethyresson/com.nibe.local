// Would a daily rhythm in the house's own heat (people, cooking, appliances, fans) explain the morning and
// evening errors, and does the heating-system answer change the fit? Fits the history up to a cut-off as the
// app does, for each Setup answer, then learns a daily profile of extra heat (two harmonics of the local day,
// mean zero) from the training days' 3 h open-loop errors. The model is linear, so each harmonic's effect on a
// window is simulated once and the profile is a least-squares fit. Scores the days after the cut-off, with and
// without the profile, by the local hour each 3 h window starts. Reads only.
//
//   node --import tsx dev/fit-daily-gains.mjs <history .bin> [--cut "2026-11-27 00:00"] [--tz Europe/Stockholm]
//       [--systems unknown,wooden_floor,slab] [--era unknown]
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history.ts';
import {modelSlotsFromHistory} from '../lib/autopilot/house.ts';
import {TUNING, ekfParams, ekfStep, fitSeries, stepHouse} from '../lib/autopilot/model.ts';

const source = process.argv[2];
const option = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const file = fs.readFileSync(source);
const history = History.deserialize(file);
if (fs.existsSync(`${source}.journal`)) applyJournal(history, fs.readFileSync(`${source}.journal`), History.fieldCount(file));
const SLOT_MS = 15 * 60_000, SLOT_H = 0.25, H = 12;
const cut = Math.floor(new Date(option('cut', '2026-11-27 00:00').replace(' ', 'T')).getTime() / SLOT_MS);
const hourOf = (() => { const fmt = new Intl.DateTimeFormat('en-GB', {timeZone: option('tz', 'Europe/Stockholm'), hour: 'numeric', minute: 'numeric', hourCycle: 'h23'});
    return (slot) => { const [h, m] = fmt.format(new Date(slot * SLOT_MS)).split(':').map(Number); return h + m / 60; }; })();
const all = modelSlotsFromHistory(history);
const dayOf = (() => { const fmt = new Intl.DateTimeFormat('sv-SE', {timeZone: option('tz', 'Europe/Stockholm'), year: 'numeric', month: '2-digit', day: '2-digit'});
    return (slot) => fmt.format(new Date(slot * SLOT_MS)); })();
// Days off: weekends, plus any listed with --free 2026-12-02,… (a holiday or a day set to a day off).
const extraFree = new Set((option('free', '') ?? '').split(',').filter(Boolean));
const freeDay = (slot) => { const d = dayOf(slot); const wd = new Date(`${d}T12:00:00Z`).getUTCDay(); return wd === 0 || wd === 6 || extraFree.has(d); };
const bySlot = new Map(all.map((s) => [s.slot, s]));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const rms = (a) => Math.sqrt(mean(a.map((v) => v * v)));
const f = (v, d = 2, w = 6) => (Number.isFinite(v) ? v.toFixed(d) : '-').padStart(w);
// Basis of the daily profile, kW per unit coefficient, at the middle of a slot.
const BASIS = [(h) => Math.cos(2 * Math.PI * h / 24), (h) => Math.sin(2 * Math.PI * h / 24), (h) => Math.cos(4 * Math.PI * h / 24), (h) => Math.sin(4 * Math.PI * h / 24)];

/** States with the parameters frozen, from the start of `slots`. */
function track(ekf0, slots) {
    let ekf = {...ekf0, P: ekf0.P.map((row, i) => row.map((x, j) => (i < 2 && j < 2 ? x : 0)))};
    const states = new Map();
    for (const s of slots) { ekf = ekfStep(ekf, s, {...TUNING, paramSd: 0}); if (ekf.slot === s.slot) states.set(s.slot, [ekf.z[0], ekf.z[1]]); }
    return states;
}

/** Every whole-hour 3 h window: the open-loop error on measured heat, and each basis function's effect. */
function windows(p, states, from, to) {
    const out = [];
    for (const [slot, [ti0, tm0]] of states) {
        if (slot < from || slot >= to || slot % 4 !== 0) continue;
        const end = bySlot.get(slot + H);
        if (!end || !Number.isFinite(end.ti)) continue;
        let ok = true;
        for (let k = 1; k <= H; k++) if (!bySlot.has(slot + k)) ok = false;
        if (!ok) continue;
        let ti = ti0, tm = tm0;
        for (let k = 1; k <= H; k++) [ti, tm] = stepHouse(p, ti, tm, bySlot.get(slot + k).inputs);
        const zero = {...p, gains: 0, sun: 0, sunE: 0, sunW: 0};
        const effects = BASIS.map((b) => {
            let x = 0, m = 0;
            for (let k = 1; k <= H; k++) [x, m] = stepHouse(zero, x, m, {te: 0, sun: 0, q: b(hourOf(slot + k) - 0.125) * SLOT_H});
            return x;
        });
        // The change in heat delivered over the window against the 3 h before, kW: a pre-heat or a coast.
        let before = 0, after = 0, nb = 0;
        for (let k = -H + 1; k <= 0; k++) { const x = bySlot.get(slot + k); if (x) { before += x.inputs.q / SLOT_H; nb++; } }
        for (let k = 1; k <= H; k++) after += bySlot.get(slot + k).inputs.q / SLOT_H;
        const dq = after / H - (nb ? before / nb : after / H);
        out.push({slot, hour: Math.floor(hourOf(slot)), day: dayOf(slot), free: freeDay(slot), error: end.ti - ti, effects, dq});
    }
    return out;
}

/** Least squares for the profile's coefficients, with a small ridge. */
function solve(ws) {
    const n = BASIS.length, A = Array.from({length: n}, () => new Array(n).fill(0)), y = new Array(n).fill(0);
    for (const w of ws) for (let i = 0; i < n; i++) { y[i] += w.effects[i] * w.error; for (let j = 0; j < n; j++) A[i][j] += w.effects[i] * w.effects[j]; }
    for (let i = 0; i < n; i++) A[i][i] += 1e-6 * ws.length;
    for (let c = 0; c < n; c++) { // Gauss–Jordan
        let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
        [A[c], A[piv]] = [A[piv], A[c]]; [y[c], y[piv]] = [y[piv], y[c]];
        for (let r = 0; r < n; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let j = c; j < n; j++) A[r][j] -= k * A[c][j]; y[r] -= k * y[c]; }
    }
    return y.map((v, i) => v / A[i][i]);
}

const train = all.filter((s) => s.slot < cut);
console.log(`train to ${new Date(cut * SLOT_MS).toISOString().slice(0, 16)}Z; scored on the ${((all.at(-1).slot - cut) / 96).toFixed(1)} days after`);
const ERA = option('era', 'unknown');
for (const system of (option('systems', 'unknown,wooden_floor,slab')).split(',')) {
    const fit = fitSeries(train, system, ERA);
    const p = ekfParams(fit.ekf);
    const states = track(fit.ekf, all.filter((s) => s.slot >= train[0].slot + 3 * 96));
    const learn = windows(p, states, train[0].slot + 4 * 96, cut - H);
    const test = windows(p, states, cut, Infinity);
    const c = solve(learn);
    const shown = (w) => w.error - w.effects.reduce((a, e, i) => a + e * c[i], 0);
    const profile = Array.from({length: 24}, (_, h) => BASIS.reduce((a, b, i) => a + b(h + 0.5) * c[i], 0));
    console.log(`\n${system}: Ci ${f(p.ci)}  Cm ${f(p.cm)}  f ${f(p.f, 3)}  τ ${f((p.ci + p.cm) / p.heatLoss, 0)} h  gains ${f(p.gains)} kW`);
    console.log(`  3 h RMS on unseen days: ${f(rms(test.map((w) => w.error)), 3)} K without the profile, ${f(rms(test.map(shown)), 3)} K with it (${test.length} windows; train ${f(rms(learn.map((w) => w.error)), 3)} → ${f(rms(learn.map(shown)), 3)})`);
    console.log(`  profile, kW above the mean, by local hour: ${profile.map((v) => v.toFixed(2)).join(' ')}`);
    const bands = [[0, 6], [6, 10], [10, 14], [14, 17], [17, 21], [21, 24]];
    // Which explains the error on unseen days: the time of day, the change in heat, or both?
    const fitWith = (feat) => { // least squares on the learn windows for the given feature columns
        const X = learn.map(feat), n = X[0].length, A = Array.from({length: n}, () => new Array(n).fill(0)), y = new Array(n).fill(0);
        learn.forEach((w, r) => { for (let i = 0; i < n; i++) { y[i] += X[r][i] * w.error; for (let j = 0; j < n; j++) A[i][j] += X[r][i] * X[r][j]; } });
        for (let i = 0; i < n; i++) A[i][i] += 1e-6 * learn.length;
        for (let c = 0; c < n; c++) { let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
            [A[c], A[piv]] = [A[piv], A[c]]; [y[c], y[piv]] = [y[piv], y[c]];
            for (let r = 0; r < n; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let j = c; j < n; j++) A[r][j] -= k * A[c][j]; y[r] -= k * y[c]; } }
        const coef = y.map((v, i) => v / A[i][i]);
        return (w) => w.error - feat(w).reduce((a, x, i) => a + x * coef[i], 0);
    };
    const onlyHour = fitWith((w) => w.effects), onlyHeat = fitWith((w) => [w.dq]), both = fitWith((w) => [...w.effects, w.dq]);
    console.log(`  unseen days, 3 h RMS: none ${f(rms(test.map((w) => w.error)), 3)}, time of day ${f(rms(test.map(onlyHour)), 3)}, change in heat ${f(rms(test.map(onlyHeat)), 3)}, both ${f(rms(test.map(both)), 3)}`);
    // By day type: a profile for working days and one for days off, each learned on its own days.
    const cw = solve(learn.filter((w) => !w.free)), cf = learn.some((w) => w.free) ? solve(learn.filter((w) => w.free)) : cw;
    const shownTyped = (w) => w.error - w.effects.reduce((a, e, i) => a + e * (w.free ? cf : cw)[i], 0);
    console.log(`  with a profile per day type: ${f(rms(test.map(shownTyped)), 3)} K (days off in training: ${new Set(learn.filter((w) => w.free).map((w) => w.day)).size})`);
    // --cycle-on d1,d2,…: the model's 3 h error by start hour on those days, with no profile (e.g. days
    // the pump ran on its own curve, to tell the house's own rhythm from Autopilot's daily shifts).
    if (option('cycle-on')) {
        const days = new Set(option('cycle-on').split(','));
        // The fitted house tracked from the history's first slot, so early days are scored too.
        const every = windows(p, track(fit.ekf, all), all[0].slot, Infinity);
        const all3 = every.filter((w) => days.has(w.day));
        const others = every.filter((w) => !days.has(w.day));
        const line = (ws) => bands.map(([a, b]) => { const g = ws.filter((w) => w.hour >= a && w.hour < b); return `${a}–${b} ${f(mean(g.map((w) => w.error)), 2, 5)} (${g.length})`; }).join(', ');
        console.log(`  error by start hour on ${[...days].join(', ')}: ${line(all3)}`);
        console.log(`  error by start hour on every other day:            ${line(others)}`);
    }
    if (process.argv.includes('--by-day')) {
        const days = [...new Set(test.map((w) => w.day))];
        for (const d of days) {
            const g = test.filter((w) => w.day === d);
            console.log(`    ${d}${g[0].free ? ' (off)' : '      '} ${String(g.length).padStart(3)} windows: ${f(rms(g.map((w) => w.error)), 3)} → ${f(rms(g.map(shown)), 3)} (one profile), ${f(rms(g.map(shownTyped)), 3)} (per day type)`);
        }
    }
    console.log('  unseen days, mean error by start hour (without → with): ' + bands.map(([a, b]) => {
        const g = test.filter((w) => w.hour >= a && w.hour < b);
        return `${a}–${b} ${f(mean(g.map((w) => w.error)), 2, 5)} → ${f(mean(g.map(shown)), 2, 5)}`;
    }).join(',  '));
}
