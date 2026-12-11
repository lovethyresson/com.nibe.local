// Maintainer tool (not shipped). The hot water trial: three strategies on the same real water use.
// Reads only: the hot water log the app writes on the Homey (…shadow.jsonl, with its …model.json).
//
//   Planner measured   what ran (Autopilot's own planner), from the log: the pump's power while
//                      charging times the slot's price.
//   Planner simulated  the live planner (`autopilotCharge`) driving the simulated tank: how far the
//                      tank simulation is from Planner measured is the error bar on the other two.
//   Night + top-ups    night heating plus top-ups (hotwater-strategies.ts `nightTopUpPolicy`).
//   your Flow          the owner's last Flow (`flowPolicy`): under 50 L, a cheap hour by its rules.
//
// Draws come from the log: each slot's fall in stored heat, plus the heat a running charge put in
// (from the heat counter, `tankHeatIn`), less the standing loss. The forecast the policies plan on
// is the model's profile, never the real draw. The model file is today's, so early days are planned
// with a profile learned partly after them (a small look-ahead on the forecast only).
//
//   npx tsx dev/trial-hot-water.mts <log url or file> [--from 2026-11-21] [--flow-stop 50] [--trace tank-trace.jsonl] [--modes] [--json out.json]
//   --json with --modes adds each day's `modes` (the three modes replayed), for the Hot water test log
import fs from 'node:fs';
import {HotwaterModel, KWH_PER_LITRE, localClock, profileFor, tankHeatIn, DayType} from '../lib/autopilot/hotwater-learner';
import {autopilotCharge, comfortInputs, MAX_C, USED_LITRES} from '../lib/autopilot/hotwater-shadow';
import {HotwaterComfort} from '../lib/autopilot/hotwater-comfort';
import {MAX_STARTS_PER_DAY} from '../lib/autopilot/hotwater-lever';
import {plannedHours} from '../lib/autopilot/hotwater-planner';
import {SimSlot, SimTank, flowPolicy, nightTopUpPolicy, simulate, Policy, DayResult} from '../lib/autopilot/hotwater-strategies';
import {SLOT_MS} from '../lib/autopilot/prices';
import {MODE_TRIAL_FROM, TRIAL_FROM, trialArm} from '../lib/autopilot/hotwater-trial';

const arg = (name: string, fallback?: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
};
const source = process.argv[2];
if (!source) { console.error('usage: npx tsx dev/trial-hot-water.mts <log> [--from YYYY-MM-DD] [--flow-stop 50]'); process.exit(1); }
const read = async (p: string) => /^https?:/.test(p) ? Buffer.from(await (await fetch(p)).arrayBuffer()).toString('utf8') : fs.readFileSync(p, 'utf8');
const text = await read(source);
const modelText = await read(source.replace(/\.shadow\.jsonl$/, '.model.json'));
const model: HotwaterModel = JSON.parse(modelText).model;
if (!model?.charge || !model.loss) { console.error('the model has no charge or loss yet'); process.exit(1); }
const tz = arg('tz', 'Europe/Stockholm')!;
const clock = localClock(tz);
const from = arg('from', '2026-11-21')!;
const flowStop = Number(arg('flow-stop', '50'));

type Line = {at: string; litres?: number; produced?: number; ctx?: {price?: number; powerW?: number; dt?: DayType; reserve?: number; maxC?: number; tank?: {litres: number; inletC: number}}};
const lines: Line[] = text.split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r.at && r.ctx ? [r] : []; } catch { return []; } });
const rows = lines.filter((r) => clock(Date.parse(r.at)).date >= from && Number.isFinite(r.litres) && Number.isFinite(r.ctx?.price));
if (rows.length < 96) { console.error(`only ${rows.length} usable slots from ${from}`); process.exit(1); }
const tank = rows.at(-1)!.ctx!.tank ?? {litres: 175, inletC: 10};
const sim: SimTank = {tank, charge: model.charge, loss: model.loss, reserveLitres: rows.at(-1)!.ctx!.reserve ?? 40, maxC: rows.at(-1)!.ctx!.maxC ?? MAX_C};

