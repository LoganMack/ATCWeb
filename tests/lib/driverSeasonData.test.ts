/**
 * The driver editor's season reads and writes (D2, BR1.1, BR1.4, BR3.2, BR9.5): narrow participation reads
 * filtered by the excluded rounds, the per-season override writes targeting one row, the prior veterans RPC,
 * and the shared current-season choice. fetch is stubbed; no network.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { resolveSupabaseEnv } from '../../src/lib/db/client';
import {
  deleteDriverSeasonCarNumber,
  deleteDriverSeasonClass,
  getDriverParticipatedSeasonIds,
  getDriverSeasonCarNumbersForSeasons,
  getSeasonParticipants,
  isUniqueViolation,
  upsertDriverSeasonCarNumber,
  upsertDriverSeasonClass,
} from '../../src/lib/db/drivers';
import { participationKey } from '../../src/lib/admin/driverSeasonEdit';
import { getPriorVeteranDriverIds } from '../../src/lib/db/seasonLeaders';
import { currentSeason } from '../../src/lib/results/shared';

const blocked = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = blocked;
});

const env = () =>
  resolveSupabaseEnv({
    runtime: {
      env: { PUBLIC_SUPABASE_URL: 'https://db.example.test', PUBLIC_SUPABASE_ANON_KEY: 'anon-key' },
    },
    session: null,
    viewAsVisitor: false,
  } as unknown as App.Locals);

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Answers every call with `reply` and records the method, decoded path and body. */
function stub(reply: unknown, status = 200): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({
      method: init?.method ?? 'GET',
      path: decodeURIComponent(url.pathname.split('/rest/v1/')[1] + url.search),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify(reply), { status });
  }) as unknown as typeof fetch;
  return calls;
}

describe('getDriverParticipatedSeasonIds', () => {
  it('reads only the driver’s own season and round ids and drops exhibition and test rounds', async () => {
    const calls = stub([
      { driver_id: 'd1', season_id: 's18', subsession_id: 10 },
      { driver_id: 'd1', season_id: 's18', subsession_id: 10 },
      { driver_id: 'd1', season_id: 's17', subsession_id: 20 },
      { driver_id: 'd1', season_id: 's16', subsession_id: 30 },
    ]);
    const seasons = await getDriverParticipatedSeasonIds(env(), 'd1', new Set([30]));
    expect([...seasons].sort()).toEqual(['s17', 's18']);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe(
      'race_score_results_public?select=driver_id,season_id,subsession_id&driver_id=eq.d1&order=subsession_id.asc,race_number.asc',
    );
  });

  it('gives no seasons for a driver with only exhibition results', async () => {
    stub([{ driver_id: 'd1', season_id: 's18', subsession_id: 30 }]);
    expect((await getDriverParticipatedSeasonIds(env(), 'd1', new Set([30]))).size).toBe(0);
  });
});

describe('getSeasonParticipants', () => {
  it('limits the read to the given seasons and keys pairs by driver and season', async () => {
    const calls = stub([
      { driver_id: 'd1', season_id: 's17', subsession_id: 20 },
      { driver_id: 'd2', season_id: 's17', subsession_id: 21 },
      { driver_id: 'd3', season_id: 's18', subsession_id: 30 },
    ]);
    const keys = await getSeasonParticipants(env(), ['s17', 's18', 's17'], new Set([21]));
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toContain('season_id=in.(s17,s18)&');
    expect(keys).toEqual(new Set([participationKey('d1', 's17'), participationKey('d3', 's18')]));
  });

  it('makes no request for no seasons', async () => {
    const calls = stub([]);
    expect((await getSeasonParticipants(env(), [], new Set())).size).toBe(0);
    expect((await getDriverSeasonCarNumbersForSeasons(env(), [])).length).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('override writes', () => {
  it('upserts a number override on the (driver, season) key', async () => {
    const row = { driver_id: 'd1', season_id: 's18', car_number: 7 };
    const calls = stub([row]);
    await upsertDriverSeasonCarNumber(env(), 'token', row);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].path).toBe('driver_season_car_numbers?on_conflict=driver_id,season_id');
    expect(calls[0].body).toEqual(row);
  });

  it('upserts a class override on the (driver, season) key', async () => {
    const row = { driver_id: 'd1', season_id: 's18', class_id: 2 };
    const calls = stub([row]);
    await upsertDriverSeasonClass(env(), 'token', row);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].path).toContain('driver_season_classes?on_conflict=driver_id,season_id');
  });

  it('deletes exactly one driver’s row in one season', async () => {
    // A 204 has no body, so this one is answered by hand.
    const calls: Call[] = [];
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({
        method: init?.method ?? 'GET',
        path: decodeURIComponent(url.pathname.split('/rest/v1/')[1] + url.search),
        body: undefined,
      });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    await deleteDriverSeasonCarNumber(env(), 'token', 'd1', 's17');
    await deleteDriverSeasonClass(env(), 'token', 'd1', 's17');
    expect(calls.map((c) => [c.method, c.path])).toEqual([
      ['DELETE', 'driver_season_car_numbers?driver_id=eq.d1&season_id=eq.s17'],
      ['DELETE', 'driver_season_classes?driver_id=eq.d1&season_id=eq.s17'],
    ]);
  });

  it('recognises the unique-violation refusal and nothing else', async () => {
    stub({ code: '23505', message: 'duplicate key' }, 409);
    const err = await upsertDriverSeasonCarNumber(env(), 'token', {
      driver_id: 'd1',
      season_id: 's18',
      car_number: 7,
    }).catch((e: unknown) => e);
    expect(isUniqueViolation(err)).toBe(true);
    expect(isUniqueViolation(new Error('Supabase upsert error 500 on driver_season_car_numbers: boom'))).toBe(
      false,
    );
    const fk = '{"code":"23503","message":"violates foreign key constraint"}';
    expect(isUniqueViolation(new Error(`Supabase upsert error 409 on driver_season_car_numbers: ${fk}`))).toBe(
      false,
    );
  });
});

describe('getPriorVeteranDriverIds', () => {
  it('calls the function with the season id and returns the ids', async () => {
    const calls = stub(['d1', 'd2']);
    const ids = await getPriorVeteranDriverIds(env(), 's18');
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: 'rpc/prior_veteran_driver_ids',
      body: { p_season_id: 's18' },
    });
    expect(ids).toEqual(new Set(['d1', 'd2']));
  });

  it('throws on a failed call so the card can show its unavailable state', async () => {
    stub({ message: 'boom' }, 500);
    await expect(getPriorVeteranDriverIds(env(), 's18')).rejects.toThrow(/prior_veteran_driver_ids/);
  });
});

describe('currentSeason', () => {
  const season = (number: number, name = `ATC${number}`, is_current = false) => ({
    number,
    name,
    is_current,
  });

  it('takes the championship season marked current', () => {
    expect(
      currentSeason([season(18), season(17, 'ATC17', true), season(19, 'Summer Cup', true)])?.number,
    ).toBe(17);
  });

  it('falls back to the newest championship season when none is marked current', () => {
    expect(currentSeason([season(16), season(18), season(17), season(20, 'Zd Cup')])?.number).toBe(18);
  });

  it('gives null when there is no championship season', () => {
    expect(currentSeason([season(3, 'Winter Cup', true)])).toBeNull();
    expect(currentSeason([])).toBeNull();
  });
});
