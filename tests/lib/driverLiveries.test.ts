/**
 * The Liveries section of a driver's admin page: what it reads, its order, and clearing a name through the
 * database function that checks the role.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearLiveryName, getDriverLiveries } from '../../src/lib/admin/driverLiveries';

const env = { url: 'https://project.example.test', anonKey: 'anon-key' };
afterEach(() => vi.unstubAllGlobals());

const PAGES = import.meta.glob('/src/pages/admin/drivers/*.astro', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const PAGE = PAGES['/src/pages/admin/drivers/[id].astro'];

describe("a driver's liveries for Admins", () => {
  it('reads no paint file or picture and lists the newest season first', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(
        JSON.stringify([
          { id: 'a', season_id: 's1', is_active: true },
          { id: 'b', season_id: 's2', is_active: true },
          { id: 'c', season_id: 's2', is_active: false },
        ]),
      );
    });
    const rows = await getDriverLiveries(env, 'token', 'd1', [
      { id: 's1', number: 1 },
      { id: 's2', number: 2 },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(urls[0]).toContain('driver_id=eq.d1');
    expect(urls[0]).toContain('order=is_active.desc,created_at.desc');
    expect(urls[0]).not.toMatch(/tga|mip|thumb|image/);
  });

  it('clears through the database function and throws when it refuses', async () => {
    const calls: [string, unknown][] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push([url, JSON.parse(String(init.body))]);
      return new Response(JSON.stringify([{ driver_id: 'd1', season_id: 's1' }]));
    });
    expect(await clearLiveryName(env, 'token', 'l1')).toEqual({ driver_id: 'd1', season_id: 's1' });
    expect(calls).toEqual([[`${env.url}/rest/v1/rpc/admin_clear_livery_name`, { p_id: 'l1' }]]);
    vi.stubGlobal('fetch', async () => new Response('{"message":"NOT_ALLOWED"}', { status: 403 }));
    await expect(clearLiveryName(env, 'token', 'l1')).rejects.toThrow();
  });

  it('is read, shown and posted for full Admins only, and logs what was cleared', () => {
    expect(PAGE).toMatch(/if \(!isNew && id && fullAdmin\) \{\s*try \{\s*liveries = await getDriverLiveries/);
    expect(PAGE).toMatch(/\{!isNew && fullAdmin && \(\s*<AdminLiveries/);
    expect(PAGE).toMatch(/if \(!fullAdmin \|\| !liveryId\)/);
    expect(PAGE).toContain('Cleared a livery name in ${seasonName(cleared.season_id)}');
  });
});