// Slots, and each slot's real draw. A gap (a missing line) is carried as no draw: rare, and flagged.
const slots: SimSlot[] = [];
const measured = new Map<string, {el: number; cost: number}>();
let gaps = 0;
for (let i = 0; i < rows.length; i++) {
    const r = rows[i], at = Date.parse(r.at), c = clock(at);
    const next = rows[i + 1];
    let draw = 0;
    if (next && Date.parse(next.at) === at + SLOT_MS) {
        const s0 = r.litres! * KWH_PER_LITRE, s1 = next.litres! * KWH_PER_LITRE;
        const produced = Number.isFinite(next.produced) && Number.isFinite(r.produced) ? Math.max(0, next.produced! - r.produced!) : 0;
        const heatIn = tankHeatIn(produced, 0.25, (s0 + s1) / 2, model.charge);
        const loss = (model.loss.base + model.loss.perKwh * s0) * 0.25;
        draw = s0 + heatIn - loss - s1;
    } else if (next) gaps++;
    slots.push({at, price: r.ctx!.price!, draw, hour: c.hour, date: c.date, dayType: r.ctx!.dt === 'free' ? 'free' : 'working'});
    const m = measured.get(c.date) ?? {el: 0, cost: 0};
    const el = (r.ctx!.powerW ?? 0) * 0.25 / 1000;
    m.el += el; m.cost += el * r.ctx!.price!;
    measured.set(c.date, m);
}

// With --trace (the per-minute tank trace, TEMP(tank trace)): each slot's draw is the house water
// meter's litres in it, as 40 °C litres of heat (KWH_PER_LITRE). The meter counts cold water too,
// so the size is calibrated below like any other draw; the timing is the meter's, to the minute.
const tracePath = arg('trace');
const meteredByDay = new Map<string, number>();
if (tracePath) {
    const meter = new Map<number, number>();
    let prev: {slot: number; water: number} | undefined;
    for (const l of fs.readFileSync(tracePath, 'utf8').split('\n')) {
        let r: any; try { r = JSON.parse(l); } catch { continue; }
        if (!Number.isFinite(r?.water)) continue;
        const slot = Math.floor(Date.parse(r.t) / SLOT_MS);
        if (prev && r.water >= prev.water && r.water - prev.water < 500) meter.set(slot, (meter.get(slot) ?? 0) + r.water - prev.water);
        prev = {slot, water: r.water};
    }
    const first = Math.min(...meter.keys()), last = Math.max(...meter.keys());
    const kept = slots.filter((s) => s.at / SLOT_MS > first && s.at / SLOT_MS < last);
    slots.length = 0;
    for (const s of kept) {
        const l = meter.get(s.at / SLOT_MS) ?? 0;
        s.draw = l * KWH_PER_LITRE;
        meteredByDay.set(s.date, (meteredByDay.get(s.date) ?? 0) + l);
        slots.push(s);
    }
    console.log(`Draws from the water meter: ${kept.length} slots, ${(kept.reduce((a, s) => a + s.draw, 0) / KWH_PER_LITRE).toFixed(0)} L metered.`);
}

// Each slot's raw draw is the litres estimate's change, which wobbles both ways. Clamping each at
// zero would count every downward wobble as water used: per day the clamped draws are scaled to the
// day's heat balance (the unclamped sum), so the day's total is what the tank really gave out and
// the shape is where it went.
if (!tracePath) {
    const byDay = new Map<string, number[]>();
    slots.forEach((s, i) => (byDay.get(s.date) ?? byDay.set(s.date, []).get(s.date)!).push(i));
    for (const idx of byDay.values()) {
        const raw = idx.reduce((a, i) => a + slots[i].draw, 0);
        const clamped = idx.reduce((a, i) => a + Math.max(0, slots[i].draw), 0);
        const scale = clamped > 0 ? Math.max(0, raw) / clamped : 0;
        for (const i of idx) slots[i].draw = Math.max(0, slots[i].draw) * scale;
    }
}

// The forecast every policy plans on: the model's profile for the slot's day type, blended toward P80.
const hourly = new Map<string, number[]>();
const forecast = (k: number) => {
    const s = slots[k];
    const p = profileFor(model, s.dayType);
    if (!p) return 0;
    const key = s.dayType;
    const byHour = hourly.get(key) ?? hourly.set(key, plannedHours(p)).get(key)!;
    return byHour[s.hour] * 0.25;
};

// Planner simulated: the live planner on the simulated tank, with the live start cap (3 a day until 30 Nov).
const prices = new Map(slots.map((s) => [s.at / SLOT_MS, {price: s.price, spot: 0}]));
const capped = (cap: number, p: Policy): Policy => {
    const starts = new Map<string, number>();
    return (v) => {
        const d = p(v);
        if (!d) return d;
        const date = v.slots[v.k].date, n = starts.get(date) ?? 0;
        if (!d.rescue && n >= cap) return undefined;
        starts.set(date, n + 1);
        return d;
    };
};
const planner: Policy = ({k, slots: ss, stored, sim: t}) => {
    const s = ss[k];
    const e = autopilotCharge({slot: s.at / SLOT_MS, prices, model, tank: t.tank, clock, dayType: s.dayType,
        now: {litres: stored / KWH_PER_LITRE, powerW: 0}, reserveLitres: t.reserveLitres, maxC: t.maxC} as any);
    return 'skip' in e ? undefined : {targetC: e.targetC!, rescue: e.reason === 'reserve'};
};

