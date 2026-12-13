// Maintainer tool (not shipped: see .homeyignore). Scores a comfort range trial: a week on each of
// Autopilot heating's comfort ranges, compared day by day. Reads only.
//
// Per local day, from the Autopilot history file (lib/autopilot/history.ts) and the house model
// saved beside it:
//   - saved: what the day would have cost with the BT1 offsets Autopilot fed held at their average
//     (the app's "before Autopilot" cost, lib/autopilot/shift-cost.ts `shiftEffect`), minus what it cost. Weather
//     and prices are the same on both sides, so weeks with different weather can be compared.
//   - cost: heating electricity at each slot's price, the hot water share of a slot left out.
//   - spread: the day's most expensive hour minus its cheapest, to even out flat and spiky weeks.
//   - indoor, thermostat and BT1 offset (fed − real outdoor; 0 in slots nobody fed) per slot, and
//     which slots Autopilot fed: the page splits the offset into the day's steady part (its mean
//     over the fed slots, what before Autopilot holds) and the part that moved heat between hours.
// The first two days of each week are drawn but not scored, while the house adjusts.
// The day the history ends in is scored up to its last slot and marked running (`upTo`), so a
// refresh shows today so far.
//
//   node --import tsx dev/comfort-trial.mjs <history .bin url or file>
//        --week comfortable=2026-11-30 --week save_some=2026-12-07 --week save_most=2026-12-14
//        [--tz Europe/Stockholm] [--html <out.html>] [--json <out.json>] [--events <events.json>]
//
// The history URL is in the app log at start and in the app setting `autopilotHistoryFile.<device id>`
// (dev/read-autopilot-history.mjs). The model is read from the same name with `.model.json`.
// --html fills dev/comfort-trial.html with the weeks; opened as it is, that page shows mock weeks.
// A week is 7 local days of 96 slots from the given date's midnight (a clock change day is not
// handled: run the trial clear of one).
import fs from 'node:fs';
import {FLAG, History, applyJournal} from '../lib/autopilot/history.ts';
import {electricityPerSlot} from '../lib/autopilot/heat.ts';
import {SLOT_MS} from '../lib/autopilot/prices.ts';
import {SHIFT_MISSING, shiftEffect} from '../lib/autopilot/shift-cost.ts';
import {planShift} from '../lib/autopilot/planner.ts';
import {PROFILE_LIMITS} from '../lib/autopilot/live.ts';

const argv = process.argv.slice(2);
const flag = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const all = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const source = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
// `--week key=date=Label=days` names a stretch that wasn't a range run (Setup), drawn apart in grey,
// and may give its length in days (7 by default). `--from <ISO time>` leaves out every slot and event
// before it: the start of what is compared.
const weeks = all('week').map((w) => { const [key, date, label, days] = w.split('='); return {key, date, label, days: days ? Number(days) : 7}; });
const fromSlot = flag('from') ? Math.floor(Date.parse(flag('from')) / 900_000) : -Infinity;
if (!source || !weeks.length || weeks.some((w) => !PROFILE_LIMITS[w.key] || !/^\d{4}-\d{2}-\d{2}$/.test(w.date ?? ''))) {
    console.error('usage: node --import tsx dev/comfort-trial.mjs <history .bin> --week <comfortable|save_some|save_most>=YYYY-MM-DD … '
        + '[--tz <zone>] [--html <out>] [--json <out>]');
    process.exit(1);
}
const timeZone = flag('tz', 'Europe/Stockholm');
const DAYS = 7, SLOTS = 96, HOUR = 3_600_000;

const read = async (path) => (/^https?:/.test(path)
    ? fetch(path).then(async (r) => (r.ok ? Buffer.from(await r.arrayBuffer()) : undefined))
    : fs.promises.readFile(path).catch(() => undefined));
