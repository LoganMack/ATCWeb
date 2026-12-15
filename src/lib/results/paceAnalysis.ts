/**
 * Pace Analysis (pace-numbers-awards FR6, BR6.1-BR6.8, BR6.12-BR6.14): how close each driver's lap times
 * were to the fastest in the same race (or class), averaged over one season. `computeSeasonPace` is pure;
 * `loadSeasonPace` makes the season's reads (score rows, lap stats, rounds, qualifying laps) and nothing else.
 */
import type { SupabaseEnv } from '../db/client';
import { displayDriverName } from '../db/circuits';
import { getStandingsExcludedRoundIds } from '../db/rounds';
import type { Season } from '../db/seasons';
import { canonicalSeasonNumber } from '../compareRows';
import {
  getLapStatsForSubsessions,
  getQualifyingLapsForSubsessions,
  getRaceScoresForSeasonOverall,
  type DriverBasic,
  type QualifyingLapRow,
  type RawLapStatsRow,
  type RoundSummary,
  type ScoreRow,
} from './rows';
import { computeDisplayRoundNumbers, getRoundsForSeason } from './rounds';
import { displayTrackName } from '../versionTags';
import { currentSeason, isChampionshipSeason } from './shared';
import { competitionPositions, DEFAULT_PACE_MIN_PCT, paceMinRaces, pctHundredths } from './paceRanking';

export { pctHundredths } from './paceRanking';

export type PaceMeasure = 'qualifying' | 'bestLap' | 'averageLap';
export const PACE_MEASURES: readonly PaceMeasure[] = ['qualifying', 'bestLap', 'averageLap'];

/** One driver's lap times in one counted race (entity RacePaceSample); laps in ten-thousandths. */
export interface RacePaceSample {
  subsessionId: number;
  raceNumber: number;
  roundNumber: number;
  trackName: string;
  driverId: string;
  classId: number;
  bestLap: number | null;
  averageLap: number | null;
  /** The round's best qualifying lap, on the driver's first counted race of the round only (BR6.4). */
  qualifyingLap: number | null;
}

/** One race's percentages against the reference group (entity RacePace). */
export interface RacePace {
  sample: RacePaceSample;
  qualifyingPct: number | null;
  bestLapPct: number | null;
  averageLapPct: number | null;
  /** Driver's average lap minus the group's fastest average lap, ten-thousandths (BR6.12). */
  averageLapGap: number | null;
}

/** One driver's season line (entity DriverSeasonPace). */
export interface DriverSeasonPace {
  driver: DriverBasic;
  /** Races with a Best lap or Average lap percentage (BR6.6). */
  races: number;
  qualifyingPct: number | null;
  bestLapPct: number | null;
  averageLapPct: number | null;
  overallPct: number | null;
  missingMeasures: PaceMeasure[];
  ranked: boolean;
  position: number | null;
  perRace: RacePace[];
}

export type PaceColumn = PaceMeasure | 'overall';

/** The whole view for one season and class (entity SeasonPaceTable). */
export interface SeasonPaceTable {
  countedRaces: number;
  threshold: number;
  ranked: DriverSeasonPace[];
  unranked: DriverSeasonPace[];
  /** The best value of each column among ranked drivers, to two decimals (BR6.9); null when none. */
  best: Record<PaceColumn, number | null>;
}

export interface PaceInput {
  scores: ScoreRow[];
  lapStats: RawLapStatsRow[];
  /** null when the qualifying read failed: every Qualifying value is missing (BR6.14). */
  qualifying: QualifyingLapRow[] | null;
  rounds: RoundSummary[];
  /** Exhibition and test rounds (BR6.3). */
  excludedRoundIds: Set<number>;
  /** Roster drivers; AI entrants and anyone not listed are left out (BR6.13). */
  drivers: DriverBasic[];
}

/**
 * A class id narrows the reference group and the list to that class (BR6.2); null is Overall. `minPct` is the
 * "Minimum Starts %" cut-off: drivers with fewer counted races are not ranked (default 50%).
 */
export interface PaceFilter {
  classId: number | null;
  minPct?: number;
}

const validLap = (lap: number | null | undefined): number | null => (lap != null && lap > 0 ? lap : null);
const pct = (reference: number | null, time: number | null): number | null =>
  reference !== null && time !== null ? (reference / time) * 100 : null;
const mean = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
const raceKey = (subsessionId: number, raceNumber: number) => `${subsessionId}:${raceNumber}`;
const minOf = (values: (number | null)[]): number | null =>
  values.reduce<number | null>((best, v) => (v !== null && (best === null || v < best) ? v : best), null);

