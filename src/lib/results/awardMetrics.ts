/**
 * The per-category season calculations the awards page and the homepage Season Leaders card share (D3), so
 * the two can never drift: possible distance, specialist round types, fastest-lap counts, class-winning
 * margins, the attendance gate and the value text. All pure; the callers do the reads.
 */
import type { Circuit, CircuitLayout } from '../db/circuits';
import { resolveLayout } from './layouts';
import { displayTrackName } from '../versionTags';
import { penalisedGaps, timePenaltiesByRaceDriver, type LeaderLap } from './raceDisplay';
import { resultKey, type CuratedRaceResultRow, type RawLapStatsRow, type ScoreRow } from './rows';
import type { SeasonOverallContext } from './seasonContext';

export { AWARD_CATEGORIES, type AwardCategory } from '../awardCategories';
import type { AwardCategory } from '../awardCategories';

interface RowLookup {
  raw: CuratedRaceResultRow | undefined;
  lap: RawLapStatsRow | undefined;
}
// Per context, per score row: Season Leaders runs the same rows through these helpers once per class, and
// the string-keyed lookups were most of its CPU time.
const rowLookups = new WeakMap<SeasonOverallContext, WeakMap<ScoreRow, RowLookup>>();

/** A score row's raw result and lap stats in this context (the same lookups as before, done once). */
export function rowLookup(ctx: SeasonOverallContext, s: ScoreRow): RowLookup {
  let byRow = rowLookups.get(ctx);
  if (!byRow) rowLookups.set(ctx, (byRow = new WeakMap()));
  let hit = byRow.get(s);
  if (!hit) {
    const custId = ctx.custIdByDriverId.get(s.driver_id);
    const key = custId != null ? resultKey(s.subsession_id, s.race_number, custId) : null;
    hit = {
      raw: key ? ctx.rawByKey.get(key) : undefined,
      lap: key ? ctx.lapStatsByKey.get(key) : undefined,
    };
    byRow.set(s, hit);
  }
  return hit;
}

/** Fixed decimals, trailing zeros trimmed: 12.50 -> "12.5", 3.00 -> "3". */
export function trimNum(n: number, maxDecimals: number): string {
  const s = n.toFixed(maxDecimals);
  return s.includes('.') ? s.replace(/\.?0+$/, '').replace(/\.$/, '') : s;
}

