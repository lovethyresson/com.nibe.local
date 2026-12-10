// Every logged rescue (Prioritize comfort) through Balanced's check (rescueWait): would it have
// waited for the planned heating, and was water drawn meanwhile? Reads only.
//   npx tsx dev/balanced-rescues.mts <autopilot-….shadow.jsonl>
// "the plan heats now": the plan made without the minimum starts now, so use is expected before a
// cheaper time. Near the log's end few later prices are logged, which makes that more likely.
import fs from 'node:fs';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const sh: any = await import(root + '/lib/autopilot/hotwater-shadow.ts');
const ln: any = await import(root + '/lib/autopilot/hotwater-learner.ts');
const log = process.argv[2];
const SLOT_MS = 900_000;
const lines = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const model = JSON.parse(fs.readFileSync(log.replace(/\.shadow\.jsonl$/, '.model.json'), 'utf8')).model;
const clock = ln.localClock('Europe/Stockholm');
const prices = new Map<number, any>(), types = new Map<number, string>();
for (const l of lines) { if (Number.isFinite(l.ctx?.price)) prices.set(l.slot, {price: l.ctx.price}); if (l.ctx?.dt) types.set(l.slot, l.ctx.dt); }
const idx = new Map(lines.map((l, i) => [l.slot, i]));
// The evenings Balanced's weekday forecast reads, from the log's 15-minute litres (falls over 3 L
// are draws), so they reach back past the model's 14 days of hourly Insights. Days read in full only.
const byDate = new Map<string, {hours: number[]; slots: number; types: string[]}>();
for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i];
    if (b.slot !== a.slot + 1 || !Number.isFinite(a.litres) || !Number.isFinite(b.litres)) continue;
    const c = clock(b.slot * SLOT_MS);
    const d = byDate.get(c.date) ?? {hours: new Array(24).fill(0), slots: 0, types: []};
    if (a.litres - b.litres > 3) d.hours[c.hour] += (a.litres - b.litres) * ln.KWH_PER_LITRE;
    d.slots++; if (b.ctx?.dt) d.types.push(b.ctx.dt);
    byDate.set(c.date, d);
}
const majority = (xs: string[]) => xs.sort((x, y) => xs.filter((v) => v === y).length - xs.filter((v) => v === x).length)[0];
model.eveDays = [...byDate].filter(([, d]) => d.slots >= 90).map(([date, d]) => ({date, dayType: majority(d.types) ?? 'working', w: 1, hours: d.hours}));
let waits = 0, rightWaits = 0, heats = 0, saved = 0, paid = 0;
// The real run after a rescue: its electricity (the pump's power while charging, from the rescue's
// slot on) and what it cost, and the same electricity at the slots from Balanced's planned heating.
const run = (slot: number) => {
    let kwh = 0, cost = 0, n = 0;
    for (let s = slot; s < slot + 16; s++) {
        const r = lines[idx.get(s) ?? -1]; const w = r?.ctx?.powerW ?? 0;
        if (w <= 0) { if (n > 0) break; if (s > slot + 1) break; continue; }
        const e = w * 0.25 / 1000; kwh += e; cost += e * r.ctx.price; n++;
    }
    return {kwh, cost, n};
};
const costFrom = (slot: number, n: number, kwh: number) => {
    let p = 0, m = 0;
    for (let s = slot; s < slot + n; s++) { const x = prices.get(s)?.price; if (Number.isFinite(x)) { p += x; m++; } }
    return m ? kwh * p / m : undefined;
};
for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    if (l.action !== 'rescue' || !l.ctx?.tank) continue;
    // Only where a low tank begins: Prioritize comfort heats at once, so later slots of it are its run.
    const before = lines[li - 1];
    if (before && before.slot === l.slot - 1 && (before.action === 'rescue' || before.charging)) continue;
    const c = l.ctx;
    const known = new Map([...prices].filter(([s]) => s >= l.slot && s < l.slot + l.horizon));
    const input: any = {slot: l.slot, prices: known, model, clock, tank: c.tank,
        now: {litres: l.litres, top: l.top, powerW: c.powerW, more: c.more, stopC: c.stopC, largeStopC: c.largeStopC},
        dayType: c.dt, dayTypeOf: (ms: number) => types.get(Math.floor(ms / SLOT_MS)) ?? c.dt, ...sh.comfortInputs('save_some', c.reserve ?? 40)};
    const o = sh.rescueOutlook(input); const w = sh.rescueWait(input);
    const info = o ? `${o.weekday ? ' (weekday)' : ''} need ${Math.round(o.need / ln.KWH_PER_LITRE)} L, tank ${Math.round(o.stored / ln.KWH_PER_LITRE)} L, planned ${o.until ? new Date(o.until).toISOString().slice(5,16) : 'none'}` : (() => {
        const out = sh.planFrom({...input, reserveLitres: 0}, true);
        if ('skip' in out) return ` (no plan: ${out.skip})`;
        return out.plan.charges[0]?.start === 0 ? ` (the plan heats now; ${known.size / 4} h of prices known)` : ' (no planned heating)';
    })();
    const t = clock(l.slot * SLOT_MS);
    const when = `${t.date} ${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;
    const r = run(l.slot);
    const real = r.n ? ` | the run: ${r.kwh.toFixed(1)} kWh, ${r.cost.toFixed(2)} kr` : ' | no run followed (a Night + top-ups day or a short stretch)';
    paid += r.cost;
    if (!w) {
        heats++;
        const e = sh.autopilotCharge(input);
        const to = 'skip' in e ? ` (no start: ${e.skip})` : ` to ${e.targetC} °C, ${e.minutes} min`;
        console.log(when, `${Math.round(l.litres)} L  Balanced heats now${to}${info}${real}`);
        continue;
    }
    waits++;
    // What was really drawn between now and the planned heating (the logged litres falling).
    const until = w.until ?? (l.slot + l.horizon) * SLOT_MS;
    let drawn = 0, prev = l.litres;
    for (let s = l.slot + 1; s * SLOT_MS < until; s++) {
        const r = lines[idx.get(s) ?? -1]; if (!r) continue;
        if (prev - r.litres > 3) drawn += prev - r.litres;
        prev = r.litres;
    }
    const u = clock(until);
    const ok = drawn < 40;
    if (ok) rightWaits++;
    const later = r.n ? costFrom(Math.floor(until / SLOT_MS), r.n, r.kwh) : undefined;
    if (ok && later !== undefined) saved += r.cost - later;
    console.log(when, `${Math.round(l.litres)} L  Balanced waits until ${String(u.hour).padStart(2, '0')}:${String(u.minute).padStart(2, '0')}  drawn meanwhile ${Math.round(drawn)} L  ${ok ? 'right' : 'WRONG: water was needed'}${real}${later !== undefined ? `, at the planned time ${later.toFixed(2)} kr` : ''}`);
}
console.log(`low-tank starts ${waits + heats}: Balanced heats now ${heats}, waits ${waits}, of which right ${rightWaits}`);
console.log(`real rescue runs cost ${paid.toFixed(2)} kr; the right waits would have saved ${saved.toFixed(2)} kr`);
