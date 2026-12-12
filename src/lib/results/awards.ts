import type { SupabaseEnv } from '../db/client';
import { getStandingsExcludedRoundIds } from '../db/rounds';
import { getScoringRulesets, type Season } from '../db/seasons';
import { getPenaltiesForSubsessions } from '../db/penalties';
import { getCircuits, getAllCircuitLayouts, type Circuit, type CircuitLayout } from '../db/circuits';
import type { AwardCategory } from '../awardCategories';
import {
  rankDriverValues,
  rankingWinner,
  rankMarginObservations,
  type AwardRankingEntry,
} from './awardRankings';
import { isDecidedChampionshipSeason } from './shared';
import { driversSelect, getRaceScoresForSeasonsBulk, type DriverBasic, type ScoreRow } from './rows';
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

/** Every computed category's full ranking for one season (FR5.4); keyed by the homepage category keys. */
export type SeasonAwardRankings = Record<AwardCategory, AwardRankingEntry[]>;

export interface SeasonAwards {
  season: Season;
  /** Full rankings; each award below is its ranking's first tie group (BR5.1). */
  rankings: SeasonAwardRankings;
  /** Ironman's season-wide distance ceiling, shown with every Ironman value. */
  ironmanMaxPossibleKm: number;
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

/**
 * One value per driver straight off `DriverSeasonExtendedStats` (Sublime Finesse, Leader, Ironman's own total,
 * Bonus Feature, Naked Aggression); drivers the filter rejects or with no value are not candidates.
 */
function extendedValues(
  extendedStats: Map<string, DriverSeasonExtendedStats>,
  valueOf: (s: DriverSeasonExtendedStats) => number | null,
  filter?: (driverId: string) => boolean,
): [string, number][] {
  const out: [string, number][] = [];
  for (const [driverId, stats] of extendedStats) {
    if (filter && !filter(driverId)) continue;
    const value = valueOf(stats);
    if (value !== null) out.push([driverId, value]);
  }
  return out;
}

/** The margin award's winners in today's shape: every (driver, race) at the best margin. */
function marginWinner(entries: readonly AwardRankingEntry[]): SeasonMarginAwardWinner | null {
  if (entries.length === 0) return null;
  return {
    value: entries[0].value,
    entries: entries
      .filter((e) => e.position === 1)
      .flatMap((e) => (e.races ?? []).map((race) => ({ driver: e.driver, ...race }))),
  };
}

/**
 * Rookie of the Season eligibility per season (BR5.3), oldest season first: a driver is a candidate in a
 * season they raced unless they reached 3 round appearances in one earlier championship season, the way
 * `sync_rookie_status()` works. Exhibition rounds never count.
 */
export function rookieCandidatesBySeason(
  championshipSeasons: readonly Pick<Season, 'id' | 'number'>[],
  scores: readonly Pick<ScoreRow, 'season_id' | 'subsession_id' | 'driver_id'>[],
  exhibitionIds: ReadonlySet<number>,
): Map<string, Set<string>> {
  const crossedThresholdSoFar = new Set<string>();
  const candidatesBySeasonId = new Map<string, Set<string>>();
  for (const season of [...championshipSeasons].sort((a, b) => a.number - b.number)) {
    const appearancesByDriver = new Map<string, Set<number>>();
    for (const s of scores) {
      if (s.season_id !== season.id || exhibitionIds.has(s.subsession_id)) continue;
      if (!appearancesByDriver.has(s.driver_id)) appearancesByDriver.set(s.driver_id, new Set());
      appearancesByDriver.get(s.driver_id)!.add(s.subsession_id);
    }
    const candidates = new Set<string>();
    for (const driverId of appearancesByDriver.keys()) {
      if (!crossedThresholdSoFar.has(driverId)) candidates.add(driverId);
    }
    candidatesBySeasonId.set(season.id, candidates);
    for (const [driverId, subsessionIds] of appearancesByDriver) {
      if (subsessionIds.size >= 3) crossedThresholdSoFar.add(driverId);
    }
  }
  return candidatesBySeasonId;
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

  const rookieCandidatesBySeasonId = rookieCandidatesBySeason(championshipSeasons, bulkScores, exhibitionIds);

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

      // Rookie of the Season — highest season points (with drops, matching the real standings) among
      // drivers still rookie-eligible entering this season (see the pre-pass above). The standing's own
      // driver backs up the list, as the winner pick always credited every eligible standing.
      const rookieCandidates = rookieCandidatesBySeasonId.get(season.id) ?? new Set<string>();
      const rookieDrivers = new Map(driverById);
      for (const standing of overallStandings)
        if (!rookieDrivers.has(standing.driver.id)) rookieDrivers.set(standing.driver.id, standing.driver);
      const rookie = rankDriverValues(
        overallStandings
          .filter((standing) => rookieCandidates.has(standing.driver.id))
          .map((standing) => [standing.driver.id, standing.totalPoints] as const),
        rookieDrivers,
        'max',
      );

      // Sublime Finesse and Consistency need 50% of the season's rounds attended (by appearances), so one
      // great race can't win them.
      const maxAppearances = roundsRun(overallContext.overallScores);
      const appearancesByDriverId = new Map(overallStandings.map((s) => [s.driver.id, s.appearances]));
      const attends = (driverId: string) =>
        passesAttendanceGate(appearancesByDriverId.get(driverId) ?? 0, maxAppearances);
      const fromExtended = (valueOf: (s: DriverSeasonExtendedStats) => number | null, gate?: typeof attends) =>
        rankDriverValues(extendedValues(extendedStats, valueOf, gate), driverById, 'max');

      // Speed Demon counts races with the single fastest lap of the whole field (every class together).
      // Dominator/Defender: biggest/smallest class-winning margin of a single race; ties can span races.
      // Endurance/Sprint Specialist: class-blind points from one round type, no drop weeks at all.
      const marginObservations = computeMarginObservations(overallContext, (id) => driverById.has(id));
      const specialist = specialistPoints(overallContext);
      const rankings: SeasonAwardRankings = {
        rookie,
        sublimeFinesse: fromExtended((s) => s.cornersPerIncident, attends),
        leader: fromExtended((s) => s.lapsLed),
        ironman: fromExtended((s) => s.distanceKm),
        consistency: rankDriverValues(
          [...averageFinish(overallContext.overallScores, 'position')].filter(([id]) => attends(id)),
          driverById,
          'min',
        ),
        bonusFeature: fromExtended((s) => s.bonusPoints),
        nakedAggression: fromExtended((s) => s.netPositionsChange),
        speedDemon: rankDriverValues(fastestLapCounts(overallContext), driverById, 'max'),
        dominator: rankMarginObservations(marginObservations, driverById, 'max'),
        defender: rankMarginObservations(marginObservations, driverById, 'min'),
        enduranceSpecialist: rankDriverValues(specialist.endurance, driverById, 'max'),
        sprintSpecialist: rankDriverValues(specialist.sprint, driverById, 'max'),
      };
      const ironmanMaxPossibleKm = computeMaxPossibleDistanceKm(overallContext, circuits, layouts, roundLayouts);
      const ironmanBest = rankingWinner(rankings.ironman);

      const awards: SeasonAwards = {
        season,
        rankings,
        ironmanMaxPossibleKm,
        rookieOfTheSeason: rankingWinner(rankings.rookie),
        sublimeFinesse: rankingWinner(rankings.sublimeFinesse),
        leader: rankingWinner(rankings.leader),
        ironman: ironmanBest ? { ...ironmanBest, maxPossibleKm: ironmanMaxPossibleKm } : null,
        consistency: rankingWinner(rankings.consistency),
        bonusFeature: rankingWinner(rankings.bonusFeature),
        nakedAggression: rankingWinner(rankings.nakedAggression),
        speedDemon: rankingWinner(rankings.speedDemon),
        dominator: marginWinner(rankings.dominator),
        defender: marginWinner(rankings.defender),
        enduranceSpecialist: rankingWinner(rankings.enduranceSpecialist),
        sprintSpecialist: rankingWinner(rankings.sprintSpecialist),
      };
      return awards;
    }),
  );

  return perSeason.filter((r): r is SeasonAwards => r !== null);
}