/** The samples of every counted race: exclusions applied before any reference is taken (BR6.3, BR6.13). */
function buildSamples(input: PaceInput, filter: PaceFilter): RacePaceSample[] {
  const driverById = new Map(input.drivers.filter((d) => !d.is_ai).map((d) => [d.id, d]));
  const roundNumbers = computeDisplayRoundNumbers(input.rounds, input.excludedRoundIds, new Set());
  // Shown on the public Pace Analysis page only.
  const trackBySubsession = new Map(
    input.rounds.map((r) => [r.subsession_id, displayTrackName(r.track_name)]),
  );
  const lapByKey = new Map(input.lapStats.map((l) => [`${l.subsession_id}:${l.race_number}:${l.cust_id}`, l]));

  const samples: RacePaceSample[] = [];
  for (const row of input.scores) {
    if (row.dsq || input.excludedRoundIds.has(row.subsession_id)) continue;
    const roundNumber = roundNumbers.get(row.subsession_id);
    if (roundNumber == null) continue;
    const driver = driverById.get(row.driver_id);
    if (!driver || driver.iracing_cust_id == null) continue;
    if (filter.classId !== null && row.class_id !== filter.classId) continue;
    const lap = lapByKey.get(`${row.subsession_id}:${row.race_number}:${driver.iracing_cust_id}`);
    samples.push({
      subsessionId: row.subsession_id,
      raceNumber: row.race_number,
      roundNumber,
      trackName: trackBySubsession.get(row.subsession_id) ?? '',
      driverId: driver.id,
      classId: row.class_id,
      bestLap: validLap(lap?.best_lap_ten_thousandths),
      averageLap: row.classified ? validLap(lap?.average_lap_ten_thousandths) : null,
      qualifyingLap: null,
    });
  }
  // A counted race has at least one valid Best or Average lap (BR6.6); the rest add nothing.
  const counted = new Set(
    samples.filter((s) => s.bestLap !== null || s.averageLap !== null).map((s) => raceKey(s.subsessionId, s.raceNumber)),
  );
  return samples.filter((s) => counted.has(raceKey(s.subsessionId, s.raceNumber)));
}

/** Qualifying once per round, on each driver's first counted race of it (BR6.4). */
function attachQualifying(samples: RacePaceSample[], qualifying: QualifyingLapRow[], drivers: DriverBasic[]) {
  const custById = new Map(drivers.map((d) => [d.id, d.iracing_cust_id]));
  const qualByKey = new Map<string, number>();
  for (const q of qualifying) {
    const lap = validLap(q.best_lap_ten_thousandths);
    if (lap === null) continue;
    const key = `${q.subsession_id}:${q.cust_id}`;
    const seen = qualByKey.get(key);
    if (seen === undefined || lap < seen) qualByKey.set(key, lap);
  }
  const first = new Map<string, RacePaceSample>();
  for (const s of samples) {
    const key = `${s.subsessionId}:${s.driverId}`;
    const seen = first.get(key);
    if (!seen || s.raceNumber < seen.raceNumber) first.set(key, s);
  }
  for (const s of first.values()) {
    s.qualifyingLap = qualByKey.get(`${s.subsessionId}:${custById.get(s.driverId)}`) ?? null;
  }
}

/** Competition ranking on Overall to 0.01%, A-Z inside a tie (BR6.7). */
function orderByOverall(lines: DriverSeasonPace[]): DriverSeasonPace[] {
  return [...lines].sort(
    (a, b) =>
      pctHundredths(b.overallPct ?? 0) - pctHundredths(a.overallPct ?? 0) ||
      displayDriverName(a.driver.name).localeCompare(displayDriverName(b.driver.name)),
  );
}

