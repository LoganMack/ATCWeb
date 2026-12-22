/**
 * The chart model (BR2.1, BR2.2, BR2.5): positions from crossing times, gaps to the (class) leader with the
 * "+60 s / lapped" band, the 107% clip, the class filter and the lap strip.
 */
import { describe, expect, it } from 'vitest';
import raceA from '../fixtures/lapCharts/race-90666256-trimmed.json';
import { parseLapChart } from '../../src/lib/lapCharts/parse';
import {
  GAP_BAND,
  buildChartModel,
  clippedLapTimes,
  formatGap,
  formatLapTime,
  gapsByLap,
  lapStrip,
  positionsByLap,
} from '../../src/lib/lapCharts/chartModel';
import type { DriverLaps } from '../../src/lib/lapCharts/types';

const driver = (cust_id: number, crossings: number[], flags?: number[]): DriverLaps => ({
  cust_id,
  car_number: String(cust_id),
  crossings,
  lap_times: crossings.slice(1).map((c, i) => c - crossings[i]),
  flags: flags ?? crossings.slice(1).map(() => 0),
});

describe('positions (BR2.1)', () => {
  it('ranks each lap by crossing time from a real export', () => {
    const { drivers } = parseLapChart(raceA);
    const positions = positionsByLap(drivers);
    // Driver 900002 started 2nd, was 2nd at the end of lap 1 and led lap 2.
    expect(positions.get(900002)!.slice(0, 3)).toEqual([2, 2, 1]);
    expect(positions.get(900001)!.slice(0, 3)).toEqual([1, 1, 2]);
  });

  it('breaks lap 0 ties by the stored start, then the file order, and leaves unfinished laps empty', () => {
    const drivers = [driver(1, [0, 100, 200]), driver(2, [0, 90]), driver(3, [0, 95, 210])];
    expect(positionsByLap(drivers).get(1)![0]).toBe(1);
    const starts = new Map([
      [1, 3],
      [2, 1],
      [3, 2],
    ]);
    const positions = positionsByLap(drivers, starts);
    expect([1, 2, 3].map((id) => positions.get(id)![0])).toEqual([3, 1, 2]);
    expect(positions.get(2)).toEqual([1, 1, null]);
    expect(positions.get(3)![2]).toBe(2);
  });
});

describe('gaps (BR2.2)', () => {
  it('measures each driver to the first car across the line', () => {
    const gaps = gapsByLap([driver(1, [0, 900_000]), driver(2, [5, 912_345])]);
    expect(gaps.get(2)![1]).toEqual({ gap: 12_345, band: false });
    expect(gaps.get(1)![1]).toEqual({ gap: 0, band: false });
  });

  it('puts a lapped driver in the band instead of dropping them', () => {
    // The leader crosses lap 2 at 1.8M; the backmarker only finishes lap 1 at 1.9M.
    const leader = driver(1, [0, 900_000, 1_800_000, 2_700_000]);
    const lapped = driver(2, [0, 1_900_000, 3_800_000]);
    const gaps = gapsByLap([leader, lapped]);
    expect(gaps.get(2)![1]).toEqual({ gap: 1_000_000, band: true });
    expect(gaps.get(2)!).toHaveLength(4);
    expect(gaps.get(2)![3]).toEqual({ gap: null, band: false });
  });

  it('puts a driver more than 60 s behind in the band', () => {
    const gaps = gapsByLap([driver(1, [0, 900_000, 1_800_000]), driver(2, [0, 900_000 + GAP_BAND + 1])]);
    expect(gaps.get(2)![1].band).toBe(true);
    expect(gaps.get(2)![1].gap).toBe(GAP_BAND + 1);
  });

  it('measures to the class leader in a class view, which re-ranks positions too', () => {
    const drivers = [driver(1, [0, 900_000]), driver(2, [0, 905_000]), driver(3, [0, 910_000])];
    const model = buildChartModel(drivers, { onlyCustIds: new Set([2, 3]) });
    expect(model.series.map((s) => s.cust_id)).toEqual([2, 3]);
    expect(model.series[0].gaps[1]).toEqual({ gap: 0, band: false });
    expect(model.series[1].gaps[1]).toEqual({ gap: 5_000, band: false });
    expect(model.series.map((s) => s.positions[1])).toEqual([1, 2]);
  });
});

describe('lap times (BR2.5)', () => {
  it('clips laps above 107% of the best and keeps the real time', () => {
    const points = clippedLapTimes([1_000_000, 1_100_000, -1, 1_050_000]);
    expect(points[0]).toEqual({ lap: 1, time: 1_000_000, display: 1_000_000, clipped: false });
    expect(points[1]).toEqual({ lap: 2, time: 1_100_000, display: 1_070_000, clipped: true });
    expect(points[2]).toEqual({ lap: 3, time: -1, display: null, clipped: false });
    expect(points[3].clipped).toBe(false);
  });

  it('marks strip bars: best blue, pit gold, contact pink, off track faded', () => {
    const d: DriverLaps = {
      cust_id: 1,
      car_number: '1',
      lap_times: [1_000_000, 1_200_000, 1_010_000, 1_020_000, 1_005_000],
      crossings: [0, 1, 2, 3, 4, 5],
      flags: [0, 2, 64, 4, 0],
    };
    const bars = lapStrip(d);
    expect(bars.map((b) => b.kind)).toEqual(['best', 'pit', 'contact', 'off', 'normal']);
    expect(bars[0].height).toBeCloseTo(1, 9);
    expect(bars[1].clipped).toBe(true);
    expect(bars[1].height).toBeCloseTo(0.15, 5);
    expect(bars[4].height).toBeLessThan(1);
  });

  it('formats lap times and gaps', () => {
    expect(formatLapTime(904_187)).toBe('1:30.419');
    expect(formatLapTime(-1)).toBe('—');
    expect(formatGap(12_345)).toBe('+1.2');
  });
});
