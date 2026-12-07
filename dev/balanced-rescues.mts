// Every logged rescue (Prioritize comfort) through Balanced's check (rescueWait): would it have
// waited for the planned heating, and was water drawn meanwhile? Reads only.
//   npx tsx dev/balanced-rescues.mts <autopilot-….shadow.jsonl>
// A rescue near the log's end has no later prices logged yet and shows "(no outlook)".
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
let waits = 0, rightWaits = 0, heats = 0;
for (const l of lines) {
    if (l.action !== 'rescue' || !l.ctx?.tank) continue;
    const c = l.ctx;
    const known = new Map([...prices].filter(([s]) => s >= l.slot && s < l.slot + l.horizon));
    const input: any = {slot: l.slot, prices: known, model, clock, tank: c.tank,
        now: {litres: l.litres, top: l.top, powerW: c.powerW, more: c.more, stopC: c.stopC, largeStopC: c.largeStopC},
        dayType: c.dt, dayTypeOf: (ms: number) => types.get(Math.floor(ms / SLOT_MS)) ?? c.dt, ...sh.comfortInputs('save_some', c.reserve ?? 40)};
    const o = sh.rescueOutlook(input); const w = sh.rescueWait(input);
    const info = o ? ` need ${Math.round(o.need / ln.KWH_PER_LITRE)} L, tank ${Math.round(o.stored / ln.KWH_PER_LITRE)} L, planned ${o.until ? new Date(o.until).toISOString().slice(5,16) : 'none'}` : ' (no outlook)';
    const t = clock(l.slot * SLOT_MS);
    const when = `${t.date} ${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;
    if (!w) { heats++; console.log(when, `${Math.round(l.litres)} L  Balanced heats now${info}`); continue; }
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
    console.log(when, `${Math.round(l.litres)} L  Balanced waits until ${String(u.hour).padStart(2, '0')}:${String(u.minute).padStart(2, '0')}  drawn meanwhile ${Math.round(drawn)} L  ${ok ? 'right' : 'WRONG: water was needed'}`);
}
console.log(`rescues ${waits + heats}: Balanced heats now ${heats}, waits ${waits}, of which right ${rightWaits}`);
