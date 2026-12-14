/**
 * Pace Analysis ranking rules shared by the server (paceAnalysis.ts) and the browser's "Minimum Starts %"
 * filter (scripts/paceMinStarts.ts), so both rank the same way. Pure and browser-safe: no db imports.
 */

/** The filter's starting value: half the season's counted races, the old "ranked" group. */
export const DEFAULT_PACE_MIN_PCT = 50;

/** Percentages compare to 0.01% (BR6.7, BR6.9). */
export const pctHundredths = (value: number): number => Math.round(value * 100);

/** The fewest counted races a driver needs to be shown at `pct` percent (clamped to 0-100). */
export function paceMinRaces(countedRaces: number, pct: number): number {
  const clamped = Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : DEFAULT_PACE_MIN_PCT;
  // Round away float noise first so 50% of 10 is exactly 5, not 5.000000001 rounded up to 6.
  return Math.ceil(Math.round(((clamped * countedRaces) / 100) * 1e6) / 1e6);
}

/**
 * Competition positions ("1, 2, 2, 4") for values in any order, compared to 0.01%; higher is better. The
 * result lines up with the input.
 */
export function competitionPositions(values: readonly number[]): number[] {
  const hundredths = values.map(pctHundredths);
  return hundredths.map((v) => 1 + hundredths.filter((other) => other > v).length);
}
