/**
 * The homepage Season Leaders card (D3, BR7.1 to BR7.13, BR9.1 to BR9.4): every driver ranked in each of
 * the twelve award categories for the current season so far, Overall and per class, using the awards page's
 * own calculations (awardMetrics.ts). computeSeasonLeaders is pure; loadSeasonLeaders does the reads.
 */
import type { SupabaseEnv } from '../db/client';
import {
  displayDriverName,
  getAllCircuitLayouts,
  getCircuits,
  type Circuit,
  type CircuitLayout,
} from '../db/circuits';
import type { Lookup } from '../db/lookups';
import type { ScoringRuleset, Season } from '../db/seasons';
import { getPriorVeteranDriverIds } from '../db/seasonLeaders';
import {
  averageFinish,
  computeMarginObservations,
  computeMaxPossibleDistanceKm,
  fastestLapCounts,
  leaderValueText,
  passesAttendanceGate,
  roundLengthsKm,
  roundsRun,
  rowLookup,
  specialistPoints,
} from './awardMetrics';
import {
  AWARD_CATEGORIES,
  LEADER_CLASSES,
  classesForCategory,
  type AwardCategory,
  type LeaderClass,
} from '../awardCategories';
import { getSeasonDriverExtendedStats, type DriverSeasonExtendedStats } from './extendedStats';
import { getPenaltiesForSubsessions } from '../db/penalties';
import { computeDisplayRoundNumbers, getRoundsWithLayoutsForSeasons } from './rounds';
import {
  getCuratedRaceResultsForSubsessions,
  getLapStatsForSubsessions,
  getRaceScoresForSeasonOverall,
  type DriverBasic,
  type ScoreRow,
} from './rows';
import { buildSeasonOverallContext, type SeasonOverallContext } from './seasonContext';
import { computeOverallSeasonStandings } from './standings';
import type { DriverSeasonStanding } from './standingsCore';

/** Lower is better for these; every other category ranks the largest value first. */
const ASCENDING = new Set<AwardCategory>(['consistency', 'defender']);
/** "Most" categories where 0 means the driver has none yet, so 0 is not a placing. */
const POSITIVE_ONLY = new Set<AwardCategory>(['leader', 'bonusFeature', 'ironman', 'speedDemon']);
const TOP = 5;
// One collator shared by every sort, rather than localeCompare's per-call setup.
const collator = new Intl.Collator('en');

export interface LeaderRow {
  driverId: string;
  /** Competition ranking: 1, 2, 2, 4 (BR7.11). */
  position: number;
  value: number;
  valueText: string;
  /** The row's class name, for the tag on Overall lists; null on class lists. */
  className: string | null;
  /** "R3 Race 2" on Dominator and Defender rows. */
  roundLabel: string | null;
}

export interface LeaderList {
  category: AwardCategory;
  leaderClass: LeaderClass;
  rows: LeaderRow[];
}

export interface SeasonLeadersInput {
  context: SeasonOverallContext;
  /** drivers_shown rows without AI entrants (BR9.1, BR9.2); results of anyone else are skipped. */
  drivers: readonly DriverBasic[];
  classes: readonly Lookup[];
  /** Overall standings with drop weeks: Rookie's value and each driver's appearances and class. */
  overallStandings: readonly DriverSeasonStanding[];
  /** Per-driver extended stats over the whole field and over each class's results only. */
  extendedStats: Record<LeaderClass, Map<string, DriverSeasonExtendedStats>>;
  priorVeterans: ReadonlySet<string>;
  excludedRoundIds: ReadonlySet<number>;
  circuits: Circuit[];
  layouts: CircuitLayout[];
  roundLayouts: Map<number, string | null>;
}

interface Candidate {
  driverId: string;
  value: number;
  className: string | null;
  roundLabel: string | null;
  /** Breaks a tie after the name, so margin rows have a stable order. */
  tieKey: string;
}

