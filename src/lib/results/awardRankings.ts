/**
 * Full season rankings for the computed awards (pace-numbers-awards FR5.4, FR5.7, BR5.1-BR5.4). One shared
 * competition ranker builds every category's list; the season's winners are exactly its first tie group, so
 * the Awards "All" view and a one-season ranking always agree. Pure: awards.ts passes in each category's
 * candidates and values, computed with the same eligibility rules as before.
 */
import { displayDriverName } from '../db/circuits';
import type { DriverBasic } from './rows';
import type { MarginObservation } from './awardMetrics';

/** Which way a category ranks: most first, or least first (Consistency, Defender). */
export type RankDirection = 'max' | 'min';

/** One race where a margin award's value happened. */
export interface AwardRaceRef {
  subsessionId: number;
  raceNumber: number;
  trackName: string;
}

/** One driver's value in one category and season, with their competition position (1, 2, 2, 4). */
export interface AwardRankingEntry {
  driver: DriverBasic;
  value: number;
  position: number;
  /** Dominator and Defender only: every race where the driver hit this value. */
  races?: AwardRaceRef[];
}

/**
 * Competition ranking (BR5.2): sorted by value in `direction`, then driver name A-Z inside a tie. Equal values
 * share the first one's position and the next position skips, so a tie for 2nd gives 1, 2, 2, 4.
 */
export function rankCompetition<T extends { driver: DriverBasic; value: number }>(
  items: readonly T[],
  direction: RankDirection,
): (T & { position: number })[] {
  const sorted = [...items].sort(
    (a, b) =>
      (direction === 'max' ? b.value - a.value : a.value - b.value) ||
      displayDriverName(a.driver.name).localeCompare(displayDriverName(b.driver.name)),
  );
  let position = 0;
  return sorted.map((item, index) => {
    if (index === 0 || item.value !== sorted[index - 1].value) position = index + 1;
    return { ...item, position };
  });
}

/**
 * Ranks a driver id -> value list. Drivers the masked driver list does not know (AI entrants, unknown ids)
 * are left out, as the winner pick always did.
 */
export function rankDriverValues(
  values: Iterable<readonly [string, number]>,
  driverById: ReadonlyMap<string, DriverBasic>,
  direction: RankDirection,
): AwardRankingEntry[] {
  const items: { driver: DriverBasic; value: number }[] = [];
  for (const [driverId, value] of values) {
    const driver = driverById.get(driverId);
    if (driver) items.push({ driver, value });
  }
  return rankCompetition(items, direction);
}

/**
 * Dominator (max) and Defender (min) (BR5.4): each driver once, at their single best margin of the season,
 * with every race where they hit it, in the order the races were observed.
 */
export function rankMarginObservations(
  observations: readonly MarginObservation[],
  driverById: ReadonlyMap<string, DriverBasic>,
  direction: RankDirection,
): AwardRankingEntry[] {
  const best = new Map<string, { value: number; races: AwardRaceRef[] }>();
  const better = (a: number, b: number) => (direction === 'max' ? a > b : a < b);
  for (const o of observations) {
    if (!driverById.has(o.driverId)) continue;
    const race = { subsessionId: o.subsessionId, raceNumber: o.raceNumber, trackName: o.trackName };
    const current = best.get(o.driverId);
    if (!current || better(o.margin, current.value)) best.set(o.driverId, { value: o.margin, races: [race] });
    else if (o.margin === current.value) current.races.push(race);
  }
  return rankCompetition(
    [...best].map(([driverId, { value, races }]) => ({ driver: driverById.get(driverId)!, value, races })),
    direction,
  );
}

/** The season's winners: the first tie group (BR5.1), or null when nobody is ranked. */
export function rankingWinner(entries: readonly AwardRankingEntry[]): { drivers: DriverBasic[]; value: number } | null {
  if (entries.length === 0) return null;
  return { drivers: entries.filter((e) => e.position === 1).map((e) => e.driver), value: entries[0].value };
}
