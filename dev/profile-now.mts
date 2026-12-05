// Maintainer tool (not shipped). The daily profile the hourly fit would keep on a history file,
// and whether its gate passes: daily-profile.ts on the Homey's data. Reads only.
//   npx tsx dev/profile-now.mts <smart-….bin> [--tz Europe/Stockholm] [--until "2026-12-04 00:00"]
import fs from 'node:fs';
import {History, applyJournal} from '../lib/autopilot/history';
import {fitHistory} from '../lib/autopilot/house';
import {profileAt, profileLine, slotHour} from '../lib/autopilot/daily-profile';

const source = process.argv[2];
const option = (name: string, fallback?: string) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const file = fs.readFileSync(source);
const full = History.deserialize(file)!;
if (fs.existsSync(`${source}.journal`)) applyJournal(full, fs.readFileSync(`${source}.journal`), History.fieldCount(file));
const until = option('until');
const cut = until ? Math.floor(new Date(until.replace(' ', 'T')).getTime() / 900_000) : Infinity;
const history = new History(full.capacity);
for (const slot of full.range()) if (slot < cut) history.put(slot, full.get(slot)!);
const started = Date.now();
const fit = fitHistory(history, {system: 'unknown', era: 'unknown'}, slotHour(option('tz', 'Europe/Stockholm')!));
console.log(`${profileLine(fit.profile)} (${Date.now() - started} ms for the whole fit)`);
if (fit.profile) {
    console.log(`  learn: ${fit.profile.learn.windows} windows, ${fit.profile.learn.rmseOff.toFixed(3)} → ${fit.profile.learn.rmseOn.toFixed(3)} K`);
    console.log(`  kW by local hour: ${Array.from({length: 24}, (_, h) => profileAt(fit.profile!, h + 0.5).toFixed(2)).join(' ')}`);
}
