/**
 * Quick kudos data access (src/lib/kudos.ts; 20261222130000_quick_kudos.sql): the give and details RPC bodies,
 * refusals surfacing as errors, the label for a kudos with no lap or turn, and a driver's own kudos marked
 * self_given from the involving read. fetch is stubbed; no network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  giveQuickKudos,
  isKudosId,
  kudosWhereLabel,
  toKudosEntries,
  updateKudosDetails,
  type KudosFeedRow,
} from '../../src/lib/kudos';
import type { SupabaseEnv } from '../../src/lib/db/client';

const blocked = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = blocked;
  vi.restoreAllMocks();
});

const ENV: SupabaseEnv = { url: 'https://db.example.test', anonKey: 'anon-key' };
const KUDOS_ID = '11111111-2222-4333-8444-555555555555';
const DRIVER = '99999999-0000-0000-0000-000000000872';

function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}

describe('giveQuickKudos', () => {
  it('calls give_quick_kudos with the caller token and returns the kudos id', async () => {
    const calls = stubFetch(200, KUDOS_ID);
    const id = await giveQuickKudos(ENV, 'user-token', {
      subsession_id: 77,
      session: 'race:2',
      driver_id: DRIVER,
    });
    expect(id).toBe(KUDOS_ID);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://db.example.test/rest/v1/rpc/give_quick_kudos');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer user-token');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      p_subsession_id: 77,
      p_session: 'race:2',
      p_driver_id: DRIVER,
    });
  });

  it('throws with the database message when the call is refused', async () => {
    stubFetch(400, { message: 'cannot give yourself kudos' });
    await expect(
      giveQuickKudos(ENV, 'user-token', { subsession_id: 77, session: 'race:1', driver_id: DRIVER }),
    ).rejects.toThrow(/400 on give_quick_kudos: .*cannot give yourself kudos/);
  });

  it('throws when the network fails', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('network down');
    }) as typeof fetch;
    await expect(
      giveQuickKudos(ENV, 'user-token', { subsession_id: 77, session: 'race:1', driver_id: DRIVER }),
    ).rejects.toThrow('network down');
  });
});

describe('updateKudosDetails', () => {
  it('sends every field to update_kudos_details', async () => {
    const calls = stubFetch(200, KUDOS_ID);
    await updateKudosDetails(ENV, 'user-token', KUDOS_ID, {
      session: 'race:1',
      lap: 4,
      turn: 'T3',
      description: 'Side by side',
      clip_url: null,
      driver_ids: [DRIVER],
    });
    expect(calls[0].url).toBe('https://db.example.test/rest/v1/rpc/update_kudos_details');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      p_kudos_id: KUDOS_ID,
      p_session: 'race:1',
      p_lap: 4,
      p_turn: 'T3',
      p_description: 'Side by side',
      p_clip_url: null,
      p_driver_ids: [DRIVER],
    });
  });

  it('throws when someone else’s kudos is refused', async () => {
    stubFetch(400, { message: 'not your kudos' });
    await expect(
      updateKudosDetails(ENV, 'user-token', KUDOS_ID, {
        session: 'race:1',
        lap: 4,
        turn: 'T3',
        description: null,
        clip_url: null,
        driver_ids: [DRIVER],
      }),
    ).rejects.toThrow(/not your kudos/);
  });
});

describe('kudosWhereLabel', () => {
  it('names the session, lap and turn when they are set', () => {
    expect(kudosWhereLabel({ session: 'race:2', lap: 5, turn: '3' })).toBe('Race 2 · Lap 5 · Turn 3');
  });

  it('names only the session for a quick kudos with no lap or turn', () => {
    expect(kudosWhereLabel({ session: 'race:1', lap: null, turn: null })).toBe('Race 1');
    expect(kudosWhereLabel({ session: 'qualifying:0', lap: null, turn: null })).toBe('Qualifying');
  });

  it('keeps lap 0', () => {
    expect(kudosWhereLabel({ session: 'practice:0', lap: 0, turn: 'Esses' })).toBe(
      'Practice · Lap 0 · Turn Esses',
    );
  });
});

describe('isKudosId', () => {
  it('accepts a UUID and refuses anything else', () => {
    expect(isKudosId(KUDOS_ID)).toBe(true);
    expect(isKudosId('')).toBe(false);
    expect(isKudosId('1; drop table kudos')).toBe(false);
  });
});

describe('toKudosEntries self_given', () => {
  const row = (isGiver: boolean | undefined): KudosFeedRow => ({
    id: KUDOS_ID,
    subsession_id: 77,
    session: 'race:1',
    lap: null,
    turn: null,
    description: null,
    clip_url: null,
    author_id: 'a',
    author_name: 'Al',
    created_at: '2026-12-22T00:00:00Z',
    kudos_drivers: [],
    involved_match: isGiver === undefined ? undefined : [{ driver_id: DRIVER, is_giver: isGiver }],
  });

  it('marks a kudos the driver gave themselves', () => {
    expect(toKudosEntries([row(true)])[0].self_given).toBe(true);
    expect(toKudosEntries([row(false)])[0].self_given).toBe(false);
  });

  it('leaves self_given off for reads without the involving filter', () => {
    expect('self_given' in toKudosEntries([row(undefined)])[0]).toBe(false);
  });
});