const firstRow = rows.find((r) => Date.parse(r.at) === slots[0].at) ?? rows[0];
const start = firstRow.litres! * KWH_PER_LITRE;
const dates = [...measured.keys()].filter((d) => slots.filter((s) => s.date === d).length >= 92);
// Calibration: neither the litres estimate nor the heat counter measures the water used, so the
// draws are scaled once, until the planner on the simulated tank uses the electricity the Planner
// really used over the whole period. Night + top-ups and your Flow are then judged against Planner
// simulated, day by day on the same draws (paired), so an error in the draws' size hits all three alike.
const base = slots.map((s) => s.draw);
// Each day starts from the real tank at its first slot (the log's litres), so a day is judged on its
// own decisions, not on where an earlier simulated day left the tank. The policy still sees the
// rest of the period (tomorrow's prices) as live would.
const realAt = new Map(rows.map((r) => [Date.parse(r.at), r.litres! * KWH_PER_LITRE]));
const daily = process.argv.includes('--daily');
const run = (p: Policy, scale: number) => {
    slots.forEach((s, i) => { s.draw = base[i] * scale; });
    // Continuous (default): one start for the whole period, so the tank estimate is used once.
    if (!daily) return new Map(simulate(slots, start, sim, p, forecast).map((d) => [d.date, d]));
    const out = new Map<string, DayResult>();
    const days = [...new Set(slots.map((s) => s.date))];
    for (const d of days) {
        const k0 = slots.findIndex((s) => s.date === d);
        const day = simulate(slots.slice(k0), realAt.get(slots[k0].at) ?? start, sim, p, (k) => forecast(k + k0))
            .find((r) => r.date === d);
        if (day) out.set(d, day);
    }
    return out;
};
const measuredEl = dates.reduce((a, d) => a + measured.get(d)!.el, 0);
let scale = 1;
for (let i = 0; i < 8; i++) {
    const el = dates.reduce((a, d) => a + (run(capped(3, planner), scale).get(d)?.el ?? 0), 0);
    if (!(el > 0)) break;
    scale *= measuredEl / el;
}
console.log(`Draws scaled ×${scale.toFixed(2)} so Planner simulated uses Planner measured's ${measuredEl.toFixed(1)} kWh.`);
const results = {
    plannerSim: run(capped(3, planner), scale),
    nightTopUps: run(capped(8, nightTopUpPolicy()), scale),
    flow: run(flowPolicy(flowStop), scale),
};

const f = (v: number, d = 1) => v.toFixed(d).padStart(6);
const cell = (r?: DayResult) => r ? `${f(r.cost)} kr ${f(r.el)} kWh ${String(r.starts).padStart(2)} st ${f(r.minLitres, 0)} L${r.unmet > 0.05 ? ` ${r.unmet.toFixed(1)} short` : ''}` : '';
console.log(`Trial from ${from}: ${slots.length} slots, ${gaps} gaps. Tank ${tank.litres} L, minimum ${sim.reserveLitres} L, Flow stop ${flowStop} °C.`);
console.log(`date        Planner measured     | Planner simulated               | Night + top-ups                 | your Flow`);
const sum = {planner: 0, plannerSim: 0, nightTopUps: 0, flow: 0, plannerEl: 0, plannerSimEl: 0, nightTopUpsEl: 0, flowEl: 0,
    plannerSimShort: 0, nightTopUpsShort: 0, flowShort: 0, plannerSimStarts: 0, nightTopUpsStarts: 0, flowStarts: 0};
