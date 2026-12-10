import type { SupabaseEnv } from '../db/client';
import { getStandingsExcludedRoundIds } from '../db/rounds';
import { getScoringRulesets, type Season } from '../db/seasons';
import { getPenaltiesForSubsessions } from '../db/penalties';
import {
  displayDriverName,
  getCircuits,
  getAllCircuitLayouts,
  type Circuit,
  type CircuitLayout,
} from '../db/circuits';
import { isDecidedChampionshipSeason } from './shared';
import { driversSelect, getRaceScoresForSeasonsBulk, type DriverBasic } from './rows';
import { buildSeasonOverallContext } from './seasonContext';
import { computeOverallSeasonStandings } from './standings';
import {
  getCuratedRaceResultsWithLapStatsBulk,
  getSeasonDriverExtendedStats,
  type DriverSeasonExtendedStats,
} from './extendedStats';
import { getRoundLayoutsForSubsessions } from './layoutLaps';
import { getAllRounds } from './rounds';
import {
  averageFinish,
  computeMarginObservations,
  computeMaxPossibleDistanceKm,
  fastestLapCounts,
  passesAttendanceGate,
  roundsRun,
  specialistPoints,
} from './awardMetrics';

// Season awards (History > Awards): twelve season-scoped honors, rules confirmed with Logan.
// - Every award pools the whole field (classes are skill tiers, not car tiers), so points awards use the
//   class-blind `overall_total`; Dominator/Defender alone rank within each class, per race.
// - Rookie eligibility is rebuilt per season the way `sync_rookie_status()` works (no earlier season with
//   3+ appearances), not read from today's `is_rookie`.
// - Ironman's possible distance sums, per race, the most laps any entrant completed times the layout length.
// - Ties are shared: each award takes the best value and credits every driver (or race) that hit it.
// The per-category calculations live in awardMetrics.ts, shared with the homepage Season Leaders card.

/** One or more drivers, tied for this award's value — see this section's own doc comment on why ties are shared rather than arbitrarily broken. */
export interface SeasonAwardWinner {
  drivers: DriverBasic[];
  value: number;
}

/** Ironman — carries the season-wide distance ceiling alongside the winner(s)' own total. */
export interface SeasonIronmanWinner extends SeasonAwardWinner {
  maxPossibleKm: number;
}

/** Dominator/Defender — each tied instance is its own (driver, race) pair, since a tie there can span different races (even different drivers) that happened to produce the exact same margin — there's no single shared "the race" once more than one entry ties. */
export interface SeasonMarginAwardEntry {
  driver: DriverBasic;
  subsessionId: number;
  raceNumber: number;
  trackName: string;
}

export interface SeasonMarginAwardWinner {
  value: number;
  entries: SeasonMarginAwardEntry[];
}

export interface SeasonAwards {
  season: Season;
  rookieOfTheSeason: SeasonAwardWinner | null;
  sublimeFinesse: SeasonAwardWinner | null;
  leader: SeasonAwardWinner | null;
  ironman: SeasonIronmanWinner | null;
  consistency: SeasonAwardWinner | null;
  bonusFeature: SeasonAwardWinner | null;
  nakedAggression: SeasonAwardWinner | null;
  speedDemon: SeasonAwardWinner | null;
  dominator: SeasonMarginAwardWinner | null;
  defender: SeasonMarginAwardWinner | null;
  enduranceSpecialist: SeasonAwardWinner | null;
  sprintSpecialist: SeasonAwardWinner | null;
}

/** Alphabetical-by-display-name, for presenting a tied group of winners in a stable order. */
function sortDriversByName(driverIds: string[], driverById: Map<string, DriverBasic>): DriverBasic[] {
  return driverIds
    .map((id) => driverById.get(id)!)
    .sort((a, b) => displayDriverName(a.name).localeCompare(displayDriverName(b.name)));
}

