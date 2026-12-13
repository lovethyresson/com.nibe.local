// The daily ledger powers both reports. Legacy forecast helpers below remain for
// offline comparisons. User-facing results are produced only by report.ts.
import {numberFormat} from '../intl';
import {ShiftEffect, beforeAutopilotCost} from './shift-cost';

const HOUR = 3_600_000;

/** One complete local day of one function. */
export interface SavingsDay {
    missingHours?: number;
    comfort?: {slots: number; outside: number};
    /** Local date, 'YYYY-MM-DD'. */
    date: string;
    /** kWh used in the cheapest, middle and dearest third of the day's hours. */
    tiers: [number, number, number];
    /** What those kWh cost at each hour's price. */
    cost: number;
    /** The day's average price over its hours, unweighted: what a flat use would have paid. */
    mean: number;
    /** Share of the day's hours Autopilot ran live (0–1); missing where it is not known. */
    live?: number;
    /** Hot water: litres of 40 °C water drawn that day, when the tank model knows the whole day. */
    litres?: number;
    /** Hot water: the immersion heater ran that day (its hours counter, register 1069, rose): a
     *  legionella boost, the pump's own or Autopilot's. Such days are left out of the comparison on
     *  both sides, since the boost comes every interval either way (2026-11-21: two of the pump's
     *  boosts in the baseline and none yet under Autopilot made a shower look 22 % cheaper).
     *  Undefined: not known yet. */
    boost?: boolean;
    /** Hot water: each charge's place in the day's prices, 0 the cheapest hour and 1 the most
     *  expensive (the mean over its hours). */
    charges?: number[];
    /** Heating: what the day would have cost before Autopilot, from the house model (shift-cost.ts):
     *  the metered kWh less what Autopilot's shifts added, and the heat left in the house at the
     *  end. Recorded and logged beside the baseline's figure, not yet shown (2026-11-22: both are
     *  kept until the model's is judged over more owners' days). */
    old?: number;
}

/** kWh per hour (hour start, ms) from Insights' hourly points of a cumulative meter. Each point is
 *  the meter's mean over its hour, so two neighbours differ by the use from the middle of one hour
 *  to the middle of the next; that is credited to the later hour. A gap, a reset or a jump no
 *  heat pump makes in an hour is left out. */
export function hourlyUse(points: {t: string; v: number | null}[]): Map<number, number> {
    const out = new Map<number, number>();
    let prev: {at: number; v: number} | undefined;
    // The highest reading so far: a meter that steps back a little (restored from a backup older
    // than the meter, 2026-11-21: −8.7 kWh after a Homey migration) and later catches up must not
    // count the catch-up as one hour's use. Only a rise past the highest counts. A drop of more
    // than RESET_SHARE is a real reset (a new meter), and counting starts again from it.
    let high = -Infinity;
    for (const p of points) {
        const at = Date.parse(p.t);
        if (!Number.isFinite(at) || typeof p.v !== 'number' || !Number.isFinite(p.v)) { prev = undefined; continue; }
        if (p.v < high * (1 - RESET_SHARE)) high = -Infinity;
        if (prev && at - prev.at === HOUR) {
            const kwh = p.v - Math.max(prev.v, high);
            if (kwh >= 0 && kwh < 30) out.set(at, kwh);
        }
        high = Math.max(high, p.v);
        prev = {at, v: p.v};
    }
    return out;
}
/** A meter reading this far under the highest so far is a reset, not a step back. */
export const RESET_SHARE = 0.1;

/** Price per hour (hour start, ms): the mean of its 15-minute slots. */
export function hourlyPrices(slots: {slot: number; price: number}[], slotMs: number): Map<number, number> {
    const sums = new Map<number, {sum: number; n: number}>();
    for (const s of slots) {
        const at = Math.floor(s.slot * slotMs / HOUR) * HOUR;
        const e = sums.get(at) ?? {sum: 0, n: 0};
        e.sum += s.price; e.n += 1;
        sums.set(at, e);
    }
    return new Map([...sums].map(([at, e]) => [at, e.sum / e.n]));
}