/** Top 5 with shared positions; every row tied at fifth is kept; ties read A to Z by name (BR7.11). */
export function rankTopFive(
  candidates: readonly Candidate[],
  ascending: boolean,
  nameOf: (driverId: string) => string,
): Omit<LeaderRow, 'valueText'>[] {
  const sorted = [...candidates].sort(
    (a, b) =>
      (ascending ? a.value - b.value : b.value - a.value) ||
      collator.compare(nameOf(a.driverId), nameOf(b.driverId)) ||
      a.tieKey.localeCompare(b.tieKey),
  );
  const out: Omit<LeaderRow, 'valueText'>[] = [];
  let position = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i === 0 || sorted[i].value !== sorted[i - 1].value) position = i + 1;
    if (position > TOP) break;
    const c = sorted[i];
    out.push({
      driverId: c.driverId,
      position,
      value: c.value,
      className: c.className,
      roundLabel: c.roundLabel,
    });
  }
  return out;
}

/** Class start (1 + same-class entrants who started ahead) minus class finish, summed per driver (BR7.7). */
function classNetPositions(
  context: SeasonOverallContext,
  classScores: readonly ScoreRow[],
): Map<string, number> {
  const starts = new Map<number, { driverId: string; start: number; finish: number | null }[]>();
  for (const s of classScores) {
    const raw = rowLookup(context, s).raw;
    if (raw?.starting_position == null) continue;
    const key = s.subsession_id * 100 + s.race_number;
    let entrants = starts.get(key);
    if (!entrants) starts.set(key, (entrants = []));
    entrants.push({ driverId: s.driver_id, start: raw.starting_position, finish: s.class_position });
  }
  const net = new Map<string, number>();
  for (const entrants of starts.values()) {
    for (const e of entrants) {
      if (e.finish === null) continue;
      const classStart = 1 + entrants.filter((o) => o.start < e.start).length;
      net.set(e.driverId, (net.get(e.driverId) ?? 0) + (classStart - e.finish));
    }
  }
  return net;
}

/** Each driver's distinct rounds in these scores. */
function appearancesIn(scores: readonly ScoreRow[]): Map<string, number> {
  const rounds = new Map<string, Set<number>>();
  for (const s of scores) {
    if (!rounds.has(s.driver_id)) rounds.set(s.driver_id, new Set());
    rounds.get(s.driver_id)!.add(s.subsession_id);
  }
  return new Map([...rounds].map(([id, set]) => [id, set.size]));
}

/** A context limited to one class's results, for the per-class variants. */
export function classContext(context: SeasonOverallContext, classId: number): SeasonOverallContext {
  return { ...context, overallScores: context.overallScores.filter((s) => s.class_id === classId) };
}

