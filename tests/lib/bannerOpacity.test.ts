/** The banner opacity setting (BR9.1, BR9.2): what is accepted, and 100 for anything missing, bad or unreadable. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBannerOpacity } from '../../src/lib/db/assets';
import { parseBannerOpacity } from '../../src/lib/siteSettings';

const env = { url: 'https://project.example.test', anonKey: 'anon-key' };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseBannerOpacity', () => {
  it('accepts 0 to 100 in steps of 5', () => {
    expect(['0', '5', '65', '100'].map(parseBannerOpacity)).toEqual([0, 5, 65, 100]);
  });

  it.each(['', ' ', '-5', '3', '101', '105', '50.0', '1e1', 'abc', null, undefined, 50])(
    'refuses %j',
    (raw) => expect(parseBannerOpacity(raw)).toBeNull(),
  );
});

describe('loadBannerOpacity', () => {
  const answer = (rows: unknown, status = 200) => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(rows), { status });
    });
    return urls;
  };

  it('reads only its own setting, 0 included', async () => {
    const urls = answer([{ setting_key: 'banner_opacity', value: '0' }]);
    expect(await loadBannerOpacity(env)).toBe(0);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('setting_key=eq.banner_opacity');
  });

  it('is 100 when it is missing, bad or unreadable', async () => {
    answer([]);
    expect(await loadBannerOpacity(env)).toBe(100);
    answer([{ setting_key: 'banner_opacity', value: '37' }]);
    expect(await loadBannerOpacity(env)).toBe(100);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer({}, 500);
    expect(await loadBannerOpacity(env)).toBe(100);
  });
});
