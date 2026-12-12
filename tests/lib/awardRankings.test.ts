/**
 * Award season rankings (pace-numbers-awards FR5.4, FR5.7, BR5.1-BR5.4): one competition ranker for every
 * category, whose first tie group is exactly the season's winner. The ATC17 case reuses the awards parity
 * fixture with every read mocked; no network.
 */
import { describe, expect, it, vi } from 'vitest';
import * as fixture from './awardsFixture';

vi.mock('../../src/lib/results/rows', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/results/rows')>()),
  driversSelect: vi.fn(async () => fixture.inputs.drivers),
  getRaceScoresForSeasonsBulk: vi.fn(async () => fixture.scores),
}));
vi.mock('../../src/lib/db/rounds', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/db/rounds')>()),
  getStandingsExcludedRoundIds: vi.fn(async () => fixture.exhibitionIds),
}));
vi.mock('../../src/lib/results/rounds', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/results/rounds')>()),
  getAllRounds: vi.fn(async () => fixture.inputs.seasonRounds),
}));
vi.mock('../../src/lib/db/seasons', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/db/seasons')>()),
  getScoringRulesets: vi.fn(async () => fixture.inputs.rulesets),
}));
vi.mock('../../src/lib/db/circuits', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/db/circuits')>()),
  getCircuits: vi.fn(async () => fixture.circuits),
  getAllCircuitLayouts: vi.fn(async () => fixture.layouts),
}));
vi.mock('../../src/lib/results/extendedStats', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/results/extendedStats')>()),
  getCuratedRaceResultsWithLapStatsBulk: vi.fn(async () => ({
    rawResults: fixture.inputs.rawResults,
    lapStats: fixture.inputs.lapStats,
  })),
}));
vi.mock('../../src/lib/db/penalties', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/db/penalties')>()),
  getPenaltiesForSubsessions: vi.fn(async () => fixture.penalties),
}));
vi.mock('../../src/lib/results/layoutLaps', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/results/layoutLaps')>()),
  getRoundLayoutsForSubsessions: vi.fn(async () => fixture.roundLayouts),
}));

import { computeSeasonAwardsHistory, rookieCandidatesBySeason } from '../../src/lib/results/awards';
import {
  rankCompetition,
  rankDriverValues,
  rankingWinner,
  rankMarginObservations,
} from '../../src/lib/results/awardRankings';
import { AWARD_CATEGORIES, seasonAwardsField } from '../../src/lib/awardCategories';
import type { MarginObservation } from '../../src/lib/results/awardMetrics';
import type { DriverBasic } from '../../src/lib/results/rows';
import type { SupabaseEnv } from '../../src/lib/db/client';

const driver = (id: string, name: string): DriverBasic => ({
  id,
  name,
  car_number: null,
  photo_url: null,
  iracing_cust_id: null,
  is_rookie: false,
  nationality_1: null,
  nationality_2: null,
  is_ai: false,
});
const drivers = [
  driver('d', 'Dan Diaz'),
  driver('b', 'Bea Brown'),
  driver('c', 'Cy Cole'),
  driver('a', 'Ann Abbott'),
  driver('e', 'Eve Evans'),
];
const byId = new Map(drivers.map((d) => [d.id, d]));

describe('rankCompetition (BR5.2)', () => {
  it('gives competition positions 1, 2, 2, 4, with A-Z inside a tie', () => {
    const ranked = rankDriverValues(
      [
        ['d', 5],
        ['c', 8],
        ['a', 8],
        ['b', 10],
        ['ai-entrant', 99],
      ],
      byId,
      'max',
    );
    expect(ranked.map((e) => `${e.position} ${e.driver.id} ${e.value}`)).toEqual([
      '1 b 10',
      '2 a 8',
      '2 c 8',
      '4 d 5',
    ]);
  });

  it('ranks least first for Consistency and Defender', () => {
    const ranked = rankCompetition(
      [
        { driver: byId.get('a')!, value: 3.5 },
        { driver: byId.get('b')!, value: 2.25 },
        { driver: byId.get('c')!, value: 2.25 },
      ],
      'min',
    );
    expect(ranked.map((e) => `${e.position} ${e.driver.id}`)).toEqual(['1 b', '1 c', '3 a']);
    expect(rankingWinner(ranked)).toEqual({ drivers: [byId.get('b'), byId.get('c')], value: 2.25 });
  });

  it('gives an empty list, and no winner, for a season with no candidates', () => {
    expect(rankDriverValues([], byId, 'max')).toEqual([]);
    expect(rankMarginObservations([], byId, 'max')).toEqual([]);
    expect(rankingWinner([])).toBeNull();
  });
});