/** All 34 lists for one season (twelve categories x three classes, less Leader for Gamma and Delta). */
export function computeSeasonLeaders(input: SeasonLeadersInput): LeaderList[] {
  const { context, overallStandings } = input;
  const driverById = new Map(input.drivers.map((d) => [d.id, d]));
  const known = (id: string) => driverById.has(id);
  // Names are compared on every tie in 34 sorts: work each out once.
  const names = new Map(input.drivers.map((d) => [d.id, displayDriverName(d.name)]));
  const nameOf = (id: string) => names.get(id) ?? '';
  const classNameById = new Map(input.classes.map((c) => [c.id, c.name]));
  const classIdOf = (name: string) => input.classes.find((c) => c.name.toLowerCase() === name)?.id;

  const standingByDriver = new Map(overallStandings.map((s) => [s.driver.id, s]));
  const overallTag = (driverId: string) => {
    const classId = standingByDriver.get(driverId)?.classId;
    return classId != null ? (classNameById.get(classId) ?? null) : null;
  };
  const seasonRounds = roundsRun(context.overallScores);
  const roundNumbers = computeDisplayRoundNumbers(
    context.seasonRounds,
    new Set(input.excludedRoundIds),
    new Set<number>(),
  );
  const margins = computeMarginObservations(context, known);
  const lengths = roundLengthsKm(context, input.circuits, input.layouts, input.roundLayouts);

  const lists: LeaderList[] = [];
  for (const leaderClass of LEADER_CLASSES) {
    const classId = leaderClass === 'overall' ? undefined : classIdOf(leaderClass);
    if (leaderClass !== 'overall' && classId === undefined) {
      // The season has no such class on file: every list for it is empty.
      for (const category of AWARD_CATEGORIES)
        if (classesForCategory(category).includes(leaderClass))
          lists.push({ category, leaderClass, rows: [] });
      continue;
    }
    const isOverall = classId === undefined;
    const scores = isOverall
      ? context.overallScores
      : context.overallScores.filter((s) => s.class_id === classId);
    const ext = input.extendedStats[leaderClass];
    const tag = (driverId: string) => (isOverall ? overallTag(driverId) : null);
    const appearances = isOverall
      ? new Map(overallStandings.map((s) => [s.driver.id, s.appearances]))
      : appearancesIn(scores);
    const attends = (driverId: string) => passesAttendanceGate(appearances.get(driverId) ?? 0, seasonRounds);
    const inField = new Set(scores.map((s) => s.driver_id));
    const possibleKm = computeMaxPossibleDistanceKm(
      context,
      input.circuits,
      input.layouts,
      input.roundLayouts,
      scores,
      lengths,
    );

    const fromMap = (values: Map<string, number>, gate?: (id: string) => boolean): Candidate[] =>
      [...values]
        .filter(([id]) => known(id) && inField.has(id) && (!gate || gate(id)))
        .map(([driverId, value]) => ({
          driverId,
          value,
          className: tag(driverId),
          roundLabel: null,
          tieKey: '',
        }));
    const fromExtended = (
      valueOf: (s: DriverSeasonExtendedStats) => number | null,
      gate?: (id: string) => boolean,
    ) =>
      fromMap(
        new Map(
          [...ext].flatMap(([id, s]) => {
            const v = valueOf(s);
            return v === null ? [] : [[id, v] as const];
          }),
        ),
        gate,
      );
    const marginCandidates = (): Candidate[] =>
      margins
        .filter((m) => isOverall || m.classId === classId)
        .map((m) => {
          const round = roundNumbers.get(m.subsessionId);
          return {
            driverId: m.driverId,
            value: m.margin,
            className: isOverall ? (classNameById.get(m.classId) ?? null) : null,
            roundLabel: `${round != null ? `R${round} ` : ''}Race ${m.raceNumber}`,
            tieKey: `${m.subsessionId}:${m.raceNumber}`,
          };
        });
    const specialist = specialistPoints(context, scores);

    const candidatesFor: Record<AwardCategory, () => Candidate[]> = {
      rookie: () =>
        fromMap(
          new Map(overallStandings.map((s) => [s.driver.id, s.totalPoints])),
          (id) => !input.priorVeterans.has(id),
        ),
      sublimeFinesse: () => fromExtended((s) => s.cornersPerIncident, attends),
      leader: () => fromExtended((s) => s.lapsLed),
      ironman: () => fromExtended((s) => s.distanceKm),
      consistency: () => fromMap(averageFinish(scores, isOverall ? 'position' : 'class_position'), attends),
      bonusFeature: () => fromExtended((s) => s.bonusPoints),
      nakedAggression: () =>
        isOverall ? fromExtended((s) => s.netPositionsChange) : fromMap(classNetPositions(context, scores)),
      speedDemon: () => fromMap(fastestLapCounts(context, scores, !isOverall)),
      dominator: marginCandidates,
      defender: marginCandidates,
      enduranceSpecialist: () => fromMap(specialist.endurance),
      sprintSpecialist: () => fromMap(specialist.sprint),
    };

    for (const category of AWARD_CATEGORIES) {
      if (!classesForCategory(category).includes(leaderClass)) continue;
      let candidates = candidatesFor[category]();
      if (POSITIVE_ONLY.has(category)) candidates = candidates.filter((c) => c.value > 0);
      const ranked = rankTopFive(candidates, ASCENDING.has(category), nameOf);
      lists.push({
        category,
        leaderClass,
        rows: ranked.map((r) => ({
          ...r,
          valueText: leaderValueText(category, r.value, category === 'ironman' ? possibleKm : undefined),
        })),
      });
    }
  }
  return lists;
}

/** What the standings card already read, reused here (BR9.3). */
export interface SeasonLeadersRefs {
  season: Season;
  drivers: DriverBasic[];
  classes: Lookup[];
  excludedIds: Set<number>;
  rulesets: ScoringRuleset[];
  /** The Standings card's full Overall table, when it has one: Rookie's values without recomputing. */
  overallStandings?: DriverSeasonStanding[];
}

export type SeasonLeadersResult =
  { status: 'ok'; lists: LeaderList[] } | { status: 'no-results' } | { status: 'unavailable' };