/** Picks the single best VALUE straight off `DriverSeasonExtendedStats` and returns every driver tied at it (see this section's own doc comment on shared ties) — covers Sublime Finesse, Leader, Ironman's own total, Bonus Feature, and Naked Aggression, all of which are already computed there per driver per season. */
function pickBestFromExtendedStats(
  extendedStats: Map<string, DriverSeasonExtendedStats>,
  driverById: Map<string, DriverBasic>,
  valueOf: (s: DriverSeasonExtendedStats) => number | null,
  filter?: (driverId: string, s: DriverSeasonExtendedStats) => boolean,
): SeasonAwardWinner | null {
  let bestValue: number | null = null;
  let bestDriverIds: string[] = [];
  for (const [driverId, stats] of extendedStats) {
    if (!driverById.has(driverId)) continue;
    if (filter && !filter(driverId, stats)) continue;
    const value = valueOf(stats);
    if (value === null) continue;
    if (bestValue === null || value > bestValue) {
      bestValue = value;
      bestDriverIds = [driverId];
    } else if (value === bestValue) {
      bestDriverIds.push(driverId);
    }
  }
  return bestValue === null
    ? null
    : { drivers: sortDriversByName(bestDriverIds, driverById), value: bestValue };
}

/** Picks the single best VALUE out of a plain driverId -> total-value map and returns every driver tied at it — covers Speed Demon's fastest-lap tally, Consistency's average finish, and Endurance/Sprint Specialist's round-restricted point totals. */
function pickBestFromValueMap(
  values: Map<string, number>,
  driverById: Map<string, DriverBasic>,
  direction: 'max' | 'min' = 'max',
): SeasonAwardWinner | null {
  let bestValue: number | null = null;
  let bestDriverIds: string[] = [];
  for (const [driverId, value] of values) {
    if (!driverById.has(driverId)) continue;
    if (bestValue === null || (direction === 'max' ? value > bestValue : value < bestValue)) {
      bestValue = value;
      bestDriverIds = [driverId];
    } else if (value === bestValue) {
      bestDriverIds.push(driverId);
    }
  }
  return bestValue === null
    ? null
    : { drivers: sortDriversByName(bestDriverIds, driverById), value: bestValue };
}

/**
 * All twelve season awards, newest season first; seasons with no results are skipped. Everything is
 * bulk-fetched once and sliced per season in memory, because per-season queries exceed the Workers subrequest
 * limit.
 */