/** A day from its hours. Every hour needs a price; up to two hours without a meter reading count
 *  as no use, and a day with more gaps is left out, since its missing kWh would land in no third. */
export function savingsDay(date: string, hours: number[], use: Map<number, number>, prices: Map<number, number>,
    live?: number, withCharges = false, shift?: ShiftEffect): SavingsDay | undefined {
    const priced = hours.filter((at) => prices.has(at));
    if (priced.length < hours.length || hours.length < 20) return undefined;
    const metered = priced.filter((at) => use.has(at));
    if (metered.length < hours.length - 2) return undefined;
    const ranked = [...priced].sort((a, b) => prices.get(a)! - prices.get(b)! || a - b);
    const tiers: [number, number, number] = [0, 0, 0];
    let cost = 0;
    ranked.forEach((at, i) => {
        const kwh = use.get(at) ?? 0;
        tiers[Math.min(2, Math.floor(i * 3 / ranked.length))] += kwh;
        cost += kwh * prices.get(at)!;
    });
    const mean = priced.reduce((s, at) => s + prices.get(at)!, 0) / priced.length;
    const day: SavingsDay = {date, tiers: tiers.map(round) as [number, number, number], cost: round(cost), mean: round(mean), live};
    if (hours.length > metered.length) day.missingHours = hours.length - metered.length;
    if (shift) day.old = beforeAutopilotCost(shift, use, prices, hours, mean);
    if (withCharges) {
        const rank = new Map(ranked.map((at, i) => [at, ranked.length > 1 ? i / (ranked.length - 1) : 0]));
        day.charges = chargeRanks(hours, use, rank);
    }
    return day;
}

/** Today so far: the hours that have a reading, each placed in its third by today's whole price
 *  list, and the average over those hours only, so a morning of cheap hours is not compared with
 *  an evening it has not had. Undefined before the first reading or without today's prices. */
export function partialDay(date: string, hours: number[], use: Map<number, number>, prices: Map<number, number>,
    live?: number, withCharges = false, shift?: ShiftEffect): SavingsDay | undefined {
    const priced = hours.filter((at) => prices.has(at));
    if (priced.length < hours.length) return undefined;
    const sofar = priced.filter((at) => use.has(at));
    if (!sofar.length) return undefined;
    const ranked = [...priced].sort((a, b) => prices.get(a)! - prices.get(b)! || a - b);
    const tiers: [number, number, number] = [0, 0, 0];
    let cost = 0;
    ranked.forEach((at, i) => {
        const kwh = use.get(at) ?? 0;
        tiers[Math.min(2, Math.floor(i * 3 / ranked.length))] += kwh;
        cost += kwh * prices.get(at)!;
    });
    const mean = sofar.reduce((s, at) => s + prices.get(at)!, 0) / sofar.length;
    const day: SavingsDay = {date, tiers: tiers.map(round) as [number, number, number], cost: round(cost), mean: round(mean), live};
    if (shift) day.old = beforeAutopilotCost(shift, use, prices, hours, mean);
    if (withCharges) {
        const rank = new Map(ranked.map((at, i) => [at, ranked.length > 1 ? i / (ranked.length - 1) : 0]));
        day.charges = chargeRanks(sofar, use, rank);
    }
    return day;
}

/** kWh in an hour from which the tank counts as being charged: a compressor charge draws 1–2 kW,
 *  a tank standing still next to nothing. */
export const CHARGE_KWH = 0.4;

/** The charges in a day: runs of consecutive charging hours, each placed at the mean price rank
 *  of its hours. */
export function chargeRanks(hours: number[], use: Map<number, number>, rank: Map<number, number>): number[] {
    const out: number[] = [];
    let run: number[] = [];
    for (const at of [...hours, NaN]) {
        if ((use.get(at) ?? 0) >= CHARGE_KWH) { run.push(rank.get(at)!); continue; }
        if (run.length) out.push(round(run.reduce((a, b) => a + b, 0) / run.length));
        run = [];
    }
    return out;
}

