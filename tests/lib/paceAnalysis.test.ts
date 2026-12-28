/**
 * Pace Analysis logic (pace-numbers-awards FR6, BR6.1-BR6.8, BR6.12-BR6.14): pure inputs, no network.
 */
import { describe, expect, it } from 'vitest';
import {
  computeSeasonPace,
  isBestPct,
  resolvePaceSeason,
  type PaceInput,
} from '../../src/lib/results/paceAnalysis';
import { paceQuery } from '../../src/lib/advancedStatsViews';
import type { DriverBasic, RoundSummary, ScoreRow } from '../../src/lib/results/rows';

const ALPHA = 1;
const GAMMA = 2;

function driver(id: string, cust: number, extra: Partial<DriverBasic> = {}): DriverBasic {
  return {
    id,
    name: id,
    car_number: cust,
    photo_url: null,
    iracing_cust_id: cust,
    is_rookie: false,
    nationality_1: null,
    nationality_2: null,
    is_ai: false,
    ...extra,
  };
}

function score(subsession: number, race: number, driverId: string, extra: Partial<ScoreRow> = {}): ScoreRow {
  return {
    subsession_id: subsession,
    race_number: race,
    driver_id: driverId,
    season_id: 's',
    class_id: ALPHA,
    team_id: null,
    classified: true,
    dsq: false,
    finish_position: 1,
    raw_position: 1,
    set: 'final',
    position: 1,
    class_position: 1,
    laps_down: 0,
    gap_ms: 0,
    race_time_ms: 0,
    finish_points: 0,
    class_points: 0,
    finesse_bonus: 0,
    pole_bonus: 0,
    aggression_bonus: 0,
    lap_led_bonus: 0,
    fewest_incidents_bonus: 0,
    fastest_lap_bonus: 0,
    sprint_sweep_bonus: 0,
    points_deduction: 0,
    overall_total: 0,
    class_total: 0,
    penalised: false,
    raw_class_position: 1,
    raw_overall_total: 0,
    raw_class_total: 0,
    ...extra,
  };
}

function round(subsession: number, day: number): RoundSummary {
  return {
    subsession_id: subsession,
    season_id: 's',
    start_time: `2026-0${day}-01T00:00:00Z`,
    track_name: `Track ${subsession}`,
    season_label: 'ATC18',
    round_number: day,
    format: 'sprint',
    strength_of_field: null,
    num_drivers: null,
  };
}

const lap = (subsession: number, race: number, cust: number, best: number | null, average: number | null) => ({
  subsession_id: subsession,
  race_number: race,
  cust_id: cust,
  best_lap_ten_thousandths: best,
  average_lap_ten_thousandths: average,
});

const A = driver('Amy', 1);
const B = driver('Ben', 2);
const C = driver('Cal', 3);

function input(extra: Partial<PaceInput> = {}): PaceInput {
  return {
    scores: [score(100, 1, 'Amy'), score(100, 1, 'Ben')],
    lapStats: [lap(100, 1, 1, 900_000, 1_000_000), lap(100, 1, 2, 1_000_000, 1_250_000)],
    qualifying: [],
    rounds: [round(100, 1)],
    excludedRoundIds: new Set(),
    drivers: [A, B, C],
    ...extra,
  };
}

const line = (table: ReturnType<typeof computeSeasonPace>, id: string) =>
  [...table.ranked, ...table.unranked].find((l) => l.driver.id === id);

describe('percentages (BR6.1, BR6.2)', () => {
  it('gives the fastest driver 100% and the rest reference / time x 100', () => {
    const table = computeSeasonPace(input(), { classId: null });
    expect(line(table, 'Amy')?.bestLapPct).toBe(100);
    expect(line(table, 'Ben')?.bestLapPct).toBeCloseTo(90, 10);
    expect(line(table, 'Ben')?.averageLapPct).toBeCloseTo(80, 10);
    expect(line(table, 'Ben')?.perRace[0].averageLapGap).toBe(250_000);
  });

  it('takes the class reference from the fastest in that class and lists only that class', () => {
    const scores = [score(100, 1, 'Amy'), score(100, 1, 'Ben', { class_id: GAMMA }), score(100, 1, 'Cal', { class_id: GAMMA })];
    const lapStats = [lap(100, 1, 1, 900_000, null), lap(100, 1, 2, 1_000_000, null), lap(100, 1, 3, 1_100_000, null)];
    const table = computeSeasonPace(input({ scores, lapStats }), { classId: GAMMA });
    expect(line(table, 'Amy')).toBeUndefined();
    expect(line(table, 'Ben')?.bestLapPct).toBe(100);
    expect(line(table, 'Cal')?.bestLapPct).toBeCloseTo((1_000_000 / 1_100_000) * 100, 10);
  });
});

