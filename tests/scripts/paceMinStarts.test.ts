/**
 * Pace Analysis "Minimum Starts %" in the browser (pace-leaders-tweaks FR3, A1-A3): which rows show, their
 * positions and their gold columns. Pure: plain row objects, no DOM.
 */
import { describe, expect, it } from 'vitest';
import { applyPaceMinStarts, type PaceRowInput } from '../../src/scripts/paceMinStarts';

const row = (races: number, overall: number, extra: Partial<PaceRowInput['values']> = {}): PaceRowInput => ({
  races,
  values: { overall, qualifying: null, bestLap: overall, averageLap: overall, ...extra },
});

// Ten counted races: 50% needs 5.
const ROWS = [row(10, 98), row(6, 99), row(4, 99.5), row(5, 97), row(1, 96)];

describe('applyPaceMinStarts', () => {
  it('hides drivers under the 50% default and numbers the rest by Overall', () => {
    const states = applyPaceMinStarts(ROWS, 10, 50);
    expect(states.map((s) => s.visible)).toEqual([true, true, false, true, false]);
    expect(states.map((s) => s.position)).toEqual([2, 1, null, 3, null]);
  });

  it('shows everyone at 0% and renumbers them together', () => {
    const states = applyPaceMinStarts(ROWS, 10, 0);
    expect(states.every((s) => s.visible)).toBe(true);
    expect(states.map((s) => s.position)).toEqual([3, 2, 1, 4, 5]);
  });

  it('gives tied Overall values (to 0.01%) one position', () => {
    const states = applyPaceMinStarts([row(5, 98.001), row(5, 98.004), row(5, 97)], 10, 50);
    expect(states.map((s) => s.position)).toEqual([1, 1, 3]);
    expect(states[0].best).toEqual(states[1].best);
  });

  it('moves the gold mark to the best value among the shown rows', () => {
    const rows = [row(10, 98, { qualifying: 97 }), row(2, 99.5, { qualifying: 100 }), row(6, 99)];
    const at50 = applyPaceMinStarts(rows, 10, 50);
    expect(at50[0].best).toEqual(['qualifying']);
    expect(at50[2].best).toEqual(['overall', 'bestLap', 'averageLap']);
    expect(at50[1].best).toEqual([]);
    const at0 = applyPaceMinStarts(rows, 10, 0);
    expect(at0[1].best).toEqual(['overall', 'qualifying', 'bestLap', 'averageLap']);
    expect(at0[0].best).toEqual([]);
  });

  it('hides everyone when nobody has raced that often', () => {
    const states = applyPaceMinStarts(ROWS, 10, 100);
    expect(states.filter((s) => s.visible).map((s) => s.position)).toEqual([1]);
    const none = applyPaceMinStarts([row(4, 99), row(3, 98)], 10, 100);
    expect(none.every((s) => !s.visible && s.position === null && s.best.length === 0)).toBe(true);
  });
});
