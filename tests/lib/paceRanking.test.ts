/**
 * Pace Analysis ranking rules shared by the server and the "Minimum Starts %" filter (pace-leaders-tweaks FR3).
 */
import { describe, expect, it } from 'vitest';
import { competitionPositions, DEFAULT_PACE_MIN_PCT, paceMinRaces } from '../../src/lib/results/paceRanking';

describe('paceMinRaces', () => {
  it('needs no races at 0%', () => {
    expect(paceMinRaces(9, 0)).toBe(0);
  });

  it('needs half the races, rounded up, at the 50% default', () => {
    expect(DEFAULT_PACE_MIN_PCT).toBe(50);
    expect(paceMinRaces(9, 50)).toBe(5);
    expect(paceMinRaces(10, 50)).toBe(5);
  });

  it('needs every race at 100%', () => {
    expect(paceMinRaces(9, 100)).toBe(9);
  });

  it('rounds up only a true fraction of a race', () => {
    expect(paceMinRaces(20, 35)).toBe(7);
    expect(paceMinRaces(20, 36)).toBe(8);
  });

  it('clamps out-of-range input to 0-100', () => {
    expect(paceMinRaces(9, -20)).toBe(0);
    expect(paceMinRaces(9, 250)).toBe(9);
    expect(paceMinRaces(9, Number.NaN)).toBe(5);
  });

  it('needs nothing in a season with no counted races', () => {
    expect(paceMinRaces(0, 50)).toBe(0);
  });
});

describe('competitionPositions', () => {
  it('numbers values in input order, higher first', () => {
    expect(competitionPositions([97, 99, 98])).toEqual([3, 1, 2]);
  });

  it('shares a position between values equal to 0.01% and skips the next', () => {
    expect(competitionPositions([99.004, 99.001, 98])).toEqual([1, 1, 3]);
    expect(competitionPositions([99.01, 99.0])).toEqual([1, 2]);
  });

  it('returns nothing for an empty list', () => {
    expect(competitionPositions([])).toEqual([]);
  });
});
