/**
 * The CSV imports' car number matching under the shared resolver (BR2.1, BR2.4, D1, D2): the current season
 * matches today's numbers, a finished season matches only drivers who took part in it (override first, then
 * today's number), and a stale override never matches. Every database call is mocked; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/db/client', () => ({
  restGet: vi.fn(),
  restGetAll: vi.fn(),
  restGetAuthed: vi.fn(),
  restPost: vi.fn(),
  restPatch: vi.fn(),
  restDelete: vi.fn(),
  withAccessToken: (env: object, accessToken: string) => ({ ...env, accessToken }),
}));
vi.mock('../../src/lib/db/circuits', () => ({ getCircuits: vi.fn() }));
vi.mock('../../src/lib/db/seasons', () => ({ getSeasons: vi.fn() }));
vi.mock('../../src/lib/db/events', () => ({ getEvents: vi.fn() }));
vi.mock('../../src/lib/db/drivers', () => ({
  getAllDriverSeasonCarNumbers: vi.fn(),
  getSeasonParticipants: vi.fn(),
}));
vi.mock('../../src/lib/db/rounds', () => ({
  getStandingsExcludedRoundIds: vi.fn(async () => new Set([555])),
}));

import { restGet, restGetAuthed, restPost } from '../../src/lib/db/client';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { getCircuits } from '../../src/lib/db/circuits';
import { getSeasons } from '../../src/lib/db/seasons';
import { getEvents } from '../../src/lib/db/events';
import { getAllDriverSeasonCarNumbers, getSeasonParticipants } from '../../src/lib/db/drivers';
import { importPracticeResultsCsv, resolveDriverByCarNumberForSeason } from '../../src/lib/raceResultsImport';

const env = { url: 'https://example.test', anonKey: 'test-anon-key' } as unknown as SupabaseEnv;

const drivers = [
  { id: 'ann', name: 'Ann', car_number: 7, iracing_cust_id: 1001 },
  { id: 'bob', name: 'Bob', car_number: 12, iracing_cust_id: 1002 },
  { id: 'cat', name: 'Cat', car_number: 31, iracing_cust_id: 1003 },
];
// Ann raced ATC16 as #70; Bob raced ATC16 on his own number; Cat never raced ATC16 but has a stale #12 there.
const overrides = new Map([
  ['ann:s16', 70],
  ['cat:s16', 12],
]);
const eligibility = { currentSeasonId: 's17', participants: new Set(['ann:s16', 'bob:s16']) };

describe('resolveDriverByCarNumberForSeason', () => {
  it('matches today’s number in the current season', () => {
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's17', 31, eligibility)).toBe(drivers[2]);
  });

  it('matches the override, then today’s number, in a finished season the driver took part in', () => {
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's16', 70, eligibility)).toBe(drivers[0]);
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's16', 12, eligibility)).toBe(drivers[1]);
    // Ann's own number does not apply in a season she raced under an override.
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's16', 7, eligibility)).toBeUndefined();
  });

  it('matches nobody in a finished season the driver did not take part in', () => {
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's16', 31, eligibility)).toBeUndefined();
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's15', 7, eligibility)).toBeUndefined();
  });

  it('ignores a stale override, so it cannot take another driver’s number', () => {
    // Cat's stale #12 in ATC16 never wins over Bob, who raced it.
    expect(resolveDriverByCarNumberForSeason(drivers, overrides, 's16', 12, eligibility)).toBe(drivers[1]);
  });
});

describe('importPracticeResultsCsv with season numbers', () => {
  const HEADER = ['import_key', 'circuit_name', 'season_name', 'event_date', 'driver_car_number', 'laps'];
  const csv = (car: string) => ['k1', 'Road America', 'ATC16', '2025-05-03', car, '10'];

  beforeEach(() => {
    vi.mocked(getCircuits).mockResolvedValue([{ id: 'c1', name: 'Road America' }] as never);
    vi.mocked(getSeasons).mockResolvedValue([
      { id: 's17', name: 'ATC17', number: 17, is_current: true },
      { id: 's16', name: 'ATC16', number: 16, is_current: false },
    ] as never);
    vi.mocked(getEvents).mockResolvedValue([] as never);
    vi.mocked(getAllDriverSeasonCarNumbers).mockResolvedValue([
      { driver_id: 'ann', season_id: 's16', car_number: 70 },
    ] as never);
    vi.mocked(getSeasonParticipants).mockResolvedValue(new Set(['ann:s16']));
    vi.mocked(restGet).mockResolvedValue(drivers as never);
    vi.mocked(restGetAuthed).mockResolvedValue([] as never);
    vi.mocked(restPost).mockResolvedValue(undefined as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('matches a number written with leading zeroes to the same car (driver-profile-redesign FR2.6)', async () => {
    const outcome = await importPracticeResultsCsv(env, 'token', [HEADER, csv('070')]);
    expect(outcome).toEqual({ imported: 1, skipped: 0 });
  });

  it('reads participation once, for the upload’s season only, and skips a driver who did not race it', async () => {
    const outcome = await importPracticeResultsCsv(env, 'token', [HEADER, csv('70'), csv('12')]);
    expect(getSeasonParticipants).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getSeasonParticipants).mock.calls[0][1]).toEqual(['s16']);
    expect(vi.mocked(getSeasonParticipants).mock.calls[0][2]).toEqual(new Set([555]));
    // #70 is Ann's ATC16 override; Bob's #12 does not match, as Bob has no ATC16 results.
    expect(outcome).toEqual({ imported: 1, skipped: 1 });
  });
});