for (const d of dates) {
    const m = measured.get(d)!, plannerSim = results.plannerSim.get(d), nightTopUps = results.nightTopUps.get(d), flow = results.flow.get(d);
    console.log(`${d}  ${f(m.cost)} kr ${f(m.el)} kWh | ${cell(plannerSim)} | ${cell(nightTopUps)} | ${cell(flow)}`);
    sum.planner += m.cost; sum.plannerEl += m.el; sum.plannerSim += plannerSim?.cost ?? 0; sum.plannerSimEl += plannerSim?.el ?? 0;
    sum.nightTopUps += nightTopUps?.cost ?? 0; sum.nightTopUpsEl += nightTopUps?.el ?? 0; sum.flow += flow?.cost ?? 0; sum.flowEl += flow?.el ?? 0;
    sum.plannerSimShort += plannerSim?.unmet ?? 0; sum.nightTopUpsShort += nightTopUps?.unmet ?? 0; sum.flowShort += flow?.unmet ?? 0;
    sum.plannerSimStarts += plannerSim?.starts ?? 0; sum.nightTopUpsStarts += nightTopUps?.starts ?? 0; sum.flowStarts += flow?.starts ?? 0;
}
console.log(`total       ${f(sum.planner)} kr ${f(sum.plannerEl)} kWh | ${f(sum.plannerSim)} kr ${f(sum.plannerSimEl)} kWh | ${f(sum.nightTopUps)} kr ${f(sum.nightTopUpsEl)} kWh | ${f(sum.flow)} kr ${f(sum.flowEl)} kWh`);
// Water not delivered, made up at the period's mean price and the tank's COP: what a strategy that
// leaves the tank empty would really have cost to give the same water.
const meanPrice = slots.reduce((a, s) => a + s.price, 0) / slots.length;
const fair = (cost: number, short: number) => cost + short / model.charge.cop * meanPrice;
console.log(`starts      Planner simulated ${sum.plannerSimStarts}, Night + top-ups ${sum.nightTopUpsStarts}, your Flow ${sum.flowStarts}`);
console.log(`not delivered (kWh heat)  Planner simulated ${sum.plannerSimShort.toFixed(1)}, Night + top-ups ${sum.nightTopUpsShort.toFixed(1)}, your Flow ${sum.flowShort.toFixed(1)}`);
console.log(`with the shortfall made up  Planner simulated ${fair(sum.plannerSim, sum.plannerSimShort).toFixed(1)} kr, Night + top-ups ${fair(sum.nightTopUps, sum.nightTopUpsShort).toFixed(1)} kr, your Flow ${fair(sum.flow, sum.flowShort).toFixed(1)} kr`);
if (process.argv.includes('--draws')) {
    const byDay = new Map<string, {draw: number; produced: number; minL: number; maxL: number}>();
    for (let i = 0; i < rows.length; i++) {
        const d = slots[i].date, b = byDay.get(d) ?? {draw: 0, produced: 0, minL: Infinity, maxL: 0};
        b.draw += slots[i].draw; b.minL = Math.min(b.minL, rows[i].litres!); b.maxL = Math.max(b.maxL, rows[i].litres!);
        const n = rows[i + 1];
        if (n && Number.isFinite(n.produced) && Number.isFinite(rows[i].produced)) b.produced += Math.max(0, n.produced! - rows[i].produced!);
        byDay.set(d, b);
    }
    for (const [d, b] of byDay) console.log(d, 'draw', b.draw.toFixed(1), 'kWh heat; counter', b.produced.toFixed(1), '; litres', b.minL.toFixed(0), '–', b.maxL.toFixed(0));
}
const out = arg('json');
const r2 = (v: number | undefined, d = 2) => v === undefined || !Number.isFinite(v) ? undefined : Math.round(v * 10 ** d) / 10 ** d;
const pack = (x?: DayResult) => x && {kr: r2(x.cost), kWh: r2(x.el), starts: x.starts, minLitres: r2(x.minLitres, 0), short: r2(x.unmet), rescues: x.rescues};
// A day's type is the one most of its slots carry: the logged type switches a slot late at
// midnight, so the 00:00 slot still has the day before's.
const typeCount = new Map<string, {working: number; free: number}>();
for (const s of slots) { const n = typeCount.get(s.date) ?? {working: 0, free: 0}; n[s.dayType]++; typeCount.set(s.date, n); }
const dayTypeOf = (date: string): DayType => { const n = typeCount.get(date); return n && n.free > n.working ? 'free' : 'working'; };
// From the mode trial on (10 Dec), a day is labelled by the mode in control most of its slots: the
// line's ctx.comfort, absent for Prioritize comfort (the default).
const modeCount = new Map<string, Map<string, number>>();
for (const l of lines) {
    const date = clock(Date.parse(l.at)).date;
    if (date < MODE_TRIAL_FROM) continue;
    const m = (l.ctx as any)?.comfort ?? 'comfortable', c = modeCount.get(date) ?? modeCount.set(date, new Map()).get(date)!;
    c.set(m, (c.get(m) ?? 0) + 1);
}
const inControlOn = (date: string) => date < MODE_TRIAL_FROM ? trialArm(TRIAL_FROM, date, dayTypeOf)
    : [...modeCount.get(date) ?? []].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'comfortable';
