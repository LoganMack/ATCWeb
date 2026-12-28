/**
 * Media > Graphics reads and writes (src/lib/db/media.ts; FR3.4, FR6.2, NFR3): one per-category read, newest
 * first, asking for category and file_url, and the insert carrying both. PostgREST is stubbed through fetch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMediaGraphic, getAllMediaGraphics, getMediaGraphicsByCategory } from '../../src/lib/db/media';

const env = { url: 'https://project.supabase.co', anonKey: 'anon-key' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('media graphics reads', () => {
  it('reads one category, newest first, with category and file_url', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await getMediaGraphicsByCategory(env, 'paint-decals');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL((fetchMock.mock.calls[0] as [string])[0]);
    expect(url.pathname).toBe('/rest/v1/media_graphics');
    expect(url.searchParams.get('category')).toBe('eq.paint-decals');
    expect(url.searchParams.get('order')).toBe('created_at.desc');
    const columns = url.searchParams.get('select')!.split(',');
    expect(columns).toEqual(
      expect.arrayContaining(['id', 'title', 'category', 'image_url', 'file_url', 'created_at']),
    );
  });

  it('reads every category for the admin list', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await getAllMediaGraphics(env);
    const url = new URL((fetchMock.mock.calls[0] as [string])[0]);
    expect(url.searchParams.has('category')).toBe(false);
    expect(url.searchParams.get('select')).toContain('file_url');
  });

  it('surfaces a failed read instead of returning nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response('boom', { status: 500 })),
    );
    await expect(getMediaGraphicsByCategory(env, 'logos')).rejects.toThrow(/500/);
  });
});

describe('media graphics insert', () => {
  it('sends the category and the separate file', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('[{"id":"g1"}]', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await createMediaGraphic(env, 'token', {
      title: 'Decals',
      category: 'paint-decals',
      image_url: 'https://x/p.png',
      file_url: 'https://x/f.zip',
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      title: 'Decals',
      category: 'paint-decals',
      image_url: 'https://x/p.png',
      file_url: 'https://x/f.zip',
    });
  });
});