/** Extended stats over the whole field and over each class's results only. */
export async function extendedStatsByClass(
  env: SupabaseEnv,
  refs: Pick<SeasonLeadersRefs, 'season' | 'drivers' | 'classes' | 'excludedIds'>,
  context: SeasonOverallContext,
  circuits: Circuit[],
  layouts: CircuitLayout[],
  roundLayouts: Map<number, string | null>,
): Promise<Record<LeaderClass, Map<string, DriverSeasonExtendedStats>>> {
  const statsFor = (ctx: SeasonOverallContext) =>
    getSeasonDriverExtendedStats(
      env,
      refs.season,
      refs.excludedIds,
      refs.drivers,
      ctx,
      circuits,
      layouts,
      roundLayouts,
    );
  const forClass = (name: string) => {
    const id = refs.classes.find((c) => c.name.toLowerCase() === name)?.id;
    return id === undefined ? Promise.resolve(new Map()) : statsFor(classContext(context, id));
  };
  const [overall, gamma, delta] = await Promise.all([
    statsFor(context),
    forClass('gamma'),
    forClass('delta'),
  ]);
  return { overall, gamma, delta };
}

/**
 * The current season's context, as getSeasonOverallContext builds it, but taking the rounds from the
 * memoized rounds-with-layouts read the stored standings path already made: that read also gives each
 * round's layout, so the card adds no rounds or layouts read of its own (the 50-subrequest budget, BR9.3).
 */
async function loadSeasonContext(
  env: SupabaseEnv,
  refs: Pick<SeasonLeadersRefs, 'season' | 'excludedIds' | 'drivers'>,
): Promise<{ context: SeasonOverallContext; roundLayouts: Map<number, string | null> }> {
  const scores = await getRaceScoresForSeasonOverall(env, refs.season.id);
  const subsessionIds = [
    ...new Set(scores.filter((s) => !refs.excludedIds.has(s.subsession_id)).map((s) => s.subsession_id)),
  ];
  const [rawResults, penalties, rounds, lapStats] = await Promise.all([
    getCuratedRaceResultsForSubsessions(env, subsessionIds),
    getPenaltiesForSubsessions(env, subsessionIds),
    getRoundsWithLayoutsForSeasons(env, [refs.season.id]),
    getLapStatsForSubsessions(env, subsessionIds),
  ]);
  return {
    context: buildSeasonOverallContext(
      refs.excludedIds,
      refs.drivers,
      scores,
      rawResults,
      penalties,
      rounds,
      lapStats,
    ),
    roundLayouts: new Map(rounds.map((r) => [r.subsession_id, r.layout])),
  };
}

/**
 * Reads the current season's results and computes the lists. Reads only this season plus the prior veterans
 * function (BR9.3); a failed read gives the unavailable state, never an error for the page (BR9.4).
 */
export async function loadSeasonLeaders(
  env: SupabaseEnv,
  refs: SeasonLeadersRefs,
): Promise<SeasonLeadersResult> {
  try {
    const [{ context, roundLayouts }, circuits, layouts, priorVeterans] = await Promise.all([
      loadSeasonContext(env, refs),
      // As on the awards page, missing layouts only blank the distance and corners figures.
      getCircuits(env).catch((err) => {
        console.error('Failed to fetch circuits for Season Leaders; distance and corners omitted:', err);
        return [] as Circuit[];
      }),
      getAllCircuitLayouts(env).catch((err) => {
        console.error(
          'Failed to fetch circuit layouts for Season Leaders; distance and corners omitted:',
          err,
        );
        return [] as CircuitLayout[];
      }),
      getPriorVeteranDriverIds(env, refs.season.id),
    ]);
    if (context.overallScores.length === 0) return { status: 'no-results' };
    const [overallStandings, extendedStats] = await Promise.all([
      refs.overallStandings
        ? Promise.resolve(refs.overallStandings)
        : computeOverallSeasonStandings(
            env,
            refs.season,
            refs.drivers,
            refs.excludedIds,
            context,
            refs.rulesets,
          ),
      extendedStatsByClass(env, refs, context, circuits, layouts, roundLayouts),
    ]);
    const lists = computeSeasonLeaders({
      context,
      drivers: refs.drivers,
      classes: refs.classes,
      overallStandings,
      extendedStats,
      priorVeterans,
      excludedRoundIds: refs.excludedIds,
      circuits,
      layouts,
      roundLayouts,
    });
    return { status: 'ok', lists };
  } catch (err) {
    console.error('Failed to load Season Leaders:', err);
    return { status: 'unavailable' };
  }
}