// --modes fills this: each mode replayed on every day, for the JSON's `modes`.
let modeResults: Partial<Record<HotwaterComfort, Map<string, DayResult>>> | undefined;
const writeJson = () => out && fs.writeFileSync(out, JSON.stringify({from, scale: r2(scale, 3), meanPrice: r2(slots.reduce((a, s) => a + s.price, 0) / slots.length, 3), cop: model.charge.cop,
    days: dates.map((d) => ({date: d, inControl: inControlOn(d), metered: r2(meteredByDay.get(d), 0), measured: {kr: r2(measured.get(d)!.cost), kWh: r2(measured.get(d)!.el)},
        planner: pack(results.plannerSim.get(d)), nightTopUps: pack(results.nightTopUps.get(d)), flow: pack(results.flow.get(d)),
        ...modeResults ? {modes: Object.fromEntries(Object.entries(modeResults).map(([m, r]) => [m, pack(r!.get(d))]))} : {}}))}, null, 1));

// --variants: the Planner with the minimum switched off, or rescues paused in a window, against the Flow, on
// the same scaled draws. A run-out is a day whose tank reached empty.
if (process.argv.includes('--variants')) {
    const pausing = (p: Policy, from: number, to: number): Policy => (v) => {
        const d = p(v);
        const h = v.slots[v.k].hour;
        const inside = from <= to ? h >= from && h < to : h >= from || h < to;
        return d?.rescue && inside ? undefined : d;
    };
    const row = (name: string, r: Map<string, DayResult>) => {
        const ds = dates.map((d) => r.get(d)).filter((x): x is DayResult => !!x);
        const sum = (k: keyof DayResult) => ds.reduce((a, x) => a + (x[k] as number), 0);
        console.log(`${name.padEnd(34)} ${f(sum('cost'))} kr ${f(sum('el'))} kWh ${String(sum('starts')).padStart(3)} starts ${String(sum('rescues')).padStart(3)} rescues  run-outs ${ds.filter((x) => x.minLitres <= 0.5).length} days`);
    };
    const withReserve = (litres: number): Policy => (v) => planner({...v, sim: {...v.sim, reserveLitres: litres}});
    row('Planner as built (minimum 40 L)', run(capped(3, planner), scale));
    row('Planner, minimum off', run(capped(3, withReserve(0)), scale));
    row('Planner, minimum 20 L', run(capped(3, withReserve(20)), scale));
    row('Planner, rescues paused 22-06', run(capped(3, pausing(planner, 22, 6)), scale));
    row('Planner, rescues paused 17-22', run(capped(3, pausing(planner, 17, 22)), scale));
    row('Planner, rescues paused 06-22', run(capped(3, pausing(planner, 6, 22)), scale));
    row('your Flow', run(flowPolicy(flowStop), scale));
}

// --grid: the planner over floors × shortfall prices × planned-day blends, on the same scaled draws.
// Per setting: kr, kWh, starts, rescues, days the tank reached empty and heat short (kWh).
if (process.argv.includes('--grid')) {
    const tuned = (reserve: number, shortfall: number, blend: number): Policy => ({k, slots: ss, stored, sim: t}) => {
        const s = ss[k];
        const e = autopilotCharge({slot: s.at / SLOT_MS, prices, model, tank: t.tank, clock, dayType: s.dayType,
            now: {litres: stored / KWH_PER_LITRE, powerW: 0}, reserveLitres: reserve, maxC: t.maxC,
            shortfallKrPerKwh: shortfall, drawBlend: blend} as any);
        return 'skip' in e ? undefined : {targetC: e.targetC!, rescue: e.reason === 'reserve'};
    };
    const rows: string[] = [];
    const list = (name: string, dflt: number[]) => (arg(name, '') ? arg(name, '').split(',').map(Number) : dflt);
    for (const blend of list('blends', [0.5, 0])) for (const reserve of list('floors', [40, 20, 0])) for (const shortfall of list('shortfalls', [50, 20, 10, 5, 2])) {
        const r = run(capped(3, tuned(reserve, shortfall, blend)), scale);
        const ds = dates.map((d) => r.get(d)).filter((x): x is DayResult => !!x);
        const sum = (key: keyof DayResult) => ds.reduce((a, x) => a + (x[key] as number), 0);
        const line = [blend, reserve, shortfall, sum('cost').toFixed(1), sum('el').toFixed(1), sum('starts'), sum('rescues'),
            ds.filter((x) => x.minLitres <= 0.5).length, sum('unmet').toFixed(1), Math.round(sum('unmet') / KWH_PER_LITRE)].join('\t');
        rows.push(line);
        console.log(line);
    }
    const flow = run(flowPolicy(flowStop), scale);
    const fs2 = dates.map((d) => flow.get(d)).filter((x): x is DayResult => !!x);
    console.log(['flow', '', '', fs2.reduce((a, x) => a + x.cost, 0).toFixed(1), fs2.reduce((a, x) => a + x.el, 0).toFixed(1),
        fs2.reduce((a, x) => a + x.starts, 0), 0, fs2.filter((x) => x.minLitres <= 0.5).length, fs2.reduce((a, x) => a + x.unmet, 0).toFixed(1)].join('\t'));
}

