/**
 * The numbers behind the Driver Consistency box plots: which laps count, each driver's quartiles and whiskers,
 * the row order and the time axis. Display only; pure. Times are ten-thousandths of a second.
 */
import { LAP_FLAG, type DriverLaps } from './types';

/** A car-contact lap this far off the driver's best is not used (the owner's rule). */
export const CONTACT_LIMIT = 50_000;
/** Fewer used laps than this draw dots only: a box of four laps says nothing. */
export const MIN_BOX_LAPS = 5;
/** Whiskers reach the furthest lap within this many box widths of the box. */
const WHISKER = 1.5;
/** The axis ends this far past the 90th percentile of the upper whiskers. */
const EDGE_ROOM = 15_000;
/** Room to the left of the fastest lap. */
const START_ROOM = 3_000;

export type ConsistencyOrder = 'finish' | 'consistent' | 'median';
export const CONSISTENCY_ORDERS: readonly ConsistencyOrder[] = ['finish', 'consistent', 'median'];

export interface UsedLap {
  /** 1-based lap number. */
  lap: number;
  time: number;
}

export interface LapBox {
  q1: number;
  median: number;
  q3: number;
  /** q3 - q1: smaller is more consistent. */
  spread: number;
  /** Whisker ends. */
  low: number;
  high: number;
}

export interface LapStats {
  laps: UsedLap[];
  fastest: number;
  slowest: number;
  /** Null with fewer than MIN_BOX_LAPS laps. */
  box: LapBox | null;
}

export interface ConsistencyRow {
  finish: number;
  stats: LapStats;
}

/**
 * The laps that count: timed and valid, without lap 1, in laps and out laps, and without car-contact laps 5 s or
 * more off the driver's best valid lap of the race. Slow laps without that flag stay in.
 */
export function usableLaps(driver: Pick<DriverLaps, 'lap_times' | 'flags'>): UsedLap[] {
  const valid = driver.lap_times
    .map((time, i) => ({ lap: i + 1, time, flags: driver.flags[i] ?? 0 }))
    .filter((l) => l.time > 0 && (l.flags & LAP_FLAG.invalid) === 0);
  const best = valid.reduce((min, l) => Math.min(min, l.time), Infinity);
  return valid
    .filter((l) => l.lap > 1 && (l.flags & LAP_FLAG.pitted) === 0)
    .filter((l) => (l.flags & LAP_FLAG.carContact) === 0 || l.time - best < CONTACT_LIMIT)
    .map(({ lap, time }) => ({ lap, time }));
}

/** The value at share p of a sorted list, between two values by linear interpolation. */
export function quantile(sorted: readonly number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const below = Math.floor(at);
  return sorted[below] + (sorted[Math.ceil(at)] - sorted[below]) * (at - below);
}

/** A driver's numbers, or null when no lap counts. */
export function lapStats(driver: Pick<DriverLaps, 'lap_times' | 'flags'>): LapStats | null {
  const laps = usableLaps(driver);
  if (laps.length === 0) return null;
  const times = laps.map((l) => l.time).sort((a, b) => a - b);
  const stats: LapStats = { laps, fastest: times[0], slowest: times[times.length - 1], box: null };
  if (times.length < MIN_BOX_LAPS) return stats;
  const q1 = quantile(times, 0.25);
  const q3 = quantile(times, 0.75);
  const spread = q3 - q1;
  const inside = times.filter((t) => t >= q1 - WHISKER * spread && t <= q3 + WHISKER * spread);
  // With few laps the furthest lap in range can sit inside the box; the whisker then has no length.
  const low = Math.min(q1, inside[0] ?? q1);
  const high = Math.max(q3, inside[inside.length - 1] ?? q3);
  stats.box = { q1, median: quantile(times, 0.5), q3, spread, low, high };
  return stats;
}

/** Rows in the chosen order. Drivers without a box go last unless ordered by finish; ties go by finish. */
export function orderRows<T extends ConsistencyRow>(rows: readonly T[], order: ConsistencyOrder): T[] {
  const byFinish = (a: T, b: T) => a.finish - b.finish;
  if (order === 'finish') return [...rows].sort(byFinish);
  const key = order === 'consistent' ? 'spread' : 'median';
  return [...rows].sort((a, b) => {
    const boxA = a.stats.box;
    const boxB = b.stats.box;
    if (!boxA || !boxB) return Number(!boxA) - Number(!boxB) || byFinish(a, b);
    return boxA[key] - boxB[key] || byFinish(a, b);
  });
}

/**
 * The time axis for the rows shown. It ends 1.5 s past the 90th percentile of the upper whiskers, so one very slow
 * lap doesn't squash everyone else, or at the slowest lap when that comes sooner or nobody has a box.
 */
export function axisRange(rows: readonly ConsistencyRow[]): { start: number; end: number } {
  if (rows.length === 0) return { start: 0, end: 1 };
  const start = Math.min(...rows.map((r) => r.stats.fastest)) - START_ROOM;
  const slowest = Math.max(...rows.map((r) => r.stats.slowest));
  const whiskers = rows.flatMap((r) => (r.stats.box ? [r.stats.box.high] : [])).sort((a, b) => a - b);
  const end = whiskers.length > 0 ? Math.min(slowest, quantile(whiskers, 0.9) + EDGE_ROOM) : slowest;
  return { start, end };
}
