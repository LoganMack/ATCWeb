/**
 * Matching a parsed file to one stored session (BR1.4-BR1.6): coverage x agreement, the 0.9 score and 0.2
 * lead, races by finish order, qualifying and practice by exact best laps, no stored results, and duplicates
 * in a batch.
 */
import { describe, expect, it } from 'vitest';
import race2 from '../fixtures/lapCharts/race2-90499299-trimmed.json';
import { parseLapChart } from '../../src/lib/lapCharts/parse';
import { duplicateTargets, matchLapChart, scoreSession, sessionTargetKey } from '../../src/lib/lapCharts/match';
import type { MatchDriver, MatchTarget } from '../../src/lib/lapCharts/types';

const ROUND = 90499299;

function target(session: MatchTarget['session'], raceNumber: number, rows: MatchDriver[], hasChart = false): MatchTarget {
  return { subsessionId: ROUND, session, raceNumber, rows, hasChart };
}

const finishOrder = (ids: number[]): MatchDriver[] =>
  ids.map((cust_id, i) => ({ cust_id, finish: i + 1, laps: 20, best: null }));

const file = parseLapChart(race2).match;
const IDS = [910001, 910002, 910003, 910004, 910005, 910006];

describe('races (finish order)', () => {
  it('matches a file whose finish order equals the stored race', () => {
    const result = matchLapChart(file, [target('race', 1, finishOrder(IDS))]);
    expect(result.best).toMatchObject({ session: 'race', race_number: 1, score: 1 });
    expect(result.reason).toBeUndefined();
  });

  it('picks Race 2 over Race 1 for a Race 2 file from a two-race round', () => {
    // The same field ran Race 1 in a different order.
    const race1 = finishOrder([910003, 910001, 910006, 910002, 910005, 910004]);
    const result = matchLapChart(file, [target('race', 1, race1), target('race', 2, finishOrder(IDS), true)]);
    expect(result.best).toMatchObject({ session: 'race', race_number: 2, score: 1, has_chart: true });
    expect(result.candidates[1]).toMatchObject({ race_number: 1 });
    expect(result.candidates[1].score).toBeLessThan(0.5);
  });

  it('asks for a session when two races score within 0.2', () => {
    // Both races finished in the same order, so the file fits either.
    const result = matchLapChart(file, [target('race', 1, finishOrder(IDS)), target('race', 2, finishOrder(IDS))]);
    expect(result.candidates.map((c) => c.score)).toEqual([1, 1]);
    expect(result.best).toBeUndefined();
    expect(result.reason).toBe('no-clear-match');
  });

  it('is confident when the runner-up trails by at least 0.2', () => {
    // Swapping the last two places leaves Race 1 at 4/6 agreement, 0.33 behind.
    const swapped = finishOrder([910001, 910002, 910003, 910004, 910006, 910005]);
    const result = matchLapChart(file, [target('race', 1, swapped), target('race', 2, finishOrder(IDS))]);
    expect(result.candidates[1].score).toBeCloseTo(0.667, 3);
    expect(result.best).toMatchObject({ race_number: 2 });
  });

  it('asks for a session when coverage is below 0.9', () => {
    // Only 5 of the file's 6 drivers are in the stored results: 5/6 < 0.9.
    const result = matchLapChart(file, [target('race', 1, finishOrder(IDS.slice(0, 5)))]);
    expect(result.candidates[0].score).toBeCloseTo(0.833, 3);
    expect(result.reason).toBe('no-clear-match');
  });
});

describe('qualifying and practice (exact best laps)', () => {
  const bests = new Map(file.map((m) => [m.cust_id, m.best]));
  const withBests = IDS.map((cust_id) => ({ cust_id, finish: null, laps: 8, best: bests.get(cust_id) ?? null }));

  it('matches qualifying by best laps', () => {
    const otherBests = withBests.map((r) => ({ ...r, best: (r.best ?? 0) + 1 }));
    const result = matchLapChart(file, [target('practice', 0, otherBests), target('qualifying', 0, withBests)]);
    expect(result.best).toMatchObject({ session: 'qualifying', score: 1 });
  });

  it('matches practice the same way, treating no time on both sides as equal', () => {
    const noTimes: MatchDriver[] = [{ cust_id: 1, finish: null, laps: 3, best: null }];
    expect(scoreSession(noTimes, target('practice', 0, [{ cust_id: 1, finish: null, laps: 3, best: -1 }]))).toBe(1);
    const result = matchLapChart(file, [target('practice', 0, withBests)]);
    expect(result.best).toMatchObject({ session: 'practice' });
  });
});

describe('no stored results and duplicates', () => {
  it('asks for a session when no candidate has stored results', () => {
    const result = matchLapChart(file, [target('practice', 0, []), target('qualifying', 0, []), target('race', 1, [])]);
    expect(result.reason).toBe('no-results');
    expect(result.candidates).toHaveLength(3);
    expect(result.candidates.every((c) => c.score === 0)).toBe(true);
  });

  it('reports a file whose round is unknown', () => {
    expect(matchLapChart(file, [])).toEqual({ candidates: [], reason: 'no-round' });
  });

  it('flags every file that targets a session another file in the batch also targets', () => {
    const keys = [
      sessionTargetKey(1, 'race', 1),
      sessionTargetKey(1, 'race', 2),
      sessionTargetKey(1, 'race', 1),
      null,
      sessionTargetKey(2, 'race', 1),
    ];
    expect([...duplicateTargets(keys)]).toEqual([0, 2]);
  });
});