/** Days kept: a year and a month, so "this year" adds up from the ledger. About 100 bytes a day. */
export const LEDGER_DAYS = 400;

/** The stored days with fresh ones merged in, one per date, oldest first. */
export function mergeDays(stored: SavingsDay[], fresh: SavingsDay[]): SavingsDay[] {
    const byDate = new Map(stored.map((d) => [d.date, d]));
    for (const d of fresh) byDate.set(d.date, d);
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-LEDGER_DAYS);
}

/** A day counts as Autopilot's when it ran live most of the day. */
export const isAutopilotDay = (d: SavingsDay) => d.live !== undefined && d.live >= 0.8;

/** A set of days in one figure: kWh, its most expensive third's share, and the price paid against
 *  the days' average (each day's average weighted by its kWh). */
export interface Totals {
    days: number;
    kwh: number;
    /** Share of kWh in the cheapest, middle and most expensive third. */
    shares: [number, number, number];
    dearShare: number;
    paid: number;
    mean: number;
}

export function totals(days: SavingsDay[]): Totals | undefined {
    const used = days.filter((d) => d.tiers[0] + d.tiers[1] + d.tiers[2] > 0);
    if (!used.length) return undefined;
    const kwh = used.reduce((s, d) => s + d.tiers[0] + d.tiers[1] + d.tiers[2], 0);
    const dear = used.reduce((s, d) => s + d.tiers[2], 0);
    const cost = used.reduce((s, d) => s + d.cost, 0);
    const flat = used.reduce((s, d) => s + (d.tiers[0] + d.tiers[1] + d.tiers[2]) * d.mean, 0);
    const third = (i: number) => used.reduce((s, d) => s + d.tiers[i], 0) / kwh;
    return {days: used.length, kwh, shares: [third(0), third(1), third(2)], dearShare: dear / kwh, paid: cost / kwh, mean: flat / kwh};
}

/** How the function used electricity before Autopilot first ran live. Frozen once found. */
export interface Baseline {
    /** Days it is made of; 0 when there were none, and the day's average stands in (ratio 1). */
    days: number;
    /** Share of kWh in the most expensive third of the hours. */
    dearShare?: number;
    /** Price paid against the day's average: above 1 when use leaned to the expensive hours. */
    ratio: number;
    /** Share of kWh in the cheapest, middle and most expensive third, and kWh a day. */
    shares?: [number, number, number];
    kwhPerDay?: number;
    /** Hot water: kWh of electricity per litre of 40 °C water drawn, before Autopilot. What the old
     *  way would have used for the same water, so heating hotter or the immersion heater show up as
     *  a cost (2026-11-21: the ratio alone, applied to Autopilot's own kWh, hid them). */
    kwhPerLitre?: number;
    /** `kwhPerLitre` was made without the immersion heater's boost days (since 2026-11-21). */
    perLitreNoBoost?: true;
    /** A separate, matched set for reporting water. Older ratios included boosts. */
    matchedWater?: Omit<Baseline, 'matchedWater'>;
}

/** Days before Autopilot first ran live that the baseline uses, at most. */
export const BASELINE_DAYS = 28;
/** Days a baseline needs, else none is made from them. */
export const BASELINE_MIN_DAYS = 3;

/** The baseline from the days before `firstLiveDate` (local date), or undefined with too few. */
export function baselineOf(days: SavingsDay[], firstLiveDate: string): Baseline | undefined {
    const before = days.filter((d) => d.date < firstLiveDate && !d.boost && !d.missingHours && d.mean > 0).slice(-BASELINE_DAYS);
    const t = totals(before);
    if (!t || t.days < BASELINE_MIN_DAYS || !(t.mean > 0 && t.paid > 0)) return undefined;
    const perLitre = kwhPerLitreOf(before);
    return {days: t.days, dearShare: round(t.dearShare), ratio: round(t.paid / t.mean), shares: t.shares.map(round) as [number, number, number],
        kwhPerDay: round(t.kwh / t.days), ...perLitre !== undefined ? {kwhPerLitre: perLitre, perLitreNoBoost: true as const} : {}};
}