describe('exclusions (BR6.3, BR6.13)', () => {
  it('leaves out DSQ results, excluded rounds, non-positive laps and AI entrants, before the reference', () => {
    const ai = driver('Bot', 9, { is_ai: true });
    const scores = [
      score(100, 1, 'Amy', { dsq: true }),
      score(100, 1, 'Ben'),
      score(100, 1, 'Bot'),
      score(100, 1, 'Cal'),
      score(200, 1, 'Ben'),
    ];
    const lapStats = [
      lap(100, 1, 1, 500_000, 500_000),
      lap(100, 1, 2, 1_000_000, 1_000_000),
      lap(100, 1, 9, 400_000, 400_000),
      lap(100, 1, 3, 0, null),
      lap(200, 1, 2, 100, 100),
    ];
    const table = computeSeasonPace(
      input({ scores, lapStats, drivers: [A, B, C, ai], rounds: [round(100, 1), round(200, 2)], excludedRoundIds: new Set([200]) }),
      { classId: null },
    );
    expect(line(table, 'Amy')).toBeUndefined();
    expect(line(table, 'Bot')).toBeUndefined();
    // Cal has no valid lap, so no measure at all.
    expect(line(table, 'Cal')).toBeUndefined();
    expect(line(table, 'Ben')?.bestLapPct).toBe(100);
    expect(table.countedRaces).toBe(1);
  });

  it('drops only the average lap of an unclassified result', () => {
    const scores = [score(100, 1, 'Amy'), score(100, 1, 'Ben', { classified: false })];
    const table = computeSeasonPace(input({ scores }), { classId: null });
    const ben = line(table, 'Ben');
    expect(ben?.bestLapPct).toBeCloseTo(90, 10);
    expect(ben?.averageLapPct).toBeNull();
    expect(ben?.missingMeasures).toEqual(['qualifying', 'averageLap']);
  });
});

describe('qualifying once per round (BR6.4, BR6.14)', () => {
  const scores = [score(100, 1, 'Amy'), score(100, 2, 'Amy'), score(100, 1, 'Ben'), score(100, 2, 'Ben')];
  const lapStats = [
    lap(100, 1, 1, 900_000, 1_000_000),
    lap(100, 2, 1, 900_000, 1_000_000),
    lap(100, 1, 2, 900_000, 1_000_000),
    lap(100, 2, 2, 900_000, 1_000_000),
  ];
  const qualifying = [
    { subsession_id: 100, cust_id: 1, best_lap_ten_thousandths: 800_000 },
    { subsession_id: 100, cust_id: 2, best_lap_ten_thousandths: 1_000_000 },
    // A driver with no counted race in the round never sets the reference.
    { subsession_id: 100, cust_id: 3, best_lap_ten_thousandths: 100 },
  ];

  it('shows one value per round, on the first race, against one reference', () => {
    const table = computeSeasonPace(input({ scores, lapStats, qualifying }), { classId: null });
    const ben = line(table, 'Ben');
    expect(ben?.perRace.map((r) => r.qualifyingPct)).toEqual([80, null]);
    expect(ben?.qualifyingPct).toBe(80);
    expect(line(table, 'Amy')?.qualifyingPct).toBe(100);
  });

  it('leaves Qualifying empty when the read failed, and averages the measures present', () => {
    const table = computeSeasonPace(input({ scores, lapStats, qualifying: null }), { classId: null });
    const ben = line(table, 'Ben');
    expect(ben?.qualifyingPct).toBeNull();
    expect(ben?.missingMeasures).toEqual(['qualifying']);
    expect(ben?.overallPct).toBe(100);
  });

  it('takes Overall as the mean of the three measures when all are present', () => {
    const table = computeSeasonPace(input({ scores, lapStats, qualifying }), { classId: null });
    expect(line(table, 'Ben')?.overallPct).toBeCloseTo((80 + 100 + 100) / 3, 10);
    expect(line(table, 'Ben')?.missingMeasures).toEqual([]);
  });
});