// --strategies: rescue rules on top of the planner (floor 40 L, today's blend), on the same scaled draws.
// gated: a rescue starts only when the forecast draws before the next cheap hour (a third of the day's
// cheapest prices) reach one shower; small: a rescue heats to MIN_C only. Each with its kr and comfort.
if (process.argv.includes('--strategies')) {
    const byDate = new Map<string, number[]>();
    for (const s of slots) (byDate.get(s.date) ?? byDate.set(s.date, []).get(s.date)!).push(s.price);
    for (const ps of byDate.values()) ps.sort((a, b) => a - b);
    const cheap = (k: number) => { const ps = byDate.get(slots[k].date)!; return slots[k].price <= ps[Math.floor(ps.length / 3)]; };
    const SHOWER_KWH = 40 * KWH_PER_LITRE;
    const ruled = (reserve: number, blend: number, gated: boolean, small: boolean): Policy => (v) => {
        const s = v.slots[v.k];
        const e = autopilotCharge({slot: s.at / SLOT_MS, prices, model, tank: v.sim.tank, clock, dayType: s.dayType,
            now: {litres: v.stored / KWH_PER_LITRE, powerW: 0}, reserveLitres: reserve, maxC: v.sim.maxC, drawBlend: blend} as any);
        if ('skip' in e) return undefined;
        const rescue = e.reason === 'reserve';
        if (rescue && gated && !cheap(v.k)) {
            let need = 0;
            for (let j = v.k; j < v.slots.length && !cheap(j); j++) need += v.forecast(j);
            if (need < SHOWER_KWH) return undefined;
        }
        return {targetC: rescue && small ? 45 : e.targetC!, rescue};
    };
    const show = (name: string, r: Map<string, DayResult>) => {
        const ds = dates.map((d) => r.get(d)).filter((x): x is DayResult => !!x);
        const sum = (key: keyof DayResult) => ds.reduce((a, x) => a + (x[key] as number), 0);
        console.log([name.padEnd(30), sum('cost').toFixed(1), sum('el').toFixed(1), sum('starts'), sum('rescues'),
            ds.filter((x) => x.minLitres <= 0.5).length, sum('unmet').toFixed(1), Math.round(sum('unmet') / KWH_PER_LITRE)].join('\t'));
    };
    // Plan as if there were no floor; a safety net starts a run (to targetC) only when the tank is really under `net` L.
    const netted = (net: number, blend: number, targetC: number, gated: boolean): Policy => (v) => {
        const s = v.slots[v.k];
        const e = autopilotCharge({slot: s.at / SLOT_MS, prices, model, tank: v.sim.tank, clock, dayType: s.dayType,
            now: {litres: v.stored / KWH_PER_LITRE, powerW: 0}, reserveLitres: 0, maxC: v.sim.maxC, drawBlend: blend} as any);
        if (!('skip' in e)) return {targetC: e.targetC!};
        if (v.stored / KWH_PER_LITRE >= net) return undefined;
        if (gated && !cheap(v.k)) {
            let need = 0;
            for (let j = v.k; j < v.slots.length && !cheap(j); j++) need += v.forecast(j);
            if (need < SHOWER_KWH) return undefined;
        }
        return {targetC, rescue: true};
    };
    for (const [name, net, blend, target, gated] of [
        ['net 40, to 50, busy-ish', 40, 0.5, 50, false], ['net 40, to 45, busy-ish', 40, 0.5, 45, false],
        ['net 40, to 50, usual', 40, 0, 50, false], ['net 40, to 45, usual', 40, 0, 45, false],
        ['net 20, to 45, usual', 20, 0, 45, false], ['net 40, to 45, usual, gated', 40, 0, 45, true],
        ['net 10, to 45, usual', 10, 0, 45, false]] as [string, number, number, number, boolean][])
        show(name, run(capped(3, netted(net, blend, target, gated)), scale));
    for (const [name, reserve, blend, gated, small] of [
        ['today (40 L, 0.5)', 40, 0.5, false, false], ['gated', 40, 0.5, true, false], ['small', 40, 0.5, false, true],
        ['gated + small', 40, 0.5, true, true], ['gated, usual day', 40, 0, true, false], ['gated + small, usual day', 40, 0, true, true],
        ['no rescue, usual day', 0, 0, false, false]] as [string, number, number, boolean, boolean][])
        show(name, run(capped(3, ruled(reserve, blend, gated, small)), scale));
}