// Require known boost status and litres on BOTH sides of the comparison.
export function waterReference(days: SavingsDay[], firstLiveDate: string): Baseline | undefined {
    return baselineOf(days.filter(d => d.boost === false && Number.isFinite(d.litres) && d.litres! > 0), firstLiveDate);
}

/** kWh per litre over the days that know their litres; undefined with under BASELINE_MIN_DAYS. */
export function kwhPerLitreOf(days: SavingsDay[]): number | undefined {
    const known = days.filter((d) => (d.litres ?? 0) > 0 && d.tiers[0] + d.tiers[1] + d.tiers[2] > 0 && !d.boost && !d.missingHours);
    if (known.length < BASELINE_MIN_DAYS) return undefined;
    const kwh = known.reduce((s, d) => s + d.tiers[0] + d.tiers[1] + d.tiers[2], 0);
    return Math.round(kwh / known.reduce((s, d) => s + d.litres!, 0) * 1e5) / 1e5;
}

/** What a day saved against the baseline, in money: before Autopilot minus what the day cost.
 *  Negative when it cost more. Before Autopilot is the day's kWh at its own prices at the baseline's
 *  ratio to the day's average; heating's model figure (`old`) is logged beside it, not used.
 *  The before-Autopilot kWh: hot water with its litres known, those litres at the baseline's kWh per
 *  litre; otherwise the day's own kWh (heating: the house sets the heat, Autopilot only moves it).
 *  Hot water without a kWh per litre (no tank readings before Autopilot, or the ratio-1 fallback
 *  baseline) is priced from its own kWh too, which does not see a hotter tank: a known gap. */
export function daySaving(d: SavingsDay, base: Baseline): number {
    const kwh = (d.litres ?? 0) > 0 && base.kwhPerLitre ? d.litres! * base.kwhPerLitre : d.tiers[0] + d.tiers[1] + d.tiers[2];
    return kwh * d.mean * base.ratio - d.cost;
}

/** A day's weight for the year's projection: how much a day of that month can save, relative to
 *  the others. Hot water's use barely follows the season; heating's follows the heating need where
 *  the heat pump is (`season`: heating degree-days per day for each month, season.ts), and without
 *  it the weight is NaN and no projection is made. Both are times the month's price spread in the
 *  owner's zone over the last year (`spread`, gateway-price-history.ts), when known: moving a kWh
 *  saves more in a month of big price swings. */
export function seasonWeight(date: string, role: 'heating' | 'hotwater', season?: number[], spread?: number[]): number {
    const m = Number(date.slice(5, 7)) - 1;
    const need = role === 'heating' ? season?.[m] ?? NaN : 1;
    return spread ? need * spread[m] : need;
}

/** This calendar year: saved so far, the rest of the year at the pace so far (weighted by
 *  `seasonWeight`), and the two as the year's estimate. Undefined before a day this year counts, or
 *  when the days counted so far carry no weight (heating's summer). */
export interface YearOutlook {
    saved: number;
    rest: number;
    total: number;
}

/** Whole days this year a projection needs: fewer, and one odd day would set the year. */
export const PROJECT_MIN_DAYS = 7;

export function yearOutlook(days: SavingsDay[], firstLiveDate: string, base: Baseline, today: string,
    role: 'heating' | 'hotwater', season?: number[], spread?: number[]): YearOutlook | undefined {
    const year = today.slice(0, 4);
    const counted = savingDays(days, firstLiveDate).filter((d) => d.date.slice(0, 4) === year && d.date <= today);
    // The pace from whole days only: today so far has its season weight but only part of its saving.
    const whole = counted.filter((d) => d.date < today);
    if (whole.length < PROJECT_MIN_DAYS) return undefined;
    const saved = counted.reduce((s, d) => s + daySaving(d, base), 0);
    const weight = whole.reduce((s, d) => s + seasonWeight(d.date, role, season, spread), 0);
    if (!(weight > 0)) return undefined;
    let ahead = 0;
    for (let date = shiftDate(today, 1); date.slice(0, 4) === year; date = shiftDate(date, 1)) ahead += seasonWeight(date, role, season, spread);
    const rest = whole.reduce((s, d) => s + daySaving(d, base), 0) / weight * ahead;
    return {saved, rest, total: saved + rest};
}