const file = await read(source);
const history = file && History.deserialize(file);
if (!history) { console.error(`Could not read a history file from ${source}.`); process.exit(1); }
const journal = await read(`${source}.journal`);
if (journal?.length) applyJournal(history, journal, History.fieldCount(file));
const modelRaw = await read(source.replace(/\.bin$/, '.model.json'));
const fit = modelRaw ? JSON.parse(modelRaw.toString('utf8')).fit : undefined;
if (!fit?.params) console.warn('No house model beside the history. Savings unavailable.');
// The pump's response as the collector builds it (collector.ts `shiftEffect`).
const pump = fit?.pump?.supply && fit.pump.heatPerSupplyK > 0
    ? {supply: fit.pump.supply, heatPerSupplyK: fit.pump.heatPerSupplyK, shiftOnly: true, ...(fit.pump.cop ? {cop: fit.pump.cop} : {})}
    : fit?.lever > 0 ? {lever: fit.lever} : {};

// Local midnight of `date` in the trial's time zone, as UTC ms.
const parts = new Intl.DateTimeFormat('en-GB', {timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'});
const localAsUtc = (ms) => {
    const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
};
const midnight = (date) => {
    const target = Date.parse(`${date}T00:00:00Z`);
    let t = target;
    for (let k = 0; k < 3; k++) t = target - (localAsUtc(t) - t);
    return t;
};

const range = history.range();
const lastSlot = range[range.length - 1] ?? -Infinity;
const rows = range.map((slot) => ({slot, ...history.get(slot)}));
const electricity = electricityPerSlot(rows.map((r) => ({slot: r.slot, emeter: r.emeter, pw: r.pw})));
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v, d) => (fin(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** One local day: the model's saving and the day's facts. */
function scoreDay(first) {
    // Slots the history has reached: all of a past day, today up to the last slot read.
    const end = Math.max(0, Math.min(SLOTS, lastSlot - first + 1));
    const slots = [], shift = [];
    let missing = 0, cost = 0, read = 0, broken = false, metered = 0, used = 0;
    const hourPrices = new Map();
    for (let k = 0; k < SLOTS; k++) {
        const slot = first + k, v = slot >= fromSlot ? history.get(slot) : undefined;
        const fed = !!v && (v.flags & FLAG.fedOutdoor) !== 0;
        slots.push({
            indoor: v && fin(v.ti) ? v.ti : NaN, setpoint: v && fin(v.tset) ? v.tset : NaN, price: v && fin(v.price) ? v.price : NaN,
            offset: v && fed && fin(v.bt1) && fin(v.te) ? v.bt1 - v.te : v ? 0 : NaN, fed: v ? (fed ? 1 : 0) : null,
        });
        if (v) read++;
        if (v && fin(v.price)) {
            const kwh = electricity.get(slot);
            if (fin(kwh)) {
                const heating = kwh * (1 - (fin(v.dhw) ? v.dhw : 0));
                cost += heating * v.price;
                used += heating;
                metered++;
            }
            const hour = Math.floor(slot * SLOT_MS / HOUR) * HOUR;
            hourPrices.set(hour, [...(hourPrices.get(hour) ?? []), v.price]);
        }
        // The shift's inputs, gaps filled as the collector fills them.
        if (k >= end) continue;
        if (v && fin(v.te) && fin(v.bt1)) shift.push({slot, te: v.te, bt1: v.bt1, ti: v.ti, busy: v.dhw >= 0.5, fed});
        else if (shift.length && ++missing <= SHIFT_MISSING) shift.push({...shift[shift.length - 1], slot, ti: NaN, fed});
        else broken = true;
    }
    const prices = new Map([...hourPrices].map(([h, ps]) => [h, mean(ps)]));
    const hourly = [...prices.values()];
    let saved = 0;
    const effect = fit?.params && !broken && end > 0 && shift.length === end ? shiftEffect(fit.params, pump, shift) : undefined;
    if (effect) {
        // Before Autopilot minus paid: the electricity the shift added, at its hour's price, given back, and
        // the heat the day left in the house beyond the steady one, at the day's average price.
        for (const [hour, extra] of effect.hours) saved -= extra * (prices.get(hour) ?? mean(hourly));
        saved += effect.carry * mean(hourly);
    }
    return {
        shift, metered, missing, flat: used * mean(hourly) - cost,
        slots, data: end >= 16 && read >= end * 0.75 && hourly.length >= end / 4 * 0.8, modelled: !!effect,
        ...end > 0 && end < SLOTS ? {upTo: (first + end) * SLOT_MS} : {},
        saved, cost, spread: hourly.length ? Math.max(...hourly) - Math.min(...hourly) : 0,
    };
}

// --audit is offline. Replay the planner with perfect price and weather knowledge,
// the same starting state and the same steady offset as the recorded run. Score both
// schedules against that one reference, including terminal heat at the daily mean.
// The replay is a diagnostic, not an achievable promise or an optimum.
function audit(s, limits, index, date) {
    const next = new Date(Date.parse(date + 'T12:00Z') + 86400000).toISOString().slice(0, 10);
    if (index < 2) return {skip: 'settling'};
    if (midnight(next) - midnight(date) !== 24 * HOUR) return {skip: 'clock change'};
    if (!s.modelled || s.upTo || s.missing || s.metered !== SLOTS || !s.slots.every(x => fin(x.indoor) && fin(x.setpoint)))
        return {skip: 'incomplete', metered: s.metered};
    const fed = s.shift.filter(x => x.fed);
    if (fed.length < .8 * SLOTS) return {skip: 'insufficient control'};
    const steady = mean(fed.map(x => x.te - x.bt1));
    const first = s.shift[0];
    const forecast = s.shift.map((x, i) => ({te: x.te, busy: x.busy, price: s.slots[i].price, sun: 0}));
    const state = {ti: first.ti, tm: first.ti, curve: first.bt1, bias: first.te - first.bt1};
    const plan = planShift(fit.params, s.slots.map(x => x.setpoint), state, forecast, limits, pump);
    const centre = mean(plan.shift.filter((_, i) => s.shift[i].fed));
    const replay = s.shift.map((x, i) => x.fed ? {...x, bt1: x.te - (steady + plan.shift[i] - centre)} : x);
    const effect = shiftEffect(fit.params, pump, replay);
    const prices = forecast.map(x => x.price);
    let hindsight = effect.carry * mean(prices);
    for (let h = 0; h < 24; h++) {
        const hour = first.slot * SLOT_MS + h * HOUR;
        hindsight -= effect.hours.get(hour) * mean(prices.slice(h * 4, h * 4 + 4));
    }
    return {thermal: round(s.saved, 2), hindsight: round(hindsight, 2), flatPriceDifference: round(s.flat, 2)};
}

const out = weeks.map(({key, date, label, days: len}) => {
    const limits = PROFILE_LIMITS[key];
    const week = {key, ...label ? {label} : {}, band: limits.lower, maxOff: Math.max(limits.maxBias, limits.maxCoastBias), start: Date.parse(`${date}T00:00:00Z`),
        first: Math.round(midnight(date) / SLOT_MS), indoor: [], offset: [], fed: [], price: [], setpoint: [], days: []};
    for (let d = 0; d < len; d++) {
        const day = new Date(Date.parse(`${date}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
        const first = Math.round(midnight(day) / SLOT_MS);
        const s = scoreDay(first);
        for (const x of s.slots) {
            week.indoor.push(round(x.indoor, 2)); week.offset.push(round(x.offset, 2)); week.fed.push(x.fed);
            week.price.push(round(x.price, 3)); week.setpoint.push(round(x.setpoint, 1));
        }
        week.days.push({at: Date.parse(`${day}T00:00:00Z`), date: day, saved: s.modelled ? round(s.saved, 3) : null,
            cost: s.metered ? round(s.cost, 3) : null,
            ...argv.includes('--audit') ? {audit: audit(s, limits, d, day)} : {},
            spread: round(s.spread, 3), data: s.data, modelled: s.modelled, ...s.upTo ? {upTo: s.upTo} : {}});
    }
    return week;
});

const setpoints = out.flatMap((w) => w.setpoint).filter(fin).sort((a, b) => a - b);
const setpoint = setpoints.length ? setpoints[Math.floor(setpoints.length / 2)] : 22.5;

// The console view: one row per day.
const pad = (s, n) => String(s).padStart(n);
console.log(`Thermostat ${setpoint} °C (median). Model: ${fit?.params ? 'yes' : 'none'}.`);
console.log(`${'day'.padEnd(11)} ${'range'.padEnd(12)} ${pad('saved', 7)} ${pad('cost', 7)} ${pad('spread', 7)} ${pad('pre K·h', 8)} ${pad('ease K·h', 9)} ${pad('indoor', 12)}  note`);
for (const w of out) {
    w.days.forEach((d, k) => {
        const off = w.offset.slice(k * SLOTS, (k + 1) * SLOTS).filter(fin), ins = w.indoor.slice(k * SLOTS, (k + 1) * SLOTS).filter(fin);
        const pre = off.reduce((a, v) => a + Math.max(0, -v) * 0.25, 0), ease = off.reduce((a, v) => a + Math.max(0, v) * 0.25, 0);
        const note = [!d.data ? 'too few slots' : k < 2 ? 'settling in' : !d.modelled ? 'no model run' : '',
            d.upTo ? `running, to ${new Date(d.upTo).toISOString().slice(11, 16)}Z` : ''].filter(Boolean).join(', ');
        console.log(`${d.date} ${w.key.padEnd(12)} ${pad(d.saved?.toFixed(2) ?? '—', 7)} ${pad(d.cost?.toFixed(2) ?? '—', 7)} ${pad((d.spread ?? 0).toFixed(2), 7)} `
            + `${pad(pre.toFixed(0), 8)} ${pad(ease.toFixed(0), 9)} ${pad(ins.length ? `${Math.min(...ins).toFixed(1)}–${Math.max(...ins).toFixed(1)}` : '-', 12)}  ${note}`);
    });
}

if (argv.includes('--audit')) {
    console.table(out.flatMap(w => w.days.map(d => ({date: d.date, ...d.audit}))));
}

// Events that may move the result: the curve, offset, thermostat and room control as the history
// recorded them, plus the hand-kept list (--events, JSON [{at, text}]) for what it doesn't record:
// a new model, a fix installed, a restart, a wrong day type.
const events = [];
{
    const lo = Math.min(...out.map((w) => w.first)), hi = Math.max(...out.map((w) => w.first + w.days.length * SLOTS));
    const named = {hoffset: (a, b) => `Curve offset ${a > 0 ? '+' : ''}${a} → ${b > 0 ? '+' : ''}${b}`,
        hcurve: (a, b) => `Heat curve ${a} → ${b}`, tset: (a, b) => `Thermostat ${a} → ${b} °C`,
        roomctl: (a, b) => `Room control ${a ? 'on' : 'off'} → ${b ? 'on' : 'off'}`};
    const last = {};
    for (const r of rows) {
        for (const f of Object.keys(named)) {
            if (!fin(r[f])) continue;
            if (fin(last[f]) && r[f] !== last[f] && r.slot >= lo && r.slot < hi && r.slot >= fromSlot) events.push({slot: r.slot, text: named[f](last[f], r[f]), auto: true});
            last[f] = r[f];
        }
    }
    const listed = flag('events');
    if (listed) for (const e of JSON.parse(fs.readFileSync(listed, 'utf8'))) {
        const slot = Math.floor(Date.parse(e.at) / SLOT_MS);
        if (slot >= lo && slot < hi && slot >= fromSlot) events.push({slot, text: e.text});
    }
    events.sort((a, b) => a.slot - b.slot);
    // Events in one slot share one marker.
    for (let k = events.length - 1; k > 0; k--) if (events[k].slot === events[k - 1].slot) {
        events[k - 1].text += '; ' + events[k].text; events.splice(k, 1);
    }
    for (const e of events) console.log(`event ${new Date(e.slot * SLOT_MS).toISOString().slice(0, 16)}Z  ${e.text}`);
}

const data = {generated: new Date().toISOString().slice(0, 10), setpoint, weeks: out, events};
const jsonOut = flag('json');
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(data));
const htmlOut = flag('html');
if (htmlOut) {
    const page = fs.readFileSync(new URL('./comfort-trial.html', import.meta.url), 'utf8');
    if (!page.includes('/*TRIAL*/null')) { console.error('dev/comfort-trial.html has no /*TRIAL*/null to fill.'); process.exit(1); }
    fs.writeFileSync(htmlOut, page.replace('/*TRIAL*/null', JSON.stringify(data).replace(/</g, '\\u003c')));
    console.log(`Wrote ${htmlOut}.`);
}