/** Whole number with its sign: +18, 0, -3. */
export function signedNum(n: number): string {
  const rounded = Math.round(n);
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

/**
 * The value text of one award value, in the awards page's units (BR7.13). Ironman adds the possible
 * distance when it is known; margins are ten-thousandths of a second.
 */
export function awardValueText(category: AwardCategory, value: number, possibleKm?: number | null): string {
  switch (category) {
    case 'rookie':
    case 'enduranceSpecialist':
    case 'sprintSpecialist':
      return `${trimNum(value, 1)} pts`;
    case 'sublimeFinesse':
      return `${trimNum(value, 1)} corners/incident`;
    case 'leader':
      return `${trimNum(value, 0)} laps led`;
    case 'ironman':
      return possibleKm != null
        ? `${trimNum(value, 1)} km of ${trimNum(possibleKm, 1)} km`
        : `${trimNum(value, 1)} km`;
    case 'consistency':
      return `${trimNum(value, 2)} avg finish`;
    case 'bonusFeature':
      return `${trimNum(value, 1)} bonus pts`;
    case 'nakedAggression':
      return `${signedNum(value)} net positions`;
    case 'speedDemon':
      return `${value} fastest lap${value === 1 ? '' : 's'}`;
    case 'dominator':
    case 'defender':
      return `${(value / 10000).toFixed(3)}s margin`;
  }
}

/**
 * The value text on the homepage Season Leaders card, whose value column is narrow: the awards page's text
 * except Sublime Finesse as "191.4 CPI" (corners per incident) and Ironman as "1827.3/1835.3km".
 */
export function leaderValueText(category: AwardCategory, value: number, possibleKm?: number | null): string {
  if (category === 'sublimeFinesse') return `${trimNum(value, 1)} CPI`;
  if (category === 'ironman' && possibleKm != null) return `${trimNum(value, 1)}/${trimNum(possibleKm, 1)}km`;
  return awardValueText(category, value, possibleKm);
}

/** The attendance gate (Sublime Finesse, Consistency): appearances x 2 >= rounds run so far. */
export function passesAttendanceGate(appearances: number, roundsRun: number): boolean {
  return roundsRun > 0 && appearances * 2 >= roundsRun;
}

/**
 * Average finishing position per driver over non-DSQ races with a position (Consistency, BR7.8): the
 * overall position, or the class position for a class list. Lower is better.
 */
export function averageFinish(
  scores: readonly ScoreRow[],
  field: 'position' | 'class_position',
): Map<string, number> {
  const accum = new Map<string, { sum: number; count: number }>();
  for (const s of scores) {
    if (s.dsq) continue;
    const position = s[field];
    if (position === null) continue;
    const a = accum.get(s.driver_id) ?? { sum: 0, count: 0 };
    a.sum += position;
    a.count += 1;
    accum.set(s.driver_id, a);
  }
  return new Map([...accum].map(([driverId, a]) => [driverId, a.sum / a.count]));
}

/** Distinct rounds in these scores: "rounds run" for the attendance gate. */
export function roundsRun(scores: readonly ScoreRow[]): number {
  return new Set(scores.map((s) => s.subsession_id)).size;
}

/**
 * Per race, the most laps any entrant in `scores` completed times the layout length, summed: Ironman's
 * possible distance. `scores` defaults to the whole field; a class list passes that class's rows (BR7.5).
 */
export function computeMaxPossibleDistanceKm(
  overallContext: SeasonOverallContext,
  circuits: Circuit[],
  layouts: CircuitLayout[],
  roundLayouts: Map<number, string | null>,
  scores: readonly ScoreRow[] = overallContext.overallScores,
  lengths: ReadonlyMap<number, number | null> = roundLengthsKm(
    overallContext,
    circuits,
    layouts,
    roundLayouts,
  ),
): number {
  // Keyed by subsession then race number, so no string is built per row.
  const maxLapsByRace = new Map<number, Map<number, number>>();
  for (const s of scores) {
    const laps = rowLookup(overallContext, s).raw?.laps_complete ?? 0;
    let races = maxLapsByRace.get(s.subsession_id);
    if (!races) maxLapsByRace.set(s.subsession_id, (races = new Map()));
    if (laps > (races.get(s.race_number) ?? 0)) races.set(s.race_number, laps);
  }
  let total = 0;
  for (const [subsessionId, races] of maxLapsByRace) {
    const lengthKm = lengths.get(subsessionId);
    if (!lengthKm) continue;
    for (const maxLaps of races.values()) total += maxLaps * lengthKm;
  }
  return total;
}

/** Each round's layout length in km (null when no layout resolves), worked out once per season. */
export function roundLengthsKm(
  overallContext: SeasonOverallContext,
  circuits: Circuit[],
  layouts: CircuitLayout[],
  roundLayouts: Map<number, string | null>,
): Map<number, number | null> {
  const out = new Map<number, number | null>();
  for (const r of overallContext.seasonRounds) {
    if (!r.track_name) continue;
    const layout = resolveLayout(r.track_name, roundLayouts.get(r.subsession_id) ?? null, circuits, layouts);
    out.set(r.subsession_id, layout?.length_km ?? null);
  }
  return out;
}

/** subsession -> the race numbers it ran, for classifying special-event rounds. */
export function raceNumbersBySubsession(scores: readonly ScoreRow[]): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const s of scores) {
    if (!out.has(s.subsession_id)) out.set(s.subsession_id, new Set());
    out.get(s.subsession_id)!.add(s.race_number);
  }
  return out;
}

/**
 * A round's Endurance/Sprint Specialist type: its `curated_rounds.format`, or for a special-event round, one
 * race = endurance and more = sprint (Logan's rule).
 */
export function classifyRoundForSpecialistAwards(
  subsessionId: number,
  overallContext: SeasonOverallContext,
  raceNumbers: Map<number, Set<number>>,
): 'endurance' | 'sprint' {
  const explicit = overallContext.formatBySubsession.get(subsessionId);
  if (explicit === 'endurance' || explicit === 'sprint') return explicit;
  const raceCount = raceNumbers.get(subsessionId)?.size ?? 1;
  return raceCount > 1 ? 'sprint' : 'endurance';
}

