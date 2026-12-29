/** The Spotter Guide render script's endpoints: their own key, the jobs, saving a picture and the clean-up. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearStaleSpotterRenders,
  getSpotterJobs,
  isWebp,
  saveSpotterRender,
} from '../../src/lib/spotterRenders';
import { GET } from '../../src/pages/api/spotter/jobs';
import { DELETE, POST } from '../../src/pages/api/spotter/renders';

const env = { url: 'https://db.test', serviceKey: 'service', botToken: 'spotter' };
const LIVERY = '54000000-0000-4000-8000-000000000001';
const PRINT = 'a'.repeat(32);
const row = {
  livery_id: LIVERY,
  file_path: `u/${LIVERY}/base.tga.gz`,
  car_name: 'Audi RS3 LMS Gen2 TCR',
  car_number: 5,
  fingerprint: PRINT,
};
const webp = () => {
  const bytes = new Uint8Array(40);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  bytes.set(new TextEncoder().encode('WEBP'), 8);
  return bytes;
};

function stub(answer: (url: string) => unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(answer(url)), { status });
  });
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('jobs', () => {
  it('gives each job a paint link and never its storage path', async () => {
    const calls = stub((url) =>
      url.includes('/rpc/') ? [row] : [{ path: row.file_path, signedURL: '/object/sign/liveries/x?token=t' }],
    );
    const { jobs, remaining } = await getSpotterJobs(env);
    const { file_path: _path, ...job } = row;
    expect(jobs).toEqual([
      { ...job, paint_url: 'https://db.test/storage/v1/object/sign/liveries/x?token=t' },
    ]);
    expect(remaining).toBe(0);
    expect(calls).toHaveLength(2);
  });

  it('leaves out a job whose paint is missing, and caps one answer at 40', async () => {
    stub((url) =>
      url.includes('/rpc/')
        ? Array.from({ length: 50 }, (_, i) => ({ ...row, file_path: `p${i}` }))
        : [
            { path: 'p0', signedURL: null },
            { path: 'p1', signedURL: '/ok' },
          ],
    );
    const { jobs, remaining } = await getSpotterJobs(env);
    expect(jobs).toHaveLength(1);
    expect(remaining).toBe(10);
  });

  it('signs nothing when there is nothing to make', async () => {
    const calls = stub(() => []);
    expect(await getSpotterJobs(env)).toEqual({ jobs: [], remaining: 0 });
    expect(calls).toHaveLength(1);
  });
});

describe('saving a picture', () => {
  it('stores the file, then records it', async () => {
    const calls = stub((url) => (url.includes('/rpc/') ? true : {}));
    expect(await saveSpotterRender(env, LIVERY, PRINT, webp())).toBe('saved');
    expect(calls.map((c) => c.url)).toEqual([
      `https://db.test/storage/v1/object/spotter-cars/${LIVERY}/${PRINT}.webp`,
      'https://db.test/rest/v1/rpc/save_spotter_render',
    ]);
  });

  it('says when the livery changed meanwhile', async () => {
    stub((url) => (url.includes('/rpc/') ? false : {}));
    expect(await saveSpotterRender(env, LIVERY, PRINT, webp())).toBe('outdated');
  });

  it('refuses other files, large files and made-up paths without a request', async () => {
    const calls = stub(() => true);
    const large = new Uint8Array(300 * 1024 + 1);
    large.set(webp());
    expect(await saveSpotterRender(env, LIVERY, PRINT, new Uint8Array(40))).toBe('invalid');
    expect(await saveSpotterRender(env, LIVERY, PRINT, large)).toBe('invalid');
    expect(await saveSpotterRender(env, '../x', PRINT, webp())).toBe('invalid');
    expect(await saveSpotterRender(env, LIVERY, '../x', webp())).toBe('invalid');
    expect(calls).toHaveLength(0);
    expect(isWebp(webp())).toBe(true);
  });

  it('does not record a picture that Storage refused', async () => {
    const calls = stub(() => ({}), 500);
    await expect(saveSpotterRender(env, LIVERY, PRINT, webp())).rejects.toThrow('Storage error 500');
    expect(calls).toHaveLength(1);
  });
});

describe('clean-up', () => {
  it('deletes the files the database names, and calls Storage only when there are any', async () => {
    let calls = stub((url) => (url.includes('/rpc/') ? ['a.webp', 'b.webp'] : {}));
    expect(await clearStaleSpotterRenders(env)).toBe(2);
    expect(calls[1].init.method).toBe('DELETE');
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ prefixes: ['a.webp', 'b.webp'] });
    calls = stub(() => []);
    expect(await clearStaleSpotterRenders(env)).toBe(0);
    expect(calls).toHaveLength(1);
  });
});

describe('the endpoints take only the script’s own key', () => {
  const call = async (route: typeof GET, runtime: Record<string, string>, key?: string, body?: BodyInit) => {
    const url = new URL(`https://site.test/api/spotter/x?livery=${LIVERY}&fingerprint=${PRINT}`);
    const request = new Request(url, {
      method: body ? 'POST' : 'GET',
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      body,
    });
    const locals = {
      runtime: { env: { PUBLIC_SUPABASE_URL: env.url, SUPABASE_SERVICE_ROLE_KEY: 's', ...runtime } },
    };
    return (await route({ request, url, locals } as unknown as Parameters<typeof GET>[0])) as Response;
  };

  it.each([
    ['jobs', GET],
    ['save', POST],
    ['clean-up', DELETE],
  ])('%s: refuses no key, a wrong key, the bot’s key and an unset secret', async (_name, route) => {
    const calls = stub(() => []);
    const set = { SPOTTER_TOKEN: 'spotter', BOT_API_TOKEN: 'bot' };
    expect((await call(route, set)).status).toBe(401);
    expect((await call(route, set, 'nope')).status).toBe(401);
    expect((await call(route, set, 'bot')).status).toBe(401);
    expect((await call(route, { BOT_API_TOKEN: 'bot' }, 'bot')).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('answers with the right key, and hides why a database call failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stub((url) => (url.includes('/rpc/') ? true : {}));
    const set = { SPOTTER_TOKEN: 'spotter' };
    const saved = await call(POST, set, 'spotter', webp());
    expect(await saved.json()).toEqual({ status: 'saved' });
    expect((await call(POST, set, 'spotter', 'hello')).status).toBe(400);
    stub(() => ({ message: 'secret detail' }), 500);
    const failed = await call(GET, set, 'spotter');
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('secret detail');
  });
});
