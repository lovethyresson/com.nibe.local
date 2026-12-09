// Replays the Autopilot heating base offset (lib/autopilot/base-offset.ts) over a heating history, open loop:
// every slot is fed the bias the pump really got (outdoor − fed BT1), the base offset learns from the
// indoor really measured, and b is the replay's own. Prints b and the base offset's gap each hour next
// to the measured 24 h gap, for the house model as fitted and for variants with less of its heat
// capacity on the air node (a house whose air answers the curve faster).
//
//   npx tsx dev/replay-base-offset.mts <smart-….bin> <….model.json> [--from ISO] [--lever kW/K]
//     [--offset-step K] [--log apprun.log …]
//
// --log: app logs whose "Autopilot heating hour" lines give the app's own b and gap, for checking
// the replay against the app. A curve offset change hands b over as the app does (handOver), at
// --offset-step K of bias per step.
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history';
import {BaseOffsetState, gapOf, handOver, baseOffsetGains, noteSlot, readSlots, restartResponse, stepBaseOffset} from '../lib/autopilot/base-offset';
import type {HouseParams} from '../lib/autopilot/model';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const logs: string[] = [];
args.forEach((a, i) => { if (a === '--log') logs.push(args[i + 1]); });
const [binPath, modelPath] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const from = Date.parse(opt('--from') ?? '2026-11-28T18:45:00Z');
const lever = Number(opt('--lever') ?? 0.113);
const offsetStep = Number(opt('--offset-step') ?? 1.51);
const SETPOINT = 22.5;
const resetArg = opt('--reset')?.split('=');
const reset = resetArg ? {slot: Math.floor(Date.parse(resetArg[0]) / 900_000), b: Number(resetArg[1])} : undefined;

const raw = fs.readFileSync(binPath);
const h = History.deserialize(raw)!;
if (fs.existsSync(binPath + '.journal')) applyJournal(h, fs.readFileSync(binPath + '.journal'), History.fieldCount(raw));
const fit: HouseParams = JSON.parse(fs.readFileSync(modelPath, 'utf8')).fit.params;
const slots = h.range().filter((s) => s * 900_000 >= from);
const rec = (s: number) => h.get(s) as any;

// The app's own b and gap per hour, from its logs.
const logged = new Map<number, {b: number; gap: number}>();
for (const p of logs) for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^(\S+)Z .*Autopilot heating hour:.*(?:level b|base offset) ([-\d.]+) at home [\d.]+, gap ([-\d.]+) K/.exec(line);
    if (m) logged.set(Math.floor(Date.parse(m[1] + 'Z') / 900_000), {b: Number(m[2]), gap: Number(m[3])});
}

/** The model with `share` of its air capacity moved onto the mass: the same total capacity and
 *  heat loss, the air answering faster. */
function variant(share: number): HouseParams {
    return {...fit, ci: fit.ci * (1 - share), cm: fit.cm + fit.ci * share};
}

function replay(house: HouseParams) {
    const gains = baseOffsetGains(house, lever);
    let state: BaseOffsetState = {b: 0, ring: []};
    let offset: number | undefined;
    const out: {slot: number; b: number; gap?: number; measured?: number}[] = [];
    for (const s of slots) {
        const r = rec(s);
        if (!r || r.bt1 === undefined || r.te === undefined) continue;
        if (offset !== undefined && r.hoffset !== undefined && r.hoffset !== offset)
            state = handOver(state, -(r.hoffset - offset) * offsetStep, gains); // a higher offset gives the heat b gave
        if (r.hoffset !== undefined) offset = r.hoffset;
        // The app's own reset (--reset ISO=b): b set there and the bias response restarted from no
        // bias (restartResponse), as the base offset fix installed on 29 Nov did (d7cd104).
        if (reset && s === reset.slot) state = restartResponse({...state, b: reset.b}, s);
        const bias = r.te - r.bt1;
        state = noteSlot(state, {slot: s, target: SETPOINT, b: state.b, shift: bias - state.b, usable: true}, gains);
        state = readSlots(state, s, (k) => { const v = rec(k); return v ? {ti: v.ti, busy: v.dhw === true} : undefined; });
        state = stepBaseOffset(state, s, SETPOINT, true, gains);
        if (s % 4 === 0) {
            const g = gapOf(state, SETPOINT, gains);
            const win = slots.filter((k) => k < s && k >= s - 96).map(rec)
                .filter((v) => !!v && Number.isFinite(v.ti) && v.dhw !== true);
            const measured = win.length >= 48 ? SETPOINT - win.reduce((a: number, v: any) => a + v.ti, 0) / win.length : undefined;
            out.push({slot: s, b: state.b, gap: g?.gap, measured});
        }
    }
    return out;
}

const fmt = (v: number | undefined, d = 2) => (v === undefined ? '   –' : (v >= 0 ? '+' : '') + v.toFixed(d));
const runs: [string, HouseParams][] = [['fitted', fit], ['air 50 %', variant(0.5)], ['air 20 %', variant(0.2)], ['air 10 %', variant(0.1)]];
const results = runs.map(([name, house]) => ({name, rows: replay(house)}));
console.log(`House: heat loss ${(fit.heatLoss * 1000).toFixed(0)} W/K, air ${fit.ci.toFixed(1)} / mass ${fit.cm.toFixed(1)} kWh/K, lever ${lever} kW/K.`);
console.log('\nGap error against the measured 24 h gap (positive: reads the house colder than it is):');
for (const {name, rows} of results) {
    const e = rows.filter((r) => r.gap !== undefined && r.measured !== undefined && r.slot * 900_000 >= from + 86_400_000)
        .map((r) => r.gap! - r.measured!);
    const mean = e.reduce((a, v) => a + v, 0) / e.length;
    const rms = Math.sqrt(e.reduce((a, v) => a + v * v, 0) / e.length);
    console.log(`  ${name.padEnd(9)} mean ${fmt(mean)}  rms ${rms.toFixed(2)}  b now ${fmt(rows.at(-1)!.b)}  b peak ${fmt(Math.max(...rows.map((r) => r.b)))}`);
}
const app = [...logged.entries()];
if (app.length) {
    const fitted = new Map(results[0].rows.map((r) => [r.slot, r]));
    const pairs = app.map(([s, v]) => [v, fitted.get(s)] as const).filter(([, r]) => r?.gap !== undefined);
    const db = pairs.map(([v, r]) => r!.b - v.b), dg = pairs.map(([v, r]) => r!.gap! - v.gap);
    const m = (xs: number[]) => xs.reduce((a, v) => a + v, 0) / xs.length;
    console.log(`\nReplay (fitted) against the app's own log, ${pairs.length} hours: b ${fmt(m(db))} mean diff, gap ${fmt(m(dg))} mean diff.`);
}
console.log('\nEvery 12 h: measured gap | app gap, b | replay gap, b per variant');
for (let i = 0; i < results[0].rows.length; i += 12) {
    const s = results[0].rows[i].slot;
    const a = logged.get(s);
    const cells = results.map(({rows}) => `${fmt(rows[i].gap)} ${fmt(rows[i].b)}`).join(' | ');
    console.log(`${new Date(s * 900_000).toISOString().slice(5, 16)} ${fmt(results[0].rows[i].measured)} | ${a ? `${fmt(a.gap)} ${fmt(a.b)}` : '      –     '} | ${cells}`);
}
