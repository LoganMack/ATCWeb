/**
 * Liveries by Season on a driver's admin page: whose liveries it reads and writes, what it logs, and who may use it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  adminLiveryIntent,
  handleDriverLiveryIntent,
  liveryLogDetails,
  loadDriverLiveries,
} from '../../src/lib/admin/driverLiveries';
import { driverOnlyLiveryPaths, LIVERY_PROFILE_INTENTS } from '../../src/lib/liveries';

const env = { url: 'https://project.example.test', anonKey: 'anon-key' };
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const LIVERY = '22222222-2222-4222-8222-222222222222';
const SEASON = '33333333-3333-4333-8333-333333333333';
const CAR = 'Audi RS3 LMS Gen2 TCR';
const admin = { accessToken: 'admin-token', actor: { id: 'admin', name: 'Admin' } };
const driver = { id: 'd1', name: 'Ann Vale' };
const seasonName = (id: string) => (id === SEASON ? 'ATC19' : id);

afterEach(() => vi.unstubAllGlobals());

interface Call {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

/** Answers the account read with `accounts`, and everything else with `answer`. */
function stub(accounts: unknown[], answer: (call: Call) => Response = () => new Response('[{"id":"x"}]')) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? 'GET',
      url: String(url),
      auth: new Headers(init.headers).get('Authorization'),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return call.url.includes('/profiles?') ? new Response(JSON.stringify(accounts)) : answer(call);
  });
  return calls;
}
const form = (fields: Record<string, string>) => ({ get: (name: string) => fields[name] ?? null });
const logs = (calls: Call[]) => calls.filter((c) => c.url.includes('/activity_log')).map((c) => c.body);