/** The days that count as Autopilot's savings: whole days after the one it first ran live, that it ran. */
export const savingDays = (days: SavingsDay[], firstLiveDate: string) =>
    days.filter((d) => d.date > firstLiveDate && isAutopilotDay(d) && !d.boost);

/** Local date → whether the immersion heater ran, from its hours counter's points (Insights, any
 *  resolution): a day whose last reading is above the day before's by more than a few minutes.
 *  Only days with a reading and one the day before are known. */
export function boostDays(points: {t: string; v: number | null}[], localDateOf: (ms: number) => string): Map<string, boolean> {
    const last = new Map<string, number>();
    for (const p of points) {
        const at = Date.parse(p.t);
        if (typeof p.v !== 'number' || !Number.isFinite(p.v) || !Number.isFinite(at)) continue;
        last.set(localDateOf(at), p.v);
    }
    const dates = [...last.keys()].sort();
    const out = new Map<string, boolean>();
    for (let k = 1; k < dates.length; k++) out.set(dates[k], last.get(dates[k])! - last.get(dates[k - 1])! > 0.05);
    return out;
}

/** Savings over the last 7 days, this calendar month and this calendar year, as of `today` (local date). */
export function periodSavings(days: SavingsDay[], firstLiveDate: string, base: Baseline, today: string):
    {week: number; month: number; year: number; days: number} {
    const counted = savingDays(days, firstLiveDate);
    const weekFrom = shiftDate(today, -7);
    const sum = (keep: (d: SavingsDay) => boolean) => counted.filter(keep).reduce((s, d) => s + daySaving(d, base), 0);
    return {
        week: sum((d) => d.date >= weekFrom),
        month: sum((d) => d.date.slice(0, 7) === today.slice(0, 7)),
        year: sum((d) => d.date.slice(0, 4) === today.slice(0, 4)),
        days: counted.length,
    };
}

export type Translate = (key: string, tokens?: Record<string, string | number>) => string;

/** One row of the before-and-with comparison: the share of kWh in each third, and kWh a day. */
export interface SplitRow {
    label: string;
    shares: [number, number, number];
    perDay: string;
}

export interface SavingsData {
    title: string;
    status?: string;
    /** The status's one figure: money saved this month, or the price paid against the average. */
    value?: string;
    /** Saved (good) or cost more (bad). Before Autopilot the figure is the baseline: neutral. */
    tone?: 'good' | 'bad' | 'neutral';
    reason?: string;
    detail?: string;
    /** Small figures side by side under the hero number, e.g. the last 7 days and this year. */
    stats?: {label: string; value: string}[];
    /** Heating: before and with Autopilot, as the share of kWh in each third of the day's hours. */
    split?: SplitRow[];
    /** Under `value`, quieter: the month the figure is for. */
    valueNote?: string;
    /** `value` as a number when it is this month's savings (the Overview widget adds them up). */
    monthValue?: number;
    /** The year's estimate and what is saved of it so far, as numbers (the Overview adds them up). */
    yearValue?: number;
    yearSaved?: number;
    /** The calendar year: saved so far (solid) and the rest at the pace so far (hatched). */
    year?: {share: number; savedLabel: string; saved: string; restLabel: string; rest: string; good: boolean};
    /** Hot water: what one shower cost, before and with Autopilot. */
    shower?: {title: string; before?: {label: string; value: string}; now?: {label: string; value: string; note?: string}};
    legend?: Record<string, string>;
    footnote?: string;
    empty?: string;
    /** The first read is running: the widget holds the chart's place. */
    loading?: boolean;
}

