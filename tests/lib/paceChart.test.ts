/**
 * The Pace Analysis chart geometry (pace-numbers-awards FR6.9, BR6.10, C8).
 */
import { describe, expect, it } from 'vitest';
import {
  PACE_CHART_HEIGHT,
  PACE_CHART_WIDE_WIDTH,
  buildPaceChart,
  paceMarkerPath,
  paceRaceLabel,
} from '../../src/lib/paceChart';
import type { RacePace } from '../../src/lib/results/paceAnalysis';

function race(round: number, raceNumber: number, q: number | null, best: number | null, avg: number | null): RacePace {
  return {
    sample: {
      subsessionId: 100 + round,
      raceNumber,
      roundNumber: round,
      trackName: 'Track',
      driverId: 'd',
      classId: 1,
      bestLap: null,
      averageLap: null,
      qualifyingLap: null,
    },
    qualifyingPct: q,
    bestLapPct: best,
    averageLapPct: avg,
    averageLapGap: null,
  };
}

const series = (chart: ReturnType<typeof buildPaceChart>, measure: string) =>
  chart.series.find((s) => s.measure === measure)!;

describe('buildPaceChart', () => {
  it('runs the y axis from 95% to 100% with a tick every 1%, 100% at the top', () => {
    const chart = buildPaceChart([race(1, 1, 99, 98.5, 97), race(2, 1, 100, 100, 100)], 'Amy');
    expect([chart.yMin, chart.yMax]).toEqual([95, 100]);
    expect(series(chart, 'bestLap').points[1].y).toBe(8);
    expect(chart.yTicks.map((t) => t.label)).toEqual(['100%', '99%', '98%', '97%', '96%', '95%']);
    expect(chart.yTicks[0]).toEqual({ y: 8, label: '100%' });
  });

  it('keeps the 95% floor for a driver with a slow race and draws that race on the floor', () => {
    const chart = buildPaceChart([race(1, 1, null, 87, 95), race(2, 1, null, 99, 99)], 'Amy');
    expect([chart.yMin, chart.yMax]).toEqual([95, 100]);
    const floorY = chart.yTicks[chart.yTicks.length - 1].y;
    const slow = series(chart, 'bestLap').points[0];
    expect(slow.value).toBe(87);
    expect(slow.y).toBe(floorY);
    expect(slow.y).toBeLessThan(PACE_CHART_HEIGHT);
    expect(series(chart, 'averageLap').points[0].y).toBe(floorY);
  });

  it('spreads the x positions across a wide drawing when given a width', () => {
    const races = [race(1, 1, 99, 99, 98), race(2, 1, 97, 97, 98), race(3, 1, 97, 97, 98)];
    const narrow = buildPaceChart(races, 'Amy');
    const wide = buildPaceChart(races, 'Amy', PACE_CHART_WIDE_WIDTH);
    expect([narrow.width, wide.width]).toEqual([560, 1000]);
    expect(wide.xLabels[0].x).toBe(narrow.xLabels[0].x);
    expect(narrow.xLabels[2].x).toBe(550);
    expect(wide.xLabels[2].x).toBe(990);
  });

  it('skips missing values and breaks the line there; qualifying is points only', () => {
    const chart = buildPaceChart([race(1, 1, 99, 99, 98), race(1, 2, null, null, 98), race(2, 1, 97, 97, 98)], 'Amy');
    const best = series(chart, 'bestLap');
    expect(best.points).toHaveLength(2);
    expect(best.path?.match(/M/g)).toHaveLength(2);
    expect(series(chart, 'averageLap').path?.match(/M/g)).toHaveLength(1);
    expect(series(chart, 'qualifying').points).toHaveLength(2);
    expect(series(chart, 'qualifying').path).toBeNull();
  });

  it('labels races R1-1, R1-2, R2 and names the driver in the aria label', () => {
    const chart = buildPaceChart([race(1, 1, 99, 99, 98), race(1, 2, null, 99, 98), race(2, 1, 97, 97, 98)], 'Amy Jones');
    expect(chart.xLabels.map((l) => l.label)).toEqual(['R1-1', 'R1-2', 'R2']);
    expect(chart.ariaLabel).toBe('Pace by race for Amy Jones; details in the table below');
  });

  it('gives each measure its own colour and marker shape, so colour is not the only cue', () => {
    const chart = buildPaceChart([race(1, 1, 99, 99, 98)], 'Amy');
    expect(chart.series.map((s) => [s.label, s.colorClass, s.marker])).toEqual([
      ['Qualifying', 'text-brand-gold', 'diamond'],
      ['Best lap', 'text-brand-pink', 'triangle'],
      ['Average lap', 'text-brand-primary', 'circle'],
    ]);
    expect(new Set(['diamond', 'triangle', 'circle'].map((m) => paceMarkerPath(m as 'circle', 5, 5))).size).toBe(3);
    expect(paceRaceLabel(race(4, 1, null, null, null), 1)).toBe('R4');
  });
});
