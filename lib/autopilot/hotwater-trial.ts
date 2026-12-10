/** TEMP(hw trial): the hot water trial on the maintainer's house (tasks/todo.md). From 10 Dec 2026
 *  one hot water mode is in control per week and the other two are planned alongside as shadows
 *  (hotwater-shadow.ts). From 3 to 10 Dec, days alternated Autopilot's planner and Night + top-ups;
 *  `trialArm` only labels those days for the offline scoring (dev/trial-hot-water.mts).
 *  Remove with the other TEMP code before release. Pure. */
import type {DayType} from './hotwater-learner';
import {HOTWATER_COMFORTS, HotwaterComfort} from './hotwater-comfort';

/** App setting, set by hand on the maintainer's house (`homey api apps set-app-setting`): any value
 *  turns the trial on. Absent on every other install: the owner's mode, no shadows. */
export const TRIAL_SETTING = 'autopilotHotwaterTrial';
/** The first day of the Planner vs Night + top-ups days, for the offline scoring. */
export const TRIAL_FROM = '2026-12-03';
/** The first day of the mode trial: from here the days are labelled by the mode in control. */
export const MODE_TRIAL_FROM = '2026-12-10';
/** The mode in control from each local date on. Before the first, the owner's own choice
 *  (Prioritize comfort here), so the heating weeks stay as planned until 20 Dec. */
export const TRIAL_WEEKS: readonly [string, HotwaterComfort][] = [
    ['2026-12-21', 'save_some'], ['2026-12-28', 'save_most'], ['2027-01-04', 'comfortable']];

/** The mode the trial puts in control on `date`, or undefined (no trial, or before its first week). */
export function trialMode(on: boolean, date: string, weeks: readonly [string, HotwaterComfort][] = TRIAL_WEEKS): HotwaterComfort | undefined {
    if (!on) return undefined;
    let mode: HotwaterComfort | undefined;
    for (const [from, m] of weeks) if (date >= from) mode = m;
    return mode;
}

/** The modes shadowed alongside the one in control. */
export function shadowModes(inControl: HotwaterComfort): HotwaterComfort[] {
    return HOTWATER_COMFORTS.filter((m) => m !== inControl);
}

export type Arm = 'planner' | 'nightTopUps';

/** The arm of a day from 3 to 9 Dec: counting the days of the same day type from `from`, the 1st,
 *  3rd, … were the Planner and the 2nd, 4th, … Night + top-ups. */
export function trialArm(from: string | undefined, date: string, dayTypeOf: (date: string) => DayType): Arm {
    if (!from || date < from) return 'planner';
    const type = dayTypeOf(date);
    let n = 0;
    for (let d = from; d <= date; d = nextDate(d)) if (dayTypeOf(d) === type) n++;
    return n % 2 === 0 ? 'nightTopUps' : 'planner';
}

function nextDate(date: string): string {
    const t = Date.parse(`${date}T12:00:00Z`) + 24 * 3_600_000;
    return new Date(t).toISOString().slice(0, 10);
}
