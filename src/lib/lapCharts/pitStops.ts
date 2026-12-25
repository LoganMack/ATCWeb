/**
 * Pit stops ranked by in-lap plus out-lap time, for the Pit Stop Rankings view. iRacing flags both laps of a
 * stop `pitted`, so a stop is two flagged laps in a row. The results table's Pits column counts runs of
 * flagged laps instead (countPitStops) and is left as it is. Display only; pure. Times are ten-thousandths
 * of a second.
 */
import { LAP_FLAG, type DriverLaps } from './types';

/** An in lap and its out lap, as 1-based lap numbers. */
export interface StopLaps {
  inLap: number;
  outLap: number;
}

export interface RankedPitStop {
  rank: number;
  cust_id: number;
  car_number: string | null;
  /** The in lap's number. */
  lap: number;
  inTime: number;
  outTime: number;
  /** In plus out, in whole milliseconds: what is shown, ranked and compared for ties. */
  totalMs: number;
}

/**
 * The stops in one driver's flags. Two flagged laps are one stop. Three are two stops, the middle lap being the
 * first one's out lap and the second one's in lap. Longer runs pair off, and an odd last lap pairs with the lap
 * before it. A single flagged lap has no out lap, so it is no stop.
 */
export function findPitStops(flags: readonly number[]): StopLaps[] {
  const stops: StopLaps[] = [];
  const pitted = (i: number) => i < flags.length && (flags[i] & LAP_FLAG.pitted) !== 0;
  let start = 0;
  while (start < flags.length) {
    if (!pitted(start)) {
      start++;
      continue;
    }
    let end = start;
    while (pitted(end + 1)) end++;
    let i = start;
    for (; i + 1 <= end; i += 2) stops.push({ inLap: i + 1, outLap: i + 2 });
    if (i === end && end > start) stops.push({ inLap: end, outLap: end + 1 });
    start = end + 1;
  }
  return stops;
}

/**
 * Every stop with a timed, valid in lap and out lap, fastest first. Equal totals share a rank and the next rank
 * is skipped (1, 2, 2, 4); they are listed by finishing place, then lap.
 */
export function rankPitStops(
  drivers: readonly DriverLaps[],
  finishOf: (custId: number) => number,
): RankedPitStop[] {
  const stops: Omit<RankedPitStop, 'rank'>[] = [];
  for (const d of drivers) {
    const timed = (lap: number) => {
      const time = d.lap_times[lap - 1] ?? -1;
      return time > 0 && ((d.flags[lap - 1] ?? 0) & LAP_FLAG.invalid) === 0 ? time : null;
    };
    for (const { inLap, outLap } of findPitStops(d.flags)) {
      const inTime = timed(inLap);
      const outTime = timed(outLap);
      if (inTime === null || outTime === null) continue;
      const totalMs = Math.round((inTime + outTime) / 10);
      stops.push({ cust_id: d.cust_id, car_number: d.car_number, lap: inLap, inTime, outTime, totalMs });
    }
  }
  const place = (id: number) => {
    const n = finishOf(id);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
  };
  stops.sort((a, b) => a.totalMs - b.totalMs || place(a.cust_id) - place(b.cust_id) || a.lap - b.lap);
  let rank = 0;
  return stops.map((s, i) => {
    if (i === 0 || s.totalMs !== stops[i - 1].totalMs) rank = i + 1;
    return { rank, ...s };
  });
}
