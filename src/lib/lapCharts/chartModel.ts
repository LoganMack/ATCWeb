/**
 * Positions, gaps and clipped lap times from a stored record (BR2.1, BR2.2, BR2.5). Display only: the
 * official results table stays authoritative and nothing here feeds scoring (BR2.4). Pure, so the client
 * script and the tests share it. Times are ten-thousandths of a second.
 */
import { pitInLaps } from './parse';
import { LAP_FLAG, type DriverLaps } from './types';

/** Over this gap, or a lap down, a driver is drawn in the "+60 s / lapped" band (BR2.2). */
export const GAP_BAND = 600_000;
/** Lap times above this share of the driver's best are clipped (BR2.5). */
export const CLIP_RATIO = 1.07;

export interface GapPoint {
  /** Gap to the reference leader; null when the driver did not complete the lap. */
  gap: number | null;
  /** True when the point belongs in the bottom band. */
  band: boolean;
}

export interface LapTimePoint {
  lap: number;
  time: number;
  /** min(time, 1.07 x best); null for a lap without a time. */
  display: number | null;
  clipped: boolean;
}

export type LapKind = 'best' | 'pit' | 'contact' | 'off' | 'normal' | 'none';

export interface StripBar extends LapTimePoint {
  kind: LapKind;
  /** 0..1, taller meaning faster relative to the driver's best. */
  height: number;
}

export interface DriverSeries {
  cust_id: number;
  car_number: string | null;
  /** Position at the end of lap 0..n (lap 0 is the start order); null when the lap was not completed. */
  positions: (number | null)[];
  gaps: GapPoint[];
  lapTimes: LapTimePoint[];
  pitLaps: number[];
  best: number | null;
}

export interface ChartModel {
  lapCount: number;
  series: DriverSeries[];
}

export interface ChartOptions {
  /** When set, only these drivers are drawn and ranked (the class view). */
  onlyCustIds?: ReadonlySet<number> | null;
  /** Stored starting positions, to break lap 0 ties (BR2.1). */
  startPositions?: ReadonlyMap<number, number> | null;
}

/** Keeps the drivers of the class shown, in their record order. */
export function filterDrivers(drivers: DriverLaps[], only?: ReadonlySet<number> | null): DriverLaps[] {
  return only ? drivers.filter((d) => only.has(d.cust_id)) : drivers;
}

/** Position of every driver at the end of each lap (BR2.1). */
export function positionsByLap(
  drivers: DriverLaps[],
  startPositions?: ReadonlyMap<number, number> | null,
): Map<number, (number | null)[]> {
  const lapCount = drivers.reduce((m, d) => Math.max(m, d.crossings.length - 1), 0);
  const result = new Map<number, (number | null)[]>(drivers.map((d) => [d.cust_id, new Array(lapCount + 1).fill(null)]));
  const fileOrder = new Map(drivers.map((d, i) => [d.cust_id, i]));
  for (let lap = 0; lap <= lapCount; lap++) {
    const onLap = drivers.filter((d) => d.crossings.length > lap);
    onLap.sort((a, b) => {
      const diff = a.crossings[lap] - b.crossings[lap];
      if (diff !== 0) return diff;
      if (lap === 0) {
        const sa = startPositions?.get(a.cust_id);
        const sb = startPositions?.get(b.cust_id);
        if (sa != null && sb != null && sa !== sb) return sa - sb;
      }
      return (fileOrder.get(a.cust_id) ?? 0) - (fileOrder.get(b.cust_id) ?? 0);
    });
    onLap.forEach((d, i) => {
      result.get(d.cust_id)![lap] = i + 1;
    });
  }
  return result;
}