describe('rankMarginObservations (BR5.4)', () => {
  const obs = (driverId: string, margin: number, subsessionId: number, raceNumber = 1): MarginObservation => ({
    driverId,
    classId: 1,
    margin,
    subsessionId,
    raceNumber,
    trackName: `Track ${subsessionId}`,
  });
  const observations = [
    obs('a', 5000, 1),
    obs('b', 9000, 2),
    obs('a', 9000, 3, 2),
    obs('a', 9000, 4),
    obs('c', 1200, 5),
    obs('b', 1200, 6),
  ];

  it("lists each driver once at their best margin, with every race where they hit it", () => {
    const dominator = rankMarginObservations(observations, byId, 'max');
    expect(dominator.map((e) => `${e.position} ${e.driver.id} ${e.value}`)).toEqual([
      '1 a 9000',
      '1 b 9000',
      '3 c 1200',
    ]);
    expect(dominator[0].races?.map((r) => `${r.subsessionId}:${r.raceNumber}`)).toEqual(['3:2', '4:1']);
  });

  it('ranks Defender by each driver’s smallest margin', () => {
    const defender = rankMarginObservations(observations, byId, 'min');
    expect(defender.map((e) => `${e.position} ${e.driver.id} ${e.value}`)).toEqual([
      '1 b 1200',
      '1 c 1200',
      '3 a 5000',
    ]);
  });
});

describe('rookieCandidatesBySeason (BR5.3)', () => {
  it('excludes a driver who reached 3 appearances in an earlier season, counting no exhibitions', () => {
    const seasons = [
      { id: 's2', number: 2 },
      { id: 's1', number: 1 },
    ];
    const row = (season_id: string, subsession_id: number, driver_id: string) => ({
      season_id,
      subsession_id,
      driver_id,
    });
    const scores = [
      // Season 1: veteran raced 3 rounds; part-timer 2 rounds plus an exhibition (99).
      ...[10, 11, 12].map((id) => row('s1', id, 'veteran')),
      ...[10, 11, 99].map((id) => row('s1', id, 'part-timer')),
      // Season 2: everyone races.
      row('s2', 20, 'veteran'),
      row('s2', 20, 'part-timer'),
      row('s2', 20, 'newcomer'),
    ];
    const candidates = rookieCandidatesBySeason(seasons, scores, new Set([99]));
    expect([...candidates.get('s1')!].sort()).toEqual(['part-timer', 'veteran']);
    expect([...candidates.get('s2')!].sort()).toEqual(['newcomer', 'part-timer']);
  });
});

describe('rankings agree with the winners on ATC17 (FR5.7, BR5.1)', () => {
  it("makes every category's first tie group exactly that season's winner", async () => {
    const env = { url: 'https://db.example.test', anonKey: 'anon' } as SupabaseEnv;
    const [awards] = await computeSeasonAwardsHistory(env, [fixture.season]);
    for (const category of AWARD_CATEGORIES) {
      const ranking = awards.rankings[category];
      expect(ranking.length, category).toBeGreaterThan(0);
      const top = ranking.filter((e) => e.position === 1);
      const winner = awards[seasonAwardsField(category)];
      expect(winner, category).not.toBeNull();
      if (category === 'dominator' || category === 'defender') {
        const margin = awards[category]!;
        expect(margin.value).toBe(top[0].value);
        expect(margin.entries.map((e) => `${e.driver.id}@${e.subsessionId}:${e.raceNumber}`)).toEqual(
          top.flatMap((e) => e.races!.map((r) => `${e.driver.id}@${r.subsessionId}:${r.raceNumber}`)),
        );
      } else {
        const simple = winner as { value: number; drivers: { id: string }[] };
        expect(simple.value, category).toBe(top[0].value);
        expect(simple.drivers.map((d) => d.id), category).toEqual(top.map((e) => e.driver.id));
      }
      // Positions never go down the list and always follow competition ranking.
      ranking.forEach((e, i) => {
        if (i > 0 && e.value !== ranking[i - 1].value) expect(e.position, category).toBe(i + 1);
      });
    }
    expect(awards.ironman?.maxPossibleKm).toBe(awards.ironmanMaxPossibleKm);
  });
});