/** Days the comparison looks back over. */
export const RECENT_DAYS = 14;
/** Less heat than this in a day or a week says nothing about when it was used. */
const MIN_KWH = 0.05;
/** Litres of 40 °C water in one shower: a long one, so the figure is not a rounding error. */
export const SHOWER_LITRES = 80;

/** What the widget is given besides the days. */
export interface SavingsContext {
    role: 'heating' | 'hotwater';
    /** Local date Autopilot first ran live; undefined while it never has. */
    firstLiveDate?: string;
    /** Today so far, counted with the complete days when Autopilot ran it. */
    sofar?: SavingsDay;
    /** Autopilot runs Live now: on its first day, today counts even before its hours are all known. */
    liveNow?: boolean;
    /** The frozen baseline, once found. */
    baseline?: Baseline;
    /** Today, local date. */
    today: string;
    /** A short weekday for a date. */
    label: (date: string) => string;
    /** The month's name for a date, as it reads in a sentence ("November", "november"). */
    month: (date: string) => string;
    /** A price per kWh. */
    price: (v: number) => string;
    /** A sum of money. */
    money: (v: number) => string;
    /** A date as day and month, "14 Nov". */
    dayMonth: (date: string) => string;
    /** Heating: the season where the heat pump is (season.ts); without it no year is projected. */
    season?: number[];
    /** Each month's price spread in the owner's zone (gateway-price-history.ts); without it the
     *  projection follows the season alone. */
    spread?: number[];
}

