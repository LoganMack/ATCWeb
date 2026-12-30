/**
 * What Show Percentages turns each figure of the driver profile into (docs/driver-profile.md). Every figure
 * is divided by what it was counted over, so 100% is always the most it could be. Pure, so nothing is read.
 */
import { formatPercentValue, percentOf } from '../compareRows';
import type { DriverCareerSeasonRow } from '../results/careerStats';
import type { StatCounts } from '../results/classFilter';
import type { DriverRaceHistoryRow } from '../results/raceHistory';
import type { SplitRow } from './helpers';

export interface ProfilePercent {
  /** One decimal place, or a dash with nothing to divide by. */
  text: string;
  /** The unrounded percentage a column sorts by; null sorts last. */
  sort: number | null;
}

/** `count` as a percentage of `of`; a dash when either is unknown or `of` is 0. */
export function profilePercent(count: number | null, of: number | null): ProfilePercent {
  const sort = count === null ? null : percentOf(count, of);
  return { text: formatPercentValue(sort), sort };
}

export type ResultPercents = Record<'wins' | 'poles' | 'podiums' | 'top5s', ProfilePercent>;

/**
 * Results over the starts, and poles over the rounds entered: only race 1 of a round has a pole, so its other
 * races are never a chance at one.
 */
export function resultPercents(
  counts: Pick<StatCounts, keyof ResultPercents>,
  over: { starts: number; roundsEntered: number },
): ResultPercents {
  return {
    wins: profilePercent(counts.wins, over.starts),
    poles: profilePercent(counts.poles, over.roundsEntered),
    podiums: profilePercent(counts.podiums, over.starts),
    top5s: profilePercent(counts.top5s, over.starts),
  };
}

export type LapPercents = Record<'laps' | 'lapsLed', ProfilePercent>;

/** One race: laps of the race's length, and laps led of the laps completed. */
export function racePercents(race: Pick<DriverRaceHistoryRow, 'laps' | 'lapsLed' | 'raceLaps'>): LapPercents {
  return {
    laps: profilePercent(race.laps, race.raceLaps),
    lapsLed: profilePercent(race.lapsLed, race.laps),
  };
}

/**
 * One season: laps of the lengths of the races started. A race of unknown length is left out of both sides,
 * so it can't push the season over 100%.
 */
export function seasonLapPercents(
  row: Pick<DriverCareerSeasonRow, 'season' | 'classId' | 'laps' | 'lapsLed'>,
  races: readonly DriverRaceHistoryRow[],
): LapPercents {
  let laps = 0;
  let raceLaps = 0;
  for (const race of races) {
    if (race.season?.id !== row.season.id || race.classId !== row.classId || race.raceLaps === null) continue;
    laps += race.laps ?? 0;
    raceLaps += race.raceLaps;
  }
  return { laps: profilePercent(laps, raceLaps), lapsLed: profilePercent(row.lapsLed, row.laps) };
}

export type SplitPercents = Record<'starts' | 'wins' | 'podiums' | 'top5s' | 'lapsLed', ProfilePercent>;

/** One Splits row. `allStarts` is every start under the chosen season, so Starts shows the row's share. */
export function splitPercents(row: SplitRow, allStarts: number): SplitPercents {
  return {
    starts: profilePercent(row.starts, allStarts),
    wins: profilePercent(row.wins, row.starts),
    podiums: profilePercent(row.podiums, row.starts),
    top5s: profilePercent(row.top5s, row.starts),
    lapsLed: profilePercent(row.lapsLed, row.laps),
  };
}