export function computeSeasonPace(input: PaceInput, filter: PaceFilter): SeasonPaceTable {
  const samples = buildSamples(input, filter);
  if (input.qualifying) attachQualifying(samples, input.qualifying, input.drivers);

  // References per race (best, average) and per round (qualifying), within the filtered group (BR6.2).
  const byRace = new Map<string, RacePaceSample[]>();
  const byRound = new Map<number, RacePaceSample[]>();
  for (const s of samples) {
    const key = raceKey(s.subsessionId, s.raceNumber);
    byRace.set(key, [...(byRace.get(key) ?? []), s]);
    byRound.set(s.subsessionId, [...(byRound.get(s.subsessionId) ?? []), s]);
  }
  const bestRef = new Map<string, number | null>();
  const avgRef = new Map<string, number | null>();
  for (const [key, group] of byRace) {
    bestRef.set(key, minOf(group.map((s) => s.bestLap)));
    avgRef.set(key, minOf(group.map((s) => s.averageLap)));
  }
  const qualRef = new Map<number, number | null>();
  for (const [subsessionId, group] of byRound) qualRef.set(subsessionId, minOf(group.map((s) => s.qualifyingLap)));

  const perDriver = new Map<string, RacePace[]>();
  for (const s of samples) {
    const key = raceKey(s.subsessionId, s.raceNumber);
    const averageRef = avgRef.get(key) ?? null;
    const race: RacePace = {
      sample: s,
      qualifyingPct: pct(qualRef.get(s.subsessionId) ?? null, s.qualifyingLap),
      bestLapPct: pct(bestRef.get(key) ?? null, s.bestLap),
      averageLapPct: pct(averageRef, s.averageLap),
      averageLapGap: s.averageLap !== null && averageRef !== null ? s.averageLap - averageRef : null,
    };
    perDriver.set(s.driverId, [...(perDriver.get(s.driverId) ?? []), race]);
  }

  const driverById = new Map(input.drivers.map((d) => [d.id, d]));
  const lines: DriverSeasonPace[] = [];
  for (const [driverId, races] of perDriver) {
    races.sort((a, b) => a.sample.roundNumber - b.sample.roundNumber || a.sample.raceNumber - b.sample.raceNumber);
    const values = (pick: (r: RacePace) => number | null) =>
      races.map(pick).filter((v): v is number => v !== null);
    const measures: Record<PaceMeasure, number | null> = {
      qualifying: mean(values((r) => r.qualifyingPct)),
      bestLap: mean(values((r) => r.bestLapPct)),
      averageLap: mean(values((r) => r.averageLapPct)),
    };
    const present = PACE_MEASURES.filter((m) => measures[m] !== null);
    if (present.length === 0) continue;
    lines.push({
      driver: driverById.get(driverId) as DriverBasic,
      races: races.filter((r) => r.bestLapPct !== null || r.averageLapPct !== null).length,
      qualifyingPct: measures.qualifying,
      bestLapPct: measures.bestLap,
      averageLapPct: measures.averageLap,
      overallPct: mean(present.map((m) => measures[m] as number)),
      missingMeasures: PACE_MEASURES.filter((m) => measures[m] === null),
      ranked: false,
      position: null,
      perRace: races,
    });
  }

  const countedRaces = byRace.size;
  const threshold = paceMinRaces(countedRaces, filter.minPct ?? DEFAULT_PACE_MIN_PCT);
  const ranked = orderByOverall(lines.filter((l) => l.races >= threshold));
  const unranked = orderByOverall(lines.filter((l) => l.races < threshold));
  const positions = competitionPositions(ranked.map((l) => l.overallPct ?? 0));
  ranked.forEach((line, index) => {
    line.ranked = true;
    line.position = positions[index];
  });

  const bestOf = (pick: (l: DriverSeasonPace) => number | null) =>
    ranked.reduce<number | null>((best, l) => {
      const v = pick(l);
      return v !== null && (best === null || pctHundredths(v) > best) ? pctHundredths(v) : best;
    }, null);
  const toPct = (hundredths: number | null) => (hundredths === null ? null : hundredths / 100);
  return {
    countedRaces,
    threshold,
    ranked,
    unranked,
    best: {
      qualifying: toPct(bestOf((l) => l.qualifyingPct)),
      bestLap: toPct(bestOf((l) => l.bestLapPct)),
      averageLap: toPct(bestOf((l) => l.averageLapPct)),
      overall: toPct(bestOf((l) => l.overallPct)),
    },
  };
}

/** True when a value shows as the column's best (BR6.9): equal to 0.01%. */
export function isBestPct(value: number | null, best: number | null): boolean {
  return value !== null && best !== null && pctHundredths(value) === Math.round(best * 100);
}

/** The championship seasons the Season select lists, newest first (BR6.8). */
export function paceSeasons<S extends Pick<Season, 'name' | 'number'>>(seasons: readonly S[]): S[] {
  return seasons.filter((s) => isChampionshipSeason(s.name)).sort((a, b) => b.number - a.number);
}

/** The season asked for when it is a championship season, else the current one (BR6.8). */
export function resolvePaceSeason<S extends Pick<Season, 'name' | 'is_current' | 'number'>>(
  value: string | null | undefined,
  seasons: readonly S[],
): S | null {
  const number = canonicalSeasonNumber(value);
  const asked = number === null ? undefined : paceSeasons(seasons).find((s) => s.number === number);
  return asked ?? currentSeason(seasons);
}

export type SeasonPaceLoad =
  | { kind: 'ok'; table: SeasonPaceTable; hasRaces: boolean }
  /** The season has counted rounds but no lap data came back: a fragment error (BR6.14). */
  | { kind: 'lapsMissing' };

/**
 * One season's reads, and only these (NFR1): score rows, then lap stats, rounds and qualifying laps for its
 * counted rounds. The qualifying read degrades to missing; an empty lap read for a season with races is an error.
 */
export async function loadSeasonPace(
  env: SupabaseEnv,
  season: Pick<Season, 'id'>,
  drivers: DriverBasic[],
  filter: PaceFilter,
): Promise<SeasonPaceLoad> {
  const [scores, excludedRoundIds] = await Promise.all([
    getRaceScoresForSeasonOverall(env, season.id),
    getStandingsExcludedRoundIds(env),
  ]);
  const subsessionIds = [
    ...new Set(scores.filter((s) => !excludedRoundIds.has(s.subsession_id)).map((s) => s.subsession_id)),
  ];
  const [lapStats, rounds, qualifying] = await Promise.all([
    getLapStatsForSubsessions(env, subsessionIds),
    getRoundsForSeason(env, season.id),
    getQualifyingLapsForSubsessions(env, subsessionIds),
  ]);
  if (subsessionIds.length > 0 && lapStats.length === 0) {
    console.error('Pace analysis: the season has rounds but the lap read returned nothing');
    return { kind: 'lapsMissing' };
  }
  const table = computeSeasonPace({ scores, lapStats, qualifying, rounds, excludedRoundIds, drivers }, filter);
  return { kind: 'ok', table, hasRaces: subsessionIds.length > 0 };
}