/** Gap to the leader on each lap, with the band for lapped or far-behind drivers (BR2.2). */
export function gapsByLap(drivers: DriverLaps[]): Map<number, GapPoint[]> {
  const lapCount = drivers.reduce((m, d) => Math.max(m, d.crossings.length - 1), 0);
  const result = new Map<number, GapPoint[]>();
  for (const d of drivers) result.set(d.cust_id, []);
  for (let lap = 0; lap <= lapCount; lap++) {
    let leader: DriverLaps | null = null;
    for (const d of drivers) {
      if (d.crossings.length > lap && (!leader || d.crossings[lap] < leader.crossings[lap])) leader = d;
    }
    for (const d of drivers) {
      if (!leader || d.crossings.length <= lap) {
        result.get(d.cust_id)!.push({ gap: null, band: false });
        continue;
      }
      const gap = d.crossings[lap] - leader.crossings[lap];
      const leaderNext = leader.crossings[lap + 1];
      const lapped = leaderNext !== undefined && d.crossings[lap] > leaderNext;
      result.get(d.cust_id)!.push({ gap, band: lapped || gap > GAP_BAND });
    }
  }
  return result;
}

/** The fastest timed lap, or null. */
export function bestLap(times: number[]): number | null {
  let best: number | null = null;
  for (const t of times) if (t > 0 && (best === null || t < best)) best = t;
  return best;
}

/** Lap times with the 107% clip (BR2.5). */
export function clippedLapTimes(times: number[]): LapTimePoint[] {
  const best = bestLap(times);
  const cap = best === null ? null : Math.round(best * CLIP_RATIO);
  return times.map((time, i) => {
    if (time <= 0) return { lap: i + 1, time, display: null, clipped: false };
    const clipped = cap !== null && time > cap;
    return { lap: i + 1, time, display: clipped ? cap : time, clipped };
  });
}

/** What a lap is drawn as in the strip; contact outranks off track, and pit laps outrank both. */
export function lapKind(time: number, flags: number, best: number | null): LapKind {
  if (time <= 0) return 'none';
  if ((flags & LAP_FLAG.pitted) !== 0) return 'pit';
  if ((flags & (LAP_FLAG.contact | LAP_FLAG.carContact | LAP_FLAG.lostControl)) !== 0) return 'contact';
  if ((flags & LAP_FLAG.offTrack) !== 0) return 'off';
  if (best !== null && time === best) return 'best';
  return 'normal';
}

/** One bar per lap for the expanded row's strip (C7). */
export function lapStrip(driver: DriverLaps): StripBar[] {
  const best = bestLap(driver.lap_times);
  const points = clippedLapTimes(driver.lap_times);
  return points.map((p, i) => {
    const kind = lapKind(p.time, driver.flags[i] ?? 0, best);
    // Height runs from 0.15 at the clip to 1 at the best lap.
    const height =
      p.display === null || best === null ? 0 : 0.15 + 0.85 * ((best * CLIP_RATIO - p.display) / (best * (CLIP_RATIO - 1)));
    return { ...p, kind, height: Math.max(0.15, Math.min(1, height)) };
  });
}

/** Everything the chart draws, for the drivers shown. */
export function buildChartModel(drivers: DriverLaps[], options: ChartOptions = {}): ChartModel {
  const shown = filterDrivers(drivers, options.onlyCustIds);
  const positions = positionsByLap(shown, options.startPositions);
  const gaps = gapsByLap(shown);
  const lapCount = shown.reduce((m, d) => Math.max(m, d.lap_times.length), 0);
  return {
    lapCount,
    series: shown.map((d) => ({
      cust_id: d.cust_id,
      car_number: d.car_number,
      positions: positions.get(d.cust_id) ?? [],
      gaps: gaps.get(d.cust_id) ?? [],
      lapTimes: clippedLapTimes(d.lap_times),
      pitLaps: pitInLaps(d.flags),
      best: bestLap(d.lap_times),
    })),
  };
}

/** m:ss.mmm from ten-thousandths of a second. */
export function formatLapTime(time: number): string {
  if (time <= 0) return '—';
  const ms = Math.round(time / 10);
  const minutes = Math.floor(ms / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return minutes > 0 ? `${minutes}:${seconds}` : `${Number(seconds).toFixed(3)}`;
}

/** +s.s from ten-thousandths of a second. */
export function formatGap(gap: number): string {
  return `+${(gap / 10000).toFixed(1)}`;
}