/**
 * Endurance and Sprint Specialist points: class-blind overall_total per round type, no drop weeks (BR7.10).
 * The round type is decided from the whole field's races, whatever `scores` is limited to.
 */
export function specialistPoints(
  overallContext: SeasonOverallContext,
  scores: readonly ScoreRow[] = overallContext.overallScores,
): { endurance: Map<string, number>; sprint: Map<string, number> } {
  const raceNumbers = raceNumbersBySubsession(overallContext.overallScores);
  const endurance = new Map<string, number>();
  const sprint = new Map<string, number>();
  for (const s of scores) {
    const bucket =
      classifyRoundForSpecialistAwards(s.subsession_id, overallContext, raceNumbers) === 'endurance'
        ? endurance
        : sprint;
    bucket.set(s.driver_id, (bucket.get(s.driver_id) ?? 0) + s.overall_total);
  }
  return { endurance, sprint };
}

/**
 * Speed Demon: per race, credit every driver tied on the best lap (DSQ excluded). `byClass` groups each race
 * by class, so a class list counts fastest laps among that class's entrants (BR7.6).
 */
export function fastestLapCounts(
  overallContext: SeasonOverallContext,
  scores: readonly ScoreRow[] = overallContext.overallScores,
  byClass = false,
): Map<string, number> {
  // A numeric race (and class) key, so no string is built per row; race numbers stay below 100.
  const groups = new Map<number, ScoreRow[]>();
  for (const s of scores) {
    const race = s.subsession_id * 100 + s.race_number;
    const key = byClass ? race * 1000 + (s.class_id ?? 0) : race;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = []));
    group.push(s);
  }
  const counts = new Map<string, number>();
  for (const group of groups.values()) {
    let bestTime: number | null = null;
    let bestDriverIds: string[] = [];
    for (const s of group) {
      if (s.dsq) continue;
      const t = rowLookup(overallContext, s).lap?.best_lap_ten_thousandths ?? null;
      if (t === null) continue;
      if (bestTime === null || t < bestTime) {
        bestTime = t;
        bestDriverIds = [s.driver_id];
      } else if (t === bestTime) {
        bestDriverIds.push(s.driver_id);
      }
    }
    for (const driverId of bestDriverIds) counts.set(driverId, (counts.get(driverId) ?? 0) + 1);
  }
  return counts;
}

/** One class-winning margin of one race (Dominator, Defender), in ten-thousandths of a second. */
export interface MarginObservation {
  driverId: string;
  classId: number;
  margin: number;
  subsessionId: number;
  raceNumber: number;
  trackName: string;
}

/**
 * Every race's class-winning margin. When a penalty touched the class in that race, the gaps include time
 * penalties re-zeroed to the new winner, as on the results page (raceDisplay.ts). A race with fewer than two
 * classified finishers in the class, or no usable time gap, gives no observation. Winners `keepDriver`
 * rejects (AI entrants, unknown drivers) are dropped.
 */