describe('reading', () => {
  it("reads the driver's account's liveries, not the Admin's", async () => {
    const calls = stub([{ id: ACCOUNT }], () => new Response('[]'));
    const shown = await loadDriverLiveries(env, 'admin-token', 'd1');
    expect(shown.hasAccount).toBe(true);
    expect(calls[0].url).toContain('profiles?select=id&driver_id=eq.d1');
    const read = calls.find((c) => c.url.includes('/liveries?'));
    expect(read?.url).toContain(`profile_id=eq.${ACCOUNT}`);
    expect(read?.auth).toBe('Bearer admin-token');
  });

  it('reads those kept for a driver without an account, and tells that apart from a failed read', async () => {
    const calls = stub([], () => new Response('[]'));
    expect(await loadDriverLiveries(env, 'admin-token', 'd1')).toMatchObject({ hasAccount: false });
    expect(calls.find((c) => c.url.includes('/liveries?'))?.url).toContain(
      'profile_id=is.null&driver_id=eq.d1',
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    expect(await loadDriverLiveries(env, 'admin-token', 'd1')).toEqual({ hasAccount: true, data: null });
  });
});

describe('changing', () => {
  const upload = { livery_id: LIVERY, season_id: SEASON, car_name: CAR, tga_name: 'a.tga', tga_size: '9' };

  it("files an upload under the driver's account and logs it", async () => {
    const calls = stub([{ id: ACCOUNT }]);
    const result = await handleDriverLiveryIntent(
      env,
      admin,
      driver,
      'create-livery',
      form(upload),
      seasonName,
    );
    expect(result.ok).toBe(true);
    const insert = calls.find((c) => c.url.endsWith('/rest/v1/liveries'));
    expect(insert).toMatchObject({ method: 'POST', body: { id: LIVERY, profile_id: ACCOUNT } });
    expect(logs(calls)).toHaveLength(1);
    expect(JSON.stringify(logs(calls))).toContain('Uploaded a livery for ATC19');
  });

  it("signs uploads into the driver's folder, and logs nothing yet", async () => {
    const calls = stub([{ id: ACCOUNT }], (c) =>
      c.url.includes('/upload/sign/') ? new Response('{"url":"/signed"}') : new Response('[]'),
    );
    const fields = { ...upload, thumb_type: 'image/webp', preview_type: 'image/webp' };
    const result = await handleDriverLiveryIntent(
      env,
      admin,
      driver,
      'prepare-livery',
      form(fields),
      seasonName,
    );
    expect(result.ok).toBe(true);
    const signed = calls.filter((c) => c.url.includes('/upload/sign/'));
    expect(signed).toHaveLength(3);
    expect(signed.every((c) => c.url.includes(`/liveries/${ACCOUNT}/`))).toBe(true);
    expect(logs(calls)).toEqual([]);
  });

  it('logs nothing for a refused change', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const calls = stub([{ id: ACCOUNT }], () => new Response('{"code":"42501"}', { status: 403 }));
    const fields = form({ livery_id: LIVERY, livery_name: 'Night' });
    const result = await handleDriverLiveryIntent(env, admin, driver, 'set-livery-name', fields, seasonName);
    expect(result.ok).toBe(false);
    expect(logs(calls)).toEqual([]);
  });

  it("keeps an upload with a driver who has no account, in the driver's folder", async () => {
    const calls = stub([], (c) =>
      c.url.includes('/upload/sign/') ? new Response('{"url":"/signed"}') : new Response('[]'),
    );
    const run = (intent: 'prepare-livery' | 'create-livery') =>
      handleDriverLiveryIntent(
        env,
        admin,
        driver,
        intent,
        form({ ...upload, thumb_type: 'image/webp', preview_type: 'image/webp' }),
        seasonName,
      );
    expect((await run('prepare-livery')).ok).toBe(true);
    const signed = calls.filter((c) => c.url.includes('/upload/sign/'));
    expect(signed).toHaveLength(3);
    expect(signed.every((c) => c.url.includes('/liveries/d1/'))).toBe(true);
    expect((await run('create-livery')).ok).toBe(true);
    expect(calls.find((c) => c.url.endsWith('/rest/v1/liveries'))?.body).toMatchObject({
      profile_id: null,
      driver_id: 'd1',
    });
    expect(logs(calls)).toHaveLength(1);
  });

  it("finds a livery's files in the folder it was uploaded to, after an account got it", async () => {
    const row = { id: LIVERY, folder: 'd1', tga_name: 'a.tga', mip_name: null };
    const calls = stub([{ id: ACCOUNT }], () => new Response(JSON.stringify([row])));
    const result = await handleDriverLiveryIntent(
      env,
      admin,
      driver,
      'delete-livery',
      form({ livery_id: LIVERY }),
      seasonName,
    );
    expect(result.ok).toBe(true);
    const removed = calls.find((c) => c.method === 'DELETE' && c.url.includes('/storage/'));
    expect((removed?.body as { prefixes: string[] }).prefixes[0]).toBe(`d1/${LIVERY}/base.tga.gz`);
  });

  it("lists every file of a deleted driver's own liveries", async () => {
    const calls = stub([], () => new Response(JSON.stringify([{ id: LIVERY, folder: 'd1' }])));
    const paths = await driverOnlyLiveryPaths(env, 'admin-token', 'd1');
    expect(calls[0].url).toContain('profile_id=is.null&driver_id=eq.d1');
    expect(paths).toEqual(['base.tga.gz', 'spec.mip.gz', 'thumb', 'preview'].map((f) => `d1/${LIVERY}/${f}`));
  });

  it('describes every change, and no read', () => {
    const fields = form({ season_id: SEASON, car_name: CAR, livery_name: ' Night ' });
    const said = LIVERY_PROFILE_INTENTS.filter((i) => liveryLogDetails(i, fields, seasonName) !== null);
    expect(said).toEqual([
      'create-livery',
      'set-livery-mip',
      'set-livery-season',
      'set-livery-car',
      'set-livery-name',
      'set-livery-active',
      'delete-livery',
    ]);
    expect(liveryLogDetails('set-livery-name', fields, seasonName)).toBe('Named a livery "Night"');
    expect(liveryLogDetails('set-livery-name', form({ livery_name: '' }), seasonName)).toBe(
      "Cleared a livery's name",
    );
    expect(adminLiveryIntent('delete-livery')).toBe('delete-livery');
    expect(adminLiveryIntent('delete')).toBeNull();
  });
});

describe('the page', () => {
  const PAGES = import.meta.glob('/src/pages/admin/drivers/*.astro', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  const PAGE = PAGES['/src/pages/admin/drivers/[id].astro'];

  it('reads and changes liveries for full Admins only', () => {
    expect(PAGE).toMatch(/const liveries = !isNew && id && fullAdmin \? await loadDriverLiveries/);
    expect(PAGE).toMatch(/const target = fullAdmin \? await getDriverById/);
    expect(PAGE).toContain('{liveries && !d.is_ai && <AdminLiveries liveries={liveries} />}');
  });
});
