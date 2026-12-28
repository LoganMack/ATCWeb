/**
 * The race table's new columns (BR4.1, BR4.2): +/- overall and within a class, a missing start and DSQ,
 * Gap, Avg and Pits with missing values sorted last.
 */
import { describe, expect, it } from 'vitest';
import {
  avgCell,
  displayMargin,
  pitStopsByCustId,
  pitsCell,
  plusMinus,
} from '../../src/lib/results/resultsColumns';

const row = (position: number | null, startingPosition: number | null, dsq = false) => ({
  position,
  startingPosition,
  dsq,
});

describe('+/- (BR4.1)', () => {
  it('is start minus finish in the overall view', () => {
    const cells = plusMinus([row(1, 3), row(2, 1), row(3, 3)], false);
    expect(cells.map((c) => c.label)).toEqual(['▲2', '▼1', '–']);
    expect(cells.map((c) => c.tone)).toEqual(['gain', 'loss', 'none']);
    expect(cells.map((c) => c.sort)).toEqual([2, -1, 0]);
  });

  it('uses the start rank within the class in a class view', () => {
    // Overall starts 2, 9 and 5 are class starts 1, 3 and 2; class finishes are 1, 2 and 3.
    const cells = plusMinus([row(1, 2), row(2, 9), row(3, 5)], true);
    expect(cells.map((c) => c.label)).toEqual(['–', '▲1', '▼1']);
  });

  it('shows a dash for a missing start and for DSQ, sorted last', () => {
    const cells = plusMinus([row(1, null), row(null, 4, true), row(2, 2)], false);
    expect(cells[0]).toEqual({ label: '—', sort: '', missing: true, tone: 'missing' });
    expect(cells[1]).toMatchObject({ label: '—', sort: '', missing: true });
    expect(cells[2]).toMatchObject({ label: '–', sort: 0 });
  });
});

describe('Gap, Avg and Pits (BR4.2)', () => {
  it('shows the margin with a leading plus, leaving laps down and the leader alone', () => {
    expect(displayMargin('1.234')).toBe('+1.234');
    expect(displayMargin('-1L')).toBe('-1L');
    expect(displayMargin('—')).toBe('—');
  });

  it('shows the stored average, with no time sorted last', () => {
    expect(avgCell('1:31.004', 910_040)).toEqual({ label: '1:31.004', sort: 910_040, missing: false });
    expect(avgCell('—', null)).toEqual({ label: '—', sort: '', missing: true });
  });

  it('shows pit stops from the lap chart, and a dash without one', () => {
    const stops = pitStopsByCustId([
      { cust_id: 11, pit_stops: 2 },
      { cust_id: 12, pit_stops: 0 },
    ]);
    expect(pitsCell(11, stops)).toEqual({ label: '2', sort: 2, missing: false });
    expect(pitsCell(12, stops)).toEqual({ label: '0', sort: 0, missing: false });
    expect(pitsCell(13, stops)).toEqual({ label: '—', sort: '', missing: true });
    expect(pitsCell(11, null)).toEqual({ label: '—', sort: '', missing: true });
    expect(pitStopsByCustId(null)).toBeNull();
  });
});
