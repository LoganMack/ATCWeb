/**
 * The Pace Analysis chart geometry (pace-numbers-awards FR6.9, BR6.10, C8).
 */
import { describe, expect, it } from 'vitest';
import { PACE_CHART_HEIGHT, buildPaceChart, paceMarkerPath, paceRaceLabel } from '../../src/lib/paceChart';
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
  it('runs the y axis from 90% to 100% when every value is above 90%, with 100% at the top', () => {
    const chart = buildPaceChart([race(1, 1, 99, 98.5, 97), race(2, 1, 100, 100, 100)], 'Amy');
    expect([chart.yMin, chart.yMax]).toEqual([90, 100]);
    expect(series(chart, 'bestLap').points[1].y).toBe(8);
    expect(chart.yTicks[0]).toEqual({ y: 8, label: '100%' });
  });

  it('lowers the floor to the lowest value rounded down', () => {
    const chart = buildPaceChart([race(1, 1, null, 87.6, 95), race(2, 1, null, 99, 99)], 'Amy');
    expect(chart.yMin).toBe(87);
    const lowest = series(chart, 'bestLap').points[0];
    expect(lowest.y).toBeLessThan(PACE_CHART_HEIGHT);
    expect(lowest.y).toBeGreaterThan(series(chart, 'averageLap').points[0].y);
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