// --modes: the three hot water comforts and the Flow, on the same scaled draws. Balanced and
// Prioritize savings read tonight from the same weekday's earlier evenings, built here from the
// draws (only days before the slot's count, as live). Each Balanced wait under the minimum is listed
// with the water drawn before its next heating, and whether the tank ran dry meanwhile.
if (process.argv.includes('--modes')) {
    slots.forEach((s, i) => { s.draw = base[i] * scale; });
    const byDay = new Map<string, {hours: number[]; n: number; free: number}>();
    for (const s of slots) {
        const d = byDay.get(s.date) ?? byDay.set(s.date, {hours: new Array(24).fill(0), n: 0, free: 0}).get(s.date)!;
        d.hours[s.hour] += s.draw; d.n++; if (s.dayType === 'free') d.free++;
    }
    // Days before the draws start come from the whole log's 15-minute litres (falls over 3 L, scaled
    // like the draws), so the weekday has earlier evenings from the log's first day.
    const logDays = new Map<string, {hours: number[]; n: number; free: number}>();
    for (let i = 1; i < lines.length; i++) {
        const a = lines[i - 1], b = lines[i], ta = Date.parse(a.at), tb = Date.parse(b.at);
        if (tb !== ta + SLOT_MS || !Number.isFinite(a.litres) || !Number.isFinite(b.litres)) continue;
        const c = clock(tb), d = logDays.get(c.date) ?? logDays.set(c.date, {hours: new Array(24).fill(0), n: 0, free: 0}).get(c.date)!;
        if (a.litres! - b.litres! > 3) d.hours[c.hour] += (a.litres! - b.litres!) * KWH_PER_LITRE;
        d.n++; if (b.ctx?.dt === 'free') d.free++;
    }
    for (const [date, d] of logDays) if (!byDay.has(date) || byDay.get(date)!.n < 90) byDay.set(date, d);
    const eveModel: HotwaterModel = {...model, eveDays: [...byDay].filter(([, d]) => d.n >= 90)
        .map(([date, d]) => ({date, dayType: d.free > d.n / 2 ? 'free' as const : 'working' as const, w: 1, hours: d.hours}))
        .sort((a, b) => a.date.localeCompare(b.date))};
    console.log(`Evenings for the weekday forecast: ${eveModel.eveDays!.length}, ${eveModel.eveDays![0]?.date} to ${eveModel.eveDays!.at(-1)?.date}`);
    type Mark = {k: number; stored: number; heat: boolean; rescue: boolean; used: boolean; targetC?: number};
    const moded = (comfort: HotwaterComfort, over: Record<string, unknown> = {}): Policy => {
        let prev: {k: number; stored: number} | undefined;
        return (v) => {
            const s = v.slots[v.k];
            const inputs: any = {...comfortInputs(comfort, v.sim.reserveLitres), ...over};
            const litres = v.stored / KWH_PER_LITRE;
            // As live: water used since the last slot while under the minimum.
            const used = prev?.k === v.k - 1 && (prev.stored - v.stored) / KWH_PER_LITRE > USED_LITRES && litres < v.sim.reserveLitres;
            prev = {k: v.k, stored: v.stored};
            const e = autopilotCharge({slot: s.at / SLOT_MS, prices, model: eveModel, tank: v.sim.tank, clock, dayType: s.dayType,
                now: {litres, powerW: 0}, maxC: v.sim.maxC, ...inputs, ...used ? {usedWhileLow: true} : {}} as any);
            lastUsed = used;
            return 'skip' in e ? undefined : {targetC: e.targetC!, rescue: e.reason === 'reserve'};
        };
    };
    let lastUsed = false;
    // What really ran, after the live cap of MAX_STARTS_PER_DAY planned starts (rescues exempt).
    const recorded = (trace: Mark[], p: Policy): Policy => (v) => {
        const d = p(v);
        trace.push({k: v.k, stored: v.stored, heat: !!d, rescue: !!d?.rescue, used: lastUsed, targetC: d?.targetC});
        return d;
    };
    const traces: Record<string, Mark[]> = {};
    const variants: [string, HotwaterComfort, Record<string, unknown>?][] = [
        ['Prioritize comfort', 'comfortable'], ['Balanced', 'save_some'], ['Prioritize savings', 'save_most']];
    const res: [string, Map<string, DayResult>][] = variants.map(([name, c, over]) =>
        [name, run(recorded(traces[name] = [], capped(MAX_STARTS_PER_DAY, moded(c, over))), scale)]);
    modeResults = Object.fromEntries(variants.map(([, c], i) => [c, res[i][1]]));
    res.push(['Your Flow', run(recorded(traces['Your Flow'] = [], flowPolicy(flowStop)), scale)]);
    console.log(['mode'.padEnd(20), 'kr', 'kWh', 'starts', 'rescues', 'dry days', 'short L'].join('\t'));
    for (const [name, r] of res) {
        const ds = dates.map((d) => r.get(d)).filter((x): x is DayResult => !!x);
        const sum = (key: keyof DayResult) => ds.reduce((a, x) => a + (x[key] as number), 0);
        console.log([name.padEnd(20), sum('cost').toFixed(1), sum('el').toFixed(1), sum('starts'), sum('rescues'),
            ds.filter((x) => x.unmet > 0.05).length, Math.round(sum('unmet') / KWH_PER_LITRE)].join('\t'));
    }
    console.log('day          ' + res.map(([n]) => n.slice(0, 15).padEnd(10)).join('| '));
    for (const d of dates) {
        const c = res.map(([, r]) => r.get(d));
        console.log(d, c.map((x) => x ? `${x.cost.toFixed(1).padStart(5)} ${String(Math.round(x.unmet / KWH_PER_LITRE)).padStart(3)}` : '   -').join(' | '));
    }
    // Balanced's waits: under the minimum with no heating, a stretch to its next heating.
    const t = traces['Balanced'], reserve = sim.reserveLitres * KWH_PER_LITRE;
    let waits = 0, dry = 0, used = 0;
    for (let i = 0; i < t.length; i++) {
        const m = t[i];
        if (m.heat || m.stored >= reserve || (i > 0 && t[i - 1].k === m.k - 1 && !t[i - 1].heat && t[i - 1].stored < reserve)) continue;
        let j = i; while (j + 1 < t.length && t[j + 1].k === t[j].k + 1 && !t[j + 1].heat) j++;
        const end = t[j + 1]?.k ?? t[j].k + 1;
        const drawn = slots.slice(m.k, end).reduce((a, s) => a + s.draw, 0);
        const ranDry = drawn > m.stored, next = t[j + 1];
        waits++; if (ranDry) dry++; if (next?.used) used++;
        const c = clock(slots[m.k].at), e = clock(slots[Math.min(end, slots.length - 1)].at);
        console.log(`${c.date} ${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}  ${Math.round(m.stored / KWH_PER_LITRE)} L, waits to ${String(e.hour).padStart(2, '0')}:${String(e.minute).padStart(2, '0')}, drawn ${Math.round(drawn / KWH_PER_LITRE)} L${next?.used ? ', water used: heats' : next?.rescue ? ', rescue' : ''}${ranDry ? '  RAN DRY' : ''}`);
    }
    console.log(`Balanced waits under the minimum: ${waits}; ended by water used ${used}; ran dry ${dry}`);
    // Every start of Prioritize comfort and the new Balanced, side by side per day.
    const starts = (name: string) => traces[name].filter((m) => m.heat).map((m) => {
        const c = clock(slots[m.k].at);
        return {date: c.date, line: `${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')} ${slots[m.k].price.toFixed(2)} kr ${Math.round(m.stored / KWH_PER_LITRE)} L→${m.targetC}°${m.rescue ? ' R' : ''}${m.used ? ' U' : ''}`};
    });
    const a = starts('Prioritize savings'), o = starts('Your Flow');
    // Each day's cheapest four hours' mean price: about what one day's heating could cost at best.
    for (const d of dates) {
        const ps = slots.filter((s) => s.date === d).map((s) => s.price).sort((x, y) => x - y);
        const best = ps.slice(0, 16).reduce((x, y) => x + y, 0) / 16, mean = ps.reduce((x, y) => x + y, 0) / ps.length;
        const r = (n: string) => res.find(([m]) => m === n)![1].get(d);
        const per = (x?: DayResult) => x && x.el > 0 ? (x.cost / x.el).toFixed(2) : '-';
        console.log(`${d}  cheapest 4 h ${best.toFixed(2)}, mean ${mean.toFixed(2)} | savings ${per(r('Prioritize savings'))} kr/kWh, flow ${per(r('Your Flow'))}\n  savings: ${a.filter((x) => x.date === d).map((x) => x.line).join(', ')}\n  flow:    ${o.filter((x) => x.date === d).map((x) => x.line).join(', ')}`);
    }
}

writeJson();