export function computeMarginObservations(
  overallContext: SeasonOverallContext,
  keepDriver: (driverId: string) => boolean,
): MarginObservation[] {
  const classRaceGroups = new Map<string, ScoreRow[]>();
  for (const s of overallContext.overallScores) {
    const key = `${s.subsession_id}:${s.race_number}:${s.class_id}`;
    if (!classRaceGroups.has(key)) classRaceGroups.set(key, []);
    classRaceGroups.get(key)!.push(s);
  }
  // Shown on public award labels only, so without the [Legacy]/[Retired] tag.
  const trackNameBySubsession = new Map(
    overallContext.seasonRounds.map((r) => [r.subsession_id, displayTrackName(r.track_name)]),
  );
  // The race's on-track leader (finish_position 1), the reference laps down are counted from.
  const leaderByRace = new Map<string, LeaderLap>();
  for (const raw of overallContext.rawByKey.values()) {
    if (raw.finish_position !== 1) continue;
    leaderByRace.set(`${raw.subsession_id}:${raw.race_number}`, {
      lapsComplete: raw.laps_complete,
      averageLapTenThousandths:
        overallContext.lapStatsByKey.get(resultKey(raw.subsession_id, raw.race_number, raw.cust_id))
          ?.average_lap_ten_thousandths ?? null,
    });
  }
  // subsession -> race:driver -> effective time penalty, from the penalties this reader may see.
  const penaltiesBySubsession = new Map<number, Map<string, number>>();
  const penaltyListBySubsession = new Map<number, typeof overallContext.penalties>();
  for (const p of overallContext.penalties) {
    if (!penaltyListBySubsession.has(p.subsession_id)) penaltyListBySubsession.set(p.subsession_id, []);
    penaltyListBySubsession.get(p.subsession_id)!.push(p);
  }
  for (const [id, list] of penaltyListBySubsession)
    penaltiesBySubsession.set(id, timePenaltiesByRaceDriver(list));

  const observations: MarginObservation[] = [];
  for (const [key, group] of classRaceGroups) {
    const [subsessionIdStr, raceNumberStr, classIdStr] = key.split(':');
    const subsessionId = Number(subsessionIdStr);
    const raceNumber = Number(raceNumberStr);

    const field = group
      .filter((s) => !s.dsq)
      .map((s) => {
        const { raw, lap: lapStatsRow } = rowLookup(overallContext, s);
        return {
          id: s.driver_id,
          position: raw?.adjusted_position ?? raw?.finish_position ?? null,
          intervalTenThousandths: raw?.interval_ten_thousandths ?? null,
          lapsComplete: raw?.laps_complete ?? null,
          averageLapTenThousandths: lapStatsRow?.average_lap_ten_thousandths ?? null,
        };
      })
      .filter((r) => r.position !== null);
    if (field.length < 2) continue;

    const racePenalties = penaltiesBySubsession.get(subsessionId) ?? new Map<string, number>();
    const penaltyOf = (id: string) => racePenalties.get(`${raceNumber}:${id}`);
    const touched = field.some((r) => penaltyOf(r.id) !== undefined);

    let p1DriverId: string | null = null;
    let margin: number | null = null;

    if (touched) {
      const gaps = penalisedGaps(
        field,
        (id) => (penaltyOf(id) ?? 0) * 10000,
        leaderByRace.get(`${subsessionId}:${raceNumber}`) ?? {
          lapsComplete: null,
          averageLapTenThousandths: null,
        },
      );
      // Only the lead-lap group has a real, comparable time gap; the class winner reads exactly 0 after
      // re-zeroing.
      const leadLap = [...gaps.entries()]
        .filter(([, g]) => g.lapsDown === 0 && g.gapTenThousandths !== null)
        .sort((a, b) => (a[1].gapTenThousandths as number) - (b[1].gapTenThousandths as number));
      if (leadLap.length >= 2) {
        const [[id1, g1], [, g2]] = leadLap;
        p1DriverId = id1;
        margin = (g2.gapTenThousandths as number) - (g1.gapTenThousandths as number);
      }
    } else {
      const ranked = [...field].sort((a, b) => (a.position as number) - (b.position as number));
      const [rp1, rp2] = ranked;
      // Only a real, usable time gap for both (a negative interval means "a lap or more down," not a real
      // gap) counts as a margin here; anything else is skipped rather than guessed at.
      if (
        rp1.intervalTenThousandths !== null &&
        rp2.intervalTenThousandths !== null &&
        rp1.intervalTenThousandths >= 0 &&
        rp2.intervalTenThousandths >= 0
      ) {
        const m = rp2.intervalTenThousandths - rp1.intervalTenThousandths;
        if (m >= 0) {
          p1DriverId = rp1.id;
          margin = m;
        }
      }
    }

    if (p1DriverId === null || margin === null || margin < 0 || !keepDriver(p1DriverId)) continue;
    observations.push({
      driverId: p1DriverId,
      classId: Number(classIdStr),
      margin,
      subsessionId,
      raceNumber,
      trackName: trackNameBySubsession.get(subsessionId) ?? 'Unknown',
    });
  }
  return observations;
}
