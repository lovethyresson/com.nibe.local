// Temperature efficiency of a heat recovery unit, measured on the supply side: how much of the
// gap between the outdoor air and the house's extract air the supply air has closed.
//
//     (supply − outdoor) / (extract − outdoor)
//
// 20.8 °C supply, 8.8 °C outdoor and 22 °C extract is 12 of 13.2 degrees: 91 %. The same ratio
// holds in summer, when the unit keeps warm outdoor air out and both differences are negative.

// Below this spread between extract and outdoor air there is nothing to recover and the sensors'
// own error decides the answer: ±0.5 °C per sensor on a 2 °C spread is ±50 points.
export const MIN_SPREAD_C = 5;

// Whole percent, 0–100, or null while the spread is too small to say. Clamped because the supply
// fan's own heat and an electric air heater both warm the supply air after the exchanger, which
// pushes the raw ratio past 100; an open bypass pulls it to 0 or slightly below.
export function heatRecoveryEfficiency(
    extractC: number | null | undefined, supplyC: number | null | undefined, outdoorC: number | null | undefined
): number | null {
    if (typeof extractC !== 'number' || typeof supplyC !== 'number' || typeof outdoorC !== 'number')
        return null;
    const spread = extractC - outdoorC;
    if (!Number.isFinite(spread) || Math.abs(spread) < MIN_SPREAD_C)
        return null;
    const ratio = (supplyC - outdoorC) / spread;
    if (!Number.isFinite(ratio))
        return null;
    return Math.round(Math.min(1, Math.max(0, ratio)) * 100);
}
