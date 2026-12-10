/** Hot water comfort: what Autopilot does when hot water runs low outside its plan. The same three
 *  names as heating's comfort range. The plan itself (learned use, prices, solar) is the same in
 *  all three; they differ in how much the plan keeps for a heavier day and in what happens below
 *  the owner's minimum. Pure. Analysis and plan: tasks/hotwater-modes-plan.md (2026-12-07). */
import type {PresetId} from './presets';

export type HotwaterComfort = PresetId;
export const HOTWATER_COMFORT_STORE = 'autopilotHotwaterComfort';
/** Today's behaviour, so an owner who never chooses sees no change. */
export const DEFAULT_HOTWATER_COMFORT: HotwaterComfort = 'comfortable';
export const HOTWATER_COMFORTS: HotwaterComfort[] = ['comfortable', 'save_some', 'save_most'];
/** What setup and the Flow cards offer. Balanced is built but waits for the live test from
 *  23 Dec: in the replays it was not clearly apart from Prioritize comfort (the plan's ship rule). */
export const OFFERED_HOTWATER_COMFORTS: HotwaterComfort[] = ['comfortable', 'save_most'];
// Pairing has no device to send this list, so assets/pair/setup.js repeats it: change both.

export interface ComfortRule {
    /** The planned day between the learned mean (0) and a heavier day (1); the planner's own
     *  default when undefined. */
    drawBlend?: number;
    /** The owner's minimum applies: the plan stays above it and heats at any price below it. */
    minimum: boolean;
    /** Below the minimum, heat for the use expected before the next planned heating and the
     *  minimum after it, not to the plan's own target. */
    rescueForUse: boolean;
    /** Below the minimum, heat right away only when hot water is expected to be used before the
     *  next planned heating; else wait for it (2026-12-07: a 21:15 rescue after the evening's last
     *  shower, with a cheap run already planned for 04:00). */
    rescueOnlyIfNeeded: boolean;
}

export const COMFORT_RULES: Record<HotwaterComfort, ComfortRule> = {
    // Today exactly: the default blend, the minimum, a full rescue.
    comfortable: {minimum: true, rescueForUse: false, rescueOnlyIfNeeded: false},
    // A usual day, planned like Prioritize savings with no floor; below the minimum, heat only if
    // water is expected (or seen used) before the next planned heating, and then only enough for
    // that use and the minimum after it; the rest when it is cheap.
    save_some: {drawBlend: 0, minimum: true, rescueForUse: true, rescueOnlyIfNeeded: true},
    // A usual day, no minimum: heats only when planned.
    save_most: {drawBlend: 0, minimum: false, rescueForUse: false, rescueOnlyIfNeeded: false},
};

export function hotwaterComfort(value: unknown): HotwaterComfort {
    return HOTWATER_COMFORTS.includes(value as HotwaterComfort) ? value as HotwaterComfort : DEFAULT_HOTWATER_COMFORT;
}

/** Whether a stored or asked-for value is a choice the owner may make now. */
export function isOfferedComfort(value: unknown): value is HotwaterComfort {
    return OFFERED_HOTWATER_COMFORTS.includes(value as HotwaterComfort);
}