/** The widget's text and pictures. */
export function savingsData(title: string, stored: SavingsDay[], t: Translate, c: SavingsContext): SavingsData {
    const days = c.sofar ? [...stored.filter((d) => d.date !== c.sofar!.date), c.sofar] : stored;
    const recent = days.slice(-RECENT_DAYS);
    if (!recent.length) return {title, empty: t('empty')};
    const pct = (v: number) => Math.round(v * 100);
    const perDay = (kwh: number) => t('per_day', {kwh: kwh < 10 ? kwh.toFixed(1) : Math.round(kwh)});
    const base: Baseline = c.baseline ?? {days: 0, ratio: 1};
    const counted = c.firstLiveDate ? savingDays(recent, c.firstLiveDate) : [];
    // The first day: today so far counts while Autopilot runs Live, though its early hours predate the record.
    if (!counted.length && c.sofar && c.liveNow && c.firstLiveDate && c.firstLiveDate <= c.today) counted.push(c.sofar);
    const onlyToday = counted.length === 1 && counted[0] === c.sofar;
    const ap = totals(counted);
    const before = c.firstLiveDate ? undefined : totals(stored.slice(-RECENT_DAYS));
    // The pictures carry the comparison; the text is the headline, one number, and what a picture cannot say.
    const pictures: Partial<SavingsData> = {legend: {cheap: t('cheap'), middle: t('middle'), dear: t('dear')}};
    if (c.role === 'heating') {
        const rows: SplitRow[] = [];
        if (!before && base.shares) rows.push({label: t('row_before_days', {days: base.days}), shares: base.shares, perDay: perDay(base.kwhPerDay ?? 0)});
        if (before) rows.push({label: t('row_so_far_days', {days: before.days}), shares: before.shares, perDay: perDay(before.kwh / before.days)});
        if (ap) rows.push({label: onlyToday ? t('row_today') : t('row_with_days', {days: ap.days}), shares: ap.shares,
            perDay: onlyToday ? t('kwh_so_far', {kwh: ap.kwh.toFixed(1)}) : perDay(ap.kwh / ap.days)});
        if (rows.length) pictures.split = rows;
    } else {
        // The share of heat in the cheapest hours is not shown for hot water (2026-11-21): heating
        // the tank hotter, or with the immersion heater, in cheap hours raises it while costing more.
        // The shower below prices the same water before Autopilot at the same prices instead.
        const whole = counted.filter((d) => d !== c.sofar);
        const shower = (list: SavingsDay[], extra: (d: SavingsDay) => number) => {
            const known = list.filter((d) => (d.litres ?? 0) > 0);
            const litres = known.reduce((s, d) => s + d.litres!, 0);
            return litres > 0 ? known.reduce((s, d) => s + d.cost + extra(d), 0) / litres * SHOWER_LITRES : undefined;
        };
        const now = shower(whole.length ? whole : stored.slice(-RECENT_DAYS), () => 0);
        // Before: the same water at the baseline's pattern, at today's prices.
        const was = whole.length && base.days ? shower(whole, (d) => daySaving(d, base)) : undefined;
        if (now !== undefined) pictures.shower = {title: t('shower', {litres: SHOWER_LITRES}),
            before: was === undefined ? undefined : {label: t('row_before'), value: c.price(was)},
            now: {label: whole.length ? t('row_with') : t('stat_week'), value: c.price(now),
                note: was === undefined ? undefined : signed(Math.round((now / was - 1) * 100)) + ' %'}};
    }
    // Before Autopilot: the starting point, as the share of use Autopilot will move.
    if (!c.firstLiveDate) return {title, ...pictures, status: t('status_start'), tone: 'neutral',
        value: before ? `${pct(before.dearShare)} %` : undefined, valueNote: before ? t('in_expensive') : undefined};
    // Only today so far: kronor come out once the expensive hours have passed with less use, so a
    // morning reads about zero however well the day goes. The share in the cheapest hours does not.
    if (onlyToday && ap && c.role === 'heating') return {title, ...pictures, status: t(`status_${c.role}`),
        value: `${pct(ap.shares[0])} %`, valueNote: t('in_cheapest_today'),
        tone: base.shares && ap.shares[0] < base.shares[0] ? 'neutral' : 'good'};
    // Not running live now and no live day to count: no kronor to show, and saying 0 would read as a
    // result. The pictures stay: they show what the week cost.
    if (!counted.length && c.liveNow === false) return {title, ...pictures, status: t(`status_${c.role}`),
        reason: t('not_live')};
    // Live, but no whole day yet and nothing used today to take a share of: no kronor yet, which a
    // 0 would present as a result.
    if (!counted.some((d) => d !== c.sofar) && !(onlyToday && ap))
        return {title, ...pictures, status: t(`status_${c.role}`), reason: t('first_day')};
    const sums = periodSavings(days, c.firstLiveDate, base, c.today);
    if (!sums.days) return {title, ...pictures, status: t(`status_${c.role}`), reason: t('first_day')};
    // The year: saved so far and the rest at the pace so far, as one estimate. The kronor of a week
    // are too few to say much; the year is the scale an owner weighs Autopilot on.
    const outlook = yearOutlook(days, c.firstLiveDate, base, c.today, c.role, c.season, c.spread);
    if (outlook) {
        const year = c.today.slice(0, 4);
        return {
            title, ...pictures,
            status: t(`status_${c.role}`),
            value: `~${c.money(outlook.total)}`,
            valueNote: c.firstLiveDate.slice(0, 4) === year ? t('year_from', {year, date: c.dayMonth(c.firstLiveDate)}) : t('year', {year}),
            tone: outlook.total >= 0 ? 'good' : 'bad',
            yearValue: outlook.total,
            yearSaved: outlook.saved,
            year: {share: outlook.total > 0 ? Math.max(0, Math.min(1, outlook.saved / outlook.total)) : 1,
                good: outlook.saved >= 0, savedLabel: t('saved_so_far'), saved: c.money(outlook.saved),
                restLabel: t(c.role === 'heating' ? 'rest_season' : 'rest'), rest: `~${c.money(outlook.rest)}`},
        };
    }
    return {
        title, ...pictures,
        status: t(`status_${c.role}`),
        value: c.money(sums.month),
        valueNote: c.month(c.today),
        monthValue: sums.month,
        tone: sums.month >= 0 ? 'good' : 'bad',
        // The year's figure only once it says more than the month's.
        stats: [{label: t('stat_week'), value: c.money(sums.week)},
            ...c.money(sums.year) !== c.money(sums.month) ? [{label: t('stat_year'), value: c.money(sums.year)}] : []],
    };
}