export async function computeSeasonAwardsHistory(
  env: SupabaseEnv,
  seasons: Season[],
): Promise<SeasonAwards[]> {
  // isDecidedChampionshipSeason, not isChampionshipSeason alone — no awards
  // for a season still in progress, per Logan (same reasoning as
  // getChampions()'s own gate).
  const championshipSeasons = seasons.filter((s) => isDecidedChampionshipSeason(s));
  if (championshipSeasons.length === 0) return [];
  const championshipSeasonIds = championshipSeasons.map((s) => s.id);

  const [drivers, exhibitionIds, bulkScores, allRounds, rulesets, circuits, layouts] = await Promise.all([
    driversSelect(env),
    getStandingsExcludedRoundIds(env),
    getRaceScoresForSeasonsBulk(env, championshipSeasonIds),
    getAllRounds(env),
    getScoringRulesets(env),
    getCircuits(env).catch((err) => {
      console.error('Failed to fetch circuits for season awards — Ironman distance will be omitted:', err);
      return [] as Circuit[];
    }),
    getAllCircuitLayouts(env).catch((err) => {
      console.error(
        'Failed to fetch circuit_layouts for season awards — Ironman distance will be omitted:',
        err,
      );
      return [] as CircuitLayout[];
    }),
  ]);
  const driverById = new Map(drivers.map((d) => [d.id, d]));

  const allSubsessionIds = [...new Set(bulkScores.map((s) => s.subsession_id))];
  const [{ rawResults, lapStats }, penalties, roundLayouts] = await Promise.all([
    getCuratedRaceResultsWithLapStatsBulk(env, allSubsessionIds),
    getPenaltiesForSubsessions(env, allSubsessionIds),
    getRoundLayoutsForSubsessions(env, allSubsessionIds),
  ]);

  // --- Rookie-of-the-Season eligibility pre-pass, oldest season first ---
  // (independent of the main per-season loop below, which stays in
  // `seasons`' own newest-first order for the returned history).
  const championshipSeasonsAsc = [...championshipSeasons].sort((a, b) => a.number - b.number);
  const crossedThresholdSoFar = new Set<string>();
  const rookieCandidatesBySeasonId = new Map<string, Set<string>>();
  for (const season of championshipSeasonsAsc) {
    const seasonScores = bulkScores.filter(
      (s) => s.season_id === season.id && !exhibitionIds.has(s.subsession_id),
    );
    const appearancesByDriver = new Map<string, Set<number>>();
    for (const s of seasonScores) {
      if (!appearancesByDriver.has(s.driver_id)) appearancesByDriver.set(s.driver_id, new Set());
      appearancesByDriver.get(s.driver_id)!.add(s.subsession_id);
    }
    const candidates = new Set<string>();
    for (const driverId of appearancesByDriver.keys()) {
      if (!crossedThresholdSoFar.has(driverId)) candidates.add(driverId);
    }
    rookieCandidatesBySeasonId.set(season.id, candidates);
    for (const [driverId, subsessionIds] of appearancesByDriver) {
      if (subsessionIds.size >= 3) crossedThresholdSoFar.add(driverId);
    }
  }

  // --- Main per-season pass, `seasons`' own (newest-first) order ---
  const perSeason = await Promise.all(
    championshipSeasons.map(async (season) => {
      const seasonScores = bulkScores.filter((s) => s.season_id === season.id);
      if (seasonScores.length === 0) return null;
      const seasonSubsessionIds = new Set(seasonScores.map((s) => s.subsession_id));
      const seasonRawResults = rawResults.filter((r) => seasonSubsessionIds.has(r.subsession_id));
      const seasonPenalties = penalties.filter((p) => seasonSubsessionIds.has(p.subsession_id));
      const seasonLapStats = lapStats.filter((r) => seasonSubsessionIds.has(r.subsession_id));
      const seasonRoundsList = allRounds.filter((r) => r.season_id === season.id);

      const overallContext = buildSeasonOverallContext(
        exhibitionIds,
        drivers,
        seasonScores,
        seasonRawResults,
        seasonPenalties,
        seasonRoundsList,
        seasonLapStats,
      );
      if (overallContext.overallScores.length === 0) return null;

      const [overallStandings, extendedStats] = await Promise.all([
        computeOverallSeasonStandings(env, season, drivers, exhibitionIds, overallContext, rulesets),
        getSeasonDriverExtendedStats(
          env,
          season,
          exhibitionIds,
          drivers,
          overallContext,
          circuits,
          layouts,
          roundLayouts,
        ),
      ]);

      // Rookie of the Season — highest season points (with drops, matching
      // the real standings) among drivers still rookie-eligible entering
      // this season (see the pre-pass above).
      const rookieCandidates = rookieCandidatesBySeasonId.get(season.id) ?? new Set<string>();
      let rookieBestPoints: number | null = null;
      let rookieBestDriverIds: string[] = [];
      for (const standing of overallStandings) {
        if (!rookieCandidates.has(standing.driver.id)) continue;
        if (rookieBestPoints === null || standing.totalPoints > rookieBestPoints) {
          rookieBestPoints = standing.totalPoints;
          rookieBestDriverIds = [standing.driver.id];
        } else if (standing.totalPoints === rookieBestPoints) {
          rookieBestDriverIds.push(standing.driver.id);
        }
      }
      const rookieOfTheSeason: SeasonAwardWinner | null =
        rookieBestPoints === null
          ? null
          : { drivers: sortDriversByName(rookieBestDriverIds, driverById), value: rookieBestPoints };

      // Sublime Finesse — corners per incident, minimum 50% of the season's
      // rounds attended (by appearances).
      const maxAppearances = roundsRun(overallContext.overallScores);
      const appearancesByDriverId = new Map(overallStandings.map((s) => [s.driver.id, s.appearances]));
      const attends = (driverId: string) =>
        passesAttendanceGate(appearancesByDriverId.get(driverId) ?? 0, maxAppearances);
      const sublimeFinesse = pickBestFromExtendedStats(
        extendedStats,
        driverById,
        (s) => s.cornersPerIncident,
        attends,
      );

      const leader = pickBestFromExtendedStats(extendedStats, driverById, (s) => s.lapsLed);
      const bonusFeature = pickBestFromExtendedStats(extendedStats, driverById, (s) => s.bonusPoints);
      const nakedAggression = pickBestFromExtendedStats(
        extendedStats,
        driverById,
        (s) => s.netPositionsChange,
      );

      const ironmanBest = pickBestFromExtendedStats(extendedStats, driverById, (s) => s.distanceKm);
      const ironman: SeasonIronmanWinner | null = ironmanBest
        ? {
            ...ironmanBest,
            maxPossibleKm: computeMaxPossibleDistanceKm(overallContext, circuits, layouts, roundLayouts),
          }
        : null;

      // Consistency: best average overall finish, with the same 50%-of-rounds attendance gate as Sublime
      // Finesse so one great race can't win it.
      const consistencyAverages = new Map(
        [...averageFinish(overallContext.overallScores, 'position')].filter(([driverId]) =>
          attends(driverId),
        ),
      );
      const consistency = pickBestFromValueMap(consistencyAverages, driverById, 'min');

      // Speed Demon — most races with the single fastest lap of the whole
      // field (every class together — see this section's doc comment).
      const speedDemon = pickBestFromValueMap(fastestLapCounts(overallContext), driverById, 'max');

      // Dominator/Defender: biggest/smallest class-winning margin of a single race.
      const marginObservations = computeMarginObservations(overallContext, (id) => driverById.has(id));
      // Ties are shared, and can span races and drivers, so every observation matching the best margin is
      // kept.
      let dominator: SeasonMarginAwardWinner | null = null;
      let defender: SeasonMarginAwardWinner | null = null;
      if (marginObservations.length > 0) {
        const maxMargin = Math.max(...marginObservations.map((o) => o.margin));
        const minMargin = Math.min(...marginObservations.map((o) => o.margin));
        const entriesAt = (margin: number): SeasonMarginAwardEntry[] =>
          marginObservations
            .filter((o) => o.margin === margin)
            .map((o) => ({
              driver: driverById.get(o.driverId)!,
              subsessionId: o.subsessionId,
              raceNumber: o.raceNumber,
              trackName: o.trackName,
            }))
            .sort((a, b) => displayDriverName(a.driver.name).localeCompare(displayDriverName(b.driver.name)));
        dominator = { value: maxMargin, entries: entriesAt(maxMargin) };
        defender = { value: minMargin, entries: entriesAt(minMargin) };
      }

      // Endurance/Sprint Specialist — class-blind points, restricted to one
      // round type, no drop weeks at all (unlike every other points-based
      // figure on this page).
      const specialist = specialistPoints(overallContext);
      const enduranceSpecialist = pickBestFromValueMap(specialist.endurance, driverById, 'max');
      const sprintSpecialist = pickBestFromValueMap(specialist.sprint, driverById, 'max');

      const awards: SeasonAwards = {
        season,
        rookieOfTheSeason,
        sublimeFinesse,
        leader,
        ironman,
        consistency,
        bonusFeature,
        nakedAggression,
        speedDemon,
        dominator,
        defender,
        enduranceSpecialist,
        sprintSpecialist,
      };
      return awards;
    }),
  );

  return perSeason.filter((r): r is SeasonAwards => r !== null);
}
