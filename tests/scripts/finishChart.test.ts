/** The races graph's zoom: it keeps the cursor's spot in place, stays inside the graph, and labels never touch. */
import { describe, expect, it } from 'vitest';
import {
  FULL_VIEW,
  MAX_SCALE,
  panBy,
  placeMarks,
  tickStep,
  wheelFactor,
  zoomAt,
} from '../../src/scripts/finishChart';

describe('zoomAt', () => {
  it('keeps what is under the cursor where it is, in and out', () => {
    const under = (v: { scale: number; x: number }, at: number) => v.x + at / v.scale;
    const near = zoomAt(FULL_VIEW, 3, 0.8, 0.2);
    expect(under(near, 0.8)).toBeCloseTo(0.8);
    const nearer = zoomAt(near, 2, 0.3, 0.5);
    expect(under(nearer, 0.3)).toBeCloseTo(under(near, 0.3));
    expect(under(zoomAt(nearer, 0.7, 0.3, 0.5), 0.3)).toBeCloseTo(under(near, 0.3));
  });

  it('zooms about the middle without a cursor', () => {
    expect(zoomAt(FULL_VIEW, 2)).toEqual({ scale: 2, x: 0.25, y: 0.25 });
  });

  it('never leaves the graph or its limits', () => {
    expect(zoomAt({ scale: 2, x: 0.5, y: 0 }, 0.1, 0, 1)).toEqual(FULL_VIEW);
    expect(zoomAt(FULL_VIEW, 1e6).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 4, x: 0.75, y: 0 }, 0.5, 0, 0)).toEqual({ scale: 2, x: 0.5, y: 0 });
    expect(panBy({ scale: 2, x: 0.25, y: 0.25 }, 5, -5)).toEqual({ scale: 2, x: 0.5, y: 0 });
  });
});

describe('wheelFactor', () => {
  it('zooms in going up and out going down, by the same amount, in pixels or lines', () => {
    expect(wheelFactor(-100, 0)).toBeGreaterThan(1);
    expect(wheelFactor(-100, 0) * wheelFactor(100, 0)).toBeCloseTo(1);
    expect(wheelFactor(3, 1)).toBeCloseTo(wheelFactor(99, 0));
    expect(wheelFactor(0, 0)).toBe(1);
  });
});

describe('labels', () => {
  it('names more positions as they spread out', () => {
    expect([3.2, 8, 16].map(tickStep)).toEqual([5, 2, 1]);
  });

  it('keeps season labels apart, inside the plot, with the season in progress at the left edge', () => {
    expect(placeMarks([0, 0.02, 0.5, 1], FULL_VIEW, 1000)).toEqual([0, null, 500, 952]);
    // Half the graph from 30%: the season that began at 2% is still running at the left edge.
    expect(placeMarks([0, 0.02, 0.5, 1], { scale: 2, x: 0.3, y: 0 }, 1000)).toEqual([null, 0, 400, null]);
  });
});
