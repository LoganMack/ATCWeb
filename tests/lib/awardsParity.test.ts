/**
 * The awards page's twelve computed awards on a full real season (ATC17), pinned so moving the shared
 * calculations into awardMetrics.ts (D3) cannot change what the page shows. The values below were taken from
 * computeSeasonAwardsHistory before the extraction. Every read is mocked; no network.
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

import { computeSeasonAwardsHistory, type SeasonAwards } from '../../src/lib/results/awards';
import type { SupabaseEnv } from '../../src/lib/db/client';

const env = { url: 'https://db.example.test', anonKey: 'anon' } as SupabaseEnv;

/** Each award's value and winners, rounded so float noise in a refactor never hides a real change. */
function summarise(a: SeasonAwards) {
  const simple = (w: { value: number; drivers: { id: string }[] } | null) =>
    w ? { value: Math.round(w.value * 1e6) / 1e6, ids: w.drivers.map((d) => d.id) } : null;
  const margin = (
    w: {
      value: number;
      entries: { driver: { id: string }; subsessionId: number; raceNumber: number }[];
    } | null,
  ) =>
    w
      ? { value: w.value, entries: w.entries.map((e) => `${e.driver.id}@${e.subsessionId}:${e.raceNumber}`) }
      : null;
  return {
    rookie: simple(a.rookieOfTheSeason),
    sublimeFinesse: simple(a.sublimeFinesse),
    leader: simple(a.leader),
    ironman: a.ironman
      ? { ...simple(a.ironman), possible: Math.round(a.ironman.maxPossibleKm * 1e6) / 1e6 }
      : null,
    consistency: simple(a.consistency),
    bonusFeature: simple(a.bonusFeature),
    nakedAggression: simple(a.nakedAggression),
    speedDemon: simple(a.speedDemon),
    dominator: margin(a.dominator),
    defender: margin(a.defender),
    enduranceSpecialist: simple(a.enduranceSpecialist),
    sprintSpecialist: simple(a.sprintSpecialist),
  };
}

describe('computeSeasonAwardsHistory on ATC17', () => {
  it('gives the same twelve awards as before the shared helpers were extracted', async () => {
    const [awards] = await computeSeasonAwardsHistory(env, [fixture.season]);
    expect(awards).toBeDefined();
    expect(summarise(awards)).toEqual(EXPECTED);
  });
});

// Captured from computeSeasonAwardsHistory before the extraction (ATC17 plus the fixture's made-up layouts).
const EXPECTED = {
  rookie: { value: 1944, ids: ['49a39606-296b-45ee-8d80-9fb425977a92'] },
  sublimeFinesse: { value: 191.424242, ids: ['e9e0cec6-1910-4274-883e-b55e68794a6b'] },
  leader: { value: 153, ids: ['e33ca879-3092-4d73-9dff-19de78e0c7a4'] },
  ironman: { value: 1827.25, ids: ['7b58a261-3b8f-42c2-870f-5c6432f475d6'], possible: 1835.25 },
  consistency: { value: 2.9375, ids: ['49a39606-296b-45ee-8d80-9fb425977a92'] },
  bonusFeature: { value: 44, ids: ['49a39606-296b-45ee-8d80-9fb425977a92'] },
  nakedAggression: { value: 52, ids: ['7d8fb73c-1db0-4ff8-9f17-b0a6d083a6bf'] },
  speedDemon: { value: 9, ids: ['49a39606-296b-45ee-8d80-9fb425977a92'] },
  dominator: { value: 256618, entries: ['fdcd6a29-5e48-4594-b316-02894df03b6f@85841958:1'] },
  defender: { value: 1234, entries: ['590dd4a5-b0ed-41de-aca0-e52858e8309e@85153925:1'] },
  enduranceSpecialist: { value: 1442, ids: ['49a39606-296b-45ee-8d80-9fb425977a92'] },
  sprintSpecialist: { value: 767, ids: ['49a39606-296b-45ee-8d80-9fb425977a92'] },
};