describe('threshold and ranking (BR6.6, BR6.7, BR6.9, BR6.12)', () => {
  // Nine rounds of one race; Amy runs all nine, Ben five, Cal four.
  const rounds = Array.from({ length: 9 }, (_, i) => round(100 + i, i + 1));
  const runs: [string, number, number][] = [
    ['Amy', 1, 9],
    ['Ben', 2, 5],
    ['Cal', 3, 4],
  ];
  const scores = runs.flatMap(([id, , count]) => rounds.slice(0, count).map((r) => score(r.subsession_id, 1, id)));
  const lapStats = runs.flatMap(([, cust, count]) =>
    rounds.slice(0, count).map((r) => lap(r.subsession_id, 1, cust, 1_000_000, 1_000_000)),
  );

  it('ranks drivers with at least ceil(9 / 2) = 5 races; the rest sit below the divider', () => {
    const table = computeSeasonPace(input({ scores, lapStats, rounds }), { classId: null });
    expect(table.countedRaces).toBe(9);
    expect(table.threshold).toBe(5);
    expect(table.ranked.map((l) => l.driver.id)).toEqual(['Amy', 'Ben']);
    expect(table.unranked.map((l) => [l.driver.id, l.position])).toEqual([['Cal', null]]);
  });

  it('shares a position between equal values, A-Z, and marks every tied best cell', () => {
    const table = computeSeasonPace(input({ scores, lapStats, rounds }), { classId: null });
    expect(table.ranked.map((l) => l.position)).toEqual([1, 1]);
    expect(isBestPct(table.ranked[1].bestLapPct, table.best.bestLap)).toBe(true);
  });

  it('puts the race rows in round then race order; a race alone in its group is 100%', () => {
    const table = computeSeasonPace(
      input({
        scores: [...scores, score(101, 1, 'Ben', { race_number: 2 })],
        lapStats: [...lapStats, lap(101, 2, 2, 2_000_000, 2_000_000)],
        rounds,
      }),
      { classId: null },
    );
    const ben = line(table, 'Ben');
    expect(ben?.perRace.map((r) => `${r.sample.roundNumber}-${r.sample.raceNumber}`)).toEqual([
      '1-1',
      '2-1',
      '2-2',
      '3-1',
      '4-1',
      '5-1',
    ]);
    expect(table.ranked.map((l) => [l.driver.id, l.position])).toEqual([
      ['Amy', 1],
      ['Ben', 1],
    ]);
  });

  it('lists everyone below the divider when nobody reaches the threshold', () => {
    const few = [score(100, 1, 'Amy'), score(101, 1, 'Ben')];
    const laps = [lap(100, 1, 1, 1_000_000, 1_000_000), lap(101, 1, 2, 1_000_000, 1_000_000)];
    const table = computeSeasonPace(input({ scores: few, lapStats: laps, rounds: rounds.slice(0, 3) }), { classId: null });
    expect(table.threshold).toBe(1);
    expect(table.ranked).toHaveLength(2);
    const sparse = computeSeasonPace(
      input({
        scores: [...few, score(102, 1, 'Cal')],
        lapStats: [...laps, lap(102, 1, 3, 1_000_000, 1_000_000)],
        rounds: rounds.slice(0, 3),
      }),
      { classId: null },
    );
    expect(sparse.threshold).toBe(2);
    expect(sparse.ranked).toEqual([]);
    expect(sparse.unranked).toHaveLength(3);
  });

  it('ranks a slower driver below with the next competition position', () => {
    const slow = lapStats.map((l) => (l.cust_id === 2 ? { ...l, best_lap_ten_thousandths: 1_100_000 } : l));
    const table = computeSeasonPace(input({ scores, lapStats: slow, rounds }), { classId: null });
    expect(table.ranked.map((l) => [l.driver.id, l.position])).toEqual([
      ['Amy', 1],
      ['Ben', 2],
    ]);
    expect(isBestPct(table.ranked[1].bestLapPct, table.best.bestLap)).toBe(false);
  });

  it('takes the Minimum Starts % cut-off from minPct: 50 by default, 0 ranks everyone, 100 full attendance', () => {
    const base = input({ scores, lapStats, rounds });
    const byDefault = computeSeasonPace(base, { classId: null });
    expect(computeSeasonPace(base, { classId: null, minPct: 50 }).ranked.map((l) => l.driver.id)).toEqual(
      byDefault.ranked.map((l) => l.driver.id),
    );
    const everyone = computeSeasonPace(base, { classId: null, minPct: 0 });
    expect(everyone.threshold).toBe(0);
    expect(everyone.ranked.map((l) => l.driver.id)).toEqual(['Amy', 'Ben', 'Cal']);
    expect(everyone.unranked).toEqual([]);
    const full = computeSeasonPace(base, { classId: null, minPct: 100 });
    expect(full.threshold).toBe(9);
    expect(full.ranked.map((l) => [l.driver.id, l.position])).toEqual([['Amy', 1]]);
    expect(full.unranked.map((l) => l.driver.id)).toEqual(['Ben', 'Cal']);
  });
});

describe('season and query (BR6.8)', () => {
  const seasons = [
    { id: 'a', name: 'ATC17', number: 17, is_current: false },
    { id: 'b', name: 'ATC18', number: 18, is_current: true },
    { id: 'c', name: 'Winter Cup', number: 40, is_current: false },
  ];

  it('defaults to the current season and falls back on unknown values', () => {
    expect(resolvePaceSeason(null, seasons)?.number).toBe(18);
    expect(resolvePaceSeason('17', seasons)?.number).toBe(17);
    for (const value of ['99', '40', 'abc', '017']) expect(resolvePaceSeason(value, seasons)?.number, value).toBe(18);
  });

  it('builds the view and fragment queries', () => {
    expect(paceQuery(18, null)).toBe('?view=pace&season=18');
    expect(paceQuery(17, 'Gamma', false)).toBe('?season=17&class=Gamma');
    expect(paceQuery(null, null, false)).toBe('');
  });
});