function signed(v: number): string {
    return `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${Math.abs(v)}`;
}

function shiftDate(date: string, days: number): string {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

function round(v: number): number {
    return Math.round(v * 1000) / 1000;
}

/** The hour starts (ms) of local date `date`, by `localDateOf` (the owner's time zone): 23, 24 or
 *  25 of them. The search runs 36 h either side of UTC noon, so every UTC offset is covered. */
export function dayHours(date: string, localDateOf: (ms: number) => string): number[] {
    const noon = Date.parse(`${date}T12:00:00Z`);
    const out: number[] = [];
    for (let at = noon - 36 * HOUR; at <= noon + 36 * HOUR; at += HOUR) if (localDateOf(at) === date) out.push(at);
    return out;
}

/** A Smart mode change, as kept for this widget: when, and whether Autopilot then ran live. */
export interface ModeMark {
    at: number;
    live: boolean;
}

/** Whether Autopilot ran live in the hour starting `at`, from the marks (oldest first); undefined
 *  before the first. */
export function liveAt(marks: ModeMark[], at: number): boolean | undefined {
    let live: boolean | undefined;
    for (const m of marks) {
        if (m.at > at) break;
        live = m.live;
    }
    return live;
}

/** Share of `hours` Autopilot ran live, from what each hour says (undefined: not known). Known for
 *  fewer than three quarters of the hours: not known. */
export function liveShare(hours: number[], live: (at: number) => boolean | undefined): number | undefined {
    const known = hours.map(live).filter((v): v is boolean => v !== undefined);
    if (!hours.length || known.length < hours.length * 0.75) return undefined;
    // Unknown hours cannot count towards the 80% live threshold.
    return round(known.filter(Boolean).length / hours.length);
}

/** Whether an hour counts as Autopilot's for savings. `shiftsFrom`: when heating first shifted heat
 *  (the house model ready); before it, heating only held the thermostat temperature while it learned,
 *  and those hours are the starting point, never a saving. Hot water passes -Infinity. Then the Smart
 *  mode's mark, checked against what the pump showed (`fed`) where that is known. */
export function savingsLive(at: number, shiftsFrom: number, mark: boolean | undefined, fed: boolean | undefined): boolean | undefined {
    if (at < shiftsFrom) return false;
    return mark === undefined ? fed : mark && fed !== false;
}

/** When Autopilot first ran live, for a device that ran it before this was recorded: walk back
 *  from the first live mark while the hours say live, with gaps of up to two hours bridged. */
export function firstLiveFrom(markAt: number, live: (at: number) => boolean | undefined): number {
    let first = Math.floor(markAt / HOUR) * HOUR, at = first - HOUR, gap = 0;
    while (gap <= 2) {
        const v = live(at);
        if (v === true) { first = at; gap = 0; } else gap++;
        at -= HOUR;
        if (markAt - at > 400 * 24 * HOUR) break;
    }
    return first;
}

/** Money as the owner writes it: the language's digits, and a currency written as letters after the
 *  number ("2.79 kr", "2,79 kr."), whatever side the language's own format puts it. Symbols keep
 *  their place ("€2.79", "2,79 €"). An unknown code is written after the number as it is. */
export function moneyText(v: number, digits: number, language: string, currency: string): string {
    const plain = (n: number) => numberFormat(language, {minimumFractionDigits: digits, maximumFractionDigits: digits}).format(n);
    if (!/^[A-Z]{3}$/.test(currency)) return `${plain(v)} ${currency}`.trim();
    try {
        const parts = numberFormat(language, {style: 'currency', currency, currencyDisplay: 'narrowSymbol',
            minimumFractionDigits: digits, maximumFractionDigits: digits}).formatToParts(v);
        const symbol = parts.find((p) => p.type === 'currency')?.value ?? currency;
        if (!/^[\p{L}.]+$/u.test(symbol)) return parts.map((p) => p.value).join('');
        return `${plain(v)} ${symbol}`;
    } catch {
        return `${plain(v)} ${currency}`;
    }
}
