/** Which laps count for Driver Consistency, the box numbers, row order and time axis (FR3.1 to FR3.4, FR3.9). */
import { describe, expect, it } from 'vitest';
import {
  axisRange,
  lapStats,
  orderRows,
  quantile,
  usableLaps,
  type ConsistencyRow,
} from '../../src/lib/lapCharts/consistency';
import { LAP_FLAG } from '../../src/lib/lapCharts/types';

/** Laps from seconds, or [seconds, flags]; lap 1 is always there and never counts. */
function laps(...values: (number | [number, number])[]) {
  const all = [
    [120, 0] as [number, number],
    ...values.map((v) => (Array.isArray(v) ? v : ([v, 0] as [number, number]))),
  ];
  return { lap_times: all.map(([s]) => (s < 0 ? -1 : Math.round(s * 10000))), flags: all.map(([, f]) => f) };
}
const used = (d: ReturnType<typeof laps>) => usableLaps(d).map((l) => l.lap);

describe('usableLaps', () => {
  it('leaves out lap 1, laps without a time, invalid laps, in laps and out laps', () => {
    expect(
      used(laps(90, -1, [90, LAP_FLAG.invalid], [95, LAP_FLAG.pitted], [130, LAP_FLAG.pitted], 91)),
    ).toEqual([2, 7]);
  });

  it('keeps off-track laps and slow laps without the car-contact flag', () => {
    expect(used(laps(90, [92, LAP_FLAG.offTrack], 140, [99, LAP_FLAG.contact]))).toEqual([2, 3, 4, 5]);
  });

  it('leaves out a car-contact lap from exactly 5 s off the driver’s best', () => {
    const hit = LAP_FLAG.carContact;
    expect(used(laps(90, [94.9999, hit], [95, hit], [120, hit]))).toEqual([2, 3]);
  });

  it('measures the 5 s from the best valid lap of the race, even one that isn’t used itself', () => {
    const d = laps([88, LAP_FLAG.pitted], 90, [94, LAP_FLAG.carContact]);
    expect(used(d)).toEqual([3]);
    const invalidBest = laps([80, LAP_FLAG.invalid], 90, [94, LAP_FLAG.carContact]);
    expect(used(invalidBest)).toEqual([3, 4]);
  });
});

describe('lapStats', () => {
  it('interpolates quartiles at (n - 1) x p', () => {
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(quantile([7], 0.5)).toBe(7);
    const { box } = lapStats(laps(90, 91, 92, 93, 94, 95))!;
    expect(box).toMatchObject({
      q1: 912500,
      median: 925000,
      q3: 937500,
      spread: 25000,
      low: 900000,
      high: 950000,
    });
  });

  it('ends a whisker at the furthest lap within 1.5 box widths and leaves the rest outside', () => {
    const s = lapStats(laps(90, 91, 92, 93, 94, 110))!;
    expect(s.box!.high).toBe(940000);
    expect(s.slowest).toBe(1100000);
    expect(s.laps).toHaveLength(6);
  });

  it('never draws a whisker back inside the box', () => {
    // Q3 is interpolated towards a far lap that is itself out of range.
    const { box } = lapStats(laps(90, 90, 90, 90, 90, 100))!;
    expect(box!.high).toBeGreaterThanOrEqual(box!.q3);
    expect(box!.low).toBeLessThanOrEqual(box!.q1);
  });

  it('leaves an unused car-contact lap out of every number', () => {
    const clean = lapStats(laps(90, 91, 92, 93, 94));
    expect(lapStats(laps(90, 91, 92, 93, 94, [130, LAP_FLAG.carContact]))).toEqual(clean);
  });

  it('gives no box for one to four laps, a box from five, and nothing without laps', () => {
    expect(lapStats(laps(90, 91, 92, 93))).toMatchObject({ box: null, fastest: 900000, slowest: 930000 });
    expect(lapStats(laps(90, 91, 92, 93, 94))!.box).not.toBeNull();
    expect(lapStats(laps(-1, [90, LAP_FLAG.invalid]))).toBeNull();
    expect(lapStats({ lap_times: [], flags: [] })).toBeNull();
  });

  it('handles identical laps', () => {
    expect(lapStats(laps(90, 90, 90, 90, 90))!.box).toMatchObject({ spread: 0, low: 900000, high: 900000 });
  });
});

describe('orderRows', () => {
  const row = (finish: number, ...times: number[]): ConsistencyRow => ({
    finish,
    stats: lapStats(laps(...times))!,
  });
  const steady = row(3, 95, 95, 95, 95, 95);
  const quick = row(2, 88, 90, 92, 94, 96);
  const quickTie = row(1, 88, 90, 92, 94, 96);
  const few = row(4, 80, 81);
  const places = (rows: ConsistencyRow[]) => rows.map((r) => r.finish);
  const all = [few, steady, quick, quickTie];

  it('orders by finish, spread or median, with ties by finish and boxless drivers last', () => {
    expect(places(orderRows(all, 'finish'))).toEqual([1, 2, 3, 4]);
    expect(places(orderRows(all, 'consistent'))).toEqual([3, 1, 2, 4]);
    expect(places(orderRows(all, 'median'))).toEqual([1, 2, 3, 4]);
    expect(places(all)).toEqual([4, 3, 2, 1]);
  });
});

describe('axisRange', () => {
  const row = (...times: number[]): ConsistencyRow => ({ finish: 1, stats: lapStats(laps(...times))! });

  it('ends 1.5 s past the 90th percentile of the upper whiskers when laps run past it', () => {
    expect(axisRange([row(90, 91, 92, 93, 94, 150)])).toEqual({ start: 897000, end: 955000 });
  });

  it('ends at the slowest lap when every lap fits, or nobody has a box', () => {
    expect(axisRange([row(90, 91, 92, 93, 94)]).end).toBe(940000);
    expect(axisRange([row(90, 150)]).end).toBe(1500000);
  });

  it('always has a width, even for one lap or no rows', () => {
    for (const rows of [[row(90)], []]) {
      const { start, end } = axisRange(rows);
      expect(end).toBeGreaterThan(start);
    }
  });
});
