/**
 * GET /api/poll-card (poll voting FR10, W5, BR7.2): it asks poll_card as the viewer (their session, or the anon
 * key with the browser's voter token), answers `{ poll }` with private, no-store, never sets a cookie, and
 * answers `{ poll: null }` when there is no poll or the call fails. fetch is stubbed; no network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../src/pages/api/poll-card';

const RUNTIME = {
  env: { PUBLIC_SUPABASE_URL: 'https://db.example.test', PUBLIC_SUPABASE_ANON_KEY: 'anon-key' },
};
const TOKEN = 'A'.repeat(43);
const POLL = { id: 'p1', title: 'Best car', description: 'Pick one', closes_at: '2026-12-06T12:00:00+00:00' };

function ctx(session: unknown, cookie: string | null = null) {
  return {
    locals: { session, runtime: RUNTIME },
    request: { headers: new Headers(cookie ? { cookie } : {}) },
  } as unknown as Parameters<typeof GET>[0];
}

type Call = { url: string; auth: string | null; body: Record<string, unknown> };

function stubFetch(response: () => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({ url: String(input), auth: headers.get('Authorization'), body: JSON.parse(String(init.body)) });
    return response();
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function read(res: Response) {
  return { status: res.status, cache: res.headers.get('Cache-Control'), cookie: res.headers.get('Set-Cookie'), body: await res.json() };
}

describe('GET /api/poll-card', () => {
  it('asks as a logged-out browser with its voter token and returns the card', async () => {
    const calls = stubFetch(() => new Response(JSON.stringify(POLL)));
    const res = await read(await GET(ctx(null, `theme=dark; atc_voter=${TOKEN}`)));
    expect(res).toEqual({
      status: 200,
      cache: 'private, no-store',
      cookie: null,
      body: { poll: { id: 'p1', title: 'Best car', description: 'Pick one', closesAt: POLL.closes_at } },
    });
    expect(calls).toEqual([
      { url: 'https://db.example.test/rest/v1/rpc/poll_card', auth: 'Bearer anon-key', body: { p_voter_token: TOKEN } },
    ]);
  });

  it('treats a logged-out browser with no cookie as not having voted, and never creates one', async () => {
    const calls = stubFetch(() => new Response(JSON.stringify(POLL)));
    const res = await read(await GET(ctx(null)));
    expect(res.cookie).toBeNull();
    expect(res.body.poll.id).toBe('p1');
    expect(calls[0].body).toEqual({ p_voter_token: null });
  });

  it('asks as the signed-in account and never sends a voter token for it', async () => {
    const calls = stubFetch(() => new Response(JSON.stringify(POLL)));
    await GET(ctx({ user: { id: 'u1' }, profile: null, accessToken: 'user-jwt' }, `atc_voter=${TOKEN}`));
    expect(calls[0].auth).toBe('Bearer user-jwt');
    expect(calls[0].body).toEqual({ p_voter_token: null });
  });

  it('answers no poll when every open poll has the viewer’s vote', async () => {
    stubFetch(() => new Response('null'));
    const res = await read(await GET(ctx(null)));
    expect(res).toMatchObject({ status: 200, cache: 'private, no-store', body: { poll: null } });
  });

  it('answers no poll, logged, when the call fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubFetch(() => new Response('{"message":"boom"}', { status: 500 }));
    const res = await read(await GET(ctx(null)));
    expect(res).toMatchObject({ status: 200, cache: 'private, no-store', cookie: null, body: { poll: null } });
    expect(error).toHaveBeenCalled();
  });
});
