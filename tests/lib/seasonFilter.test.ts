/** The one rule for which seasons a visitor's filter offers, and the pages that use it. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFilterSeasons, seasonsForFilter } from '../../src/lib/seasonFilter';

const season = (number: number, is_current = false) => ({
  id: `s${number}`,
  number,
  name: `ATC${number}`,
  is_current,
});
const seasons = [season(21), season(20), season(19, true), season(18)];

const PAGES = import.meta.glob('/src/pages/**/*.astro', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('seasonsForFilter', () => {
  it('leaves out planned seasons and keeps the current one before its first round', () => {
    const offered = seasonsForFilter(seasons, [{ season_id: 's18' }, { season_id: null }]);
    expect(offered.map((s) => s.name)).toEqual(['ATC19', 'ATC18']);
  });

  it('offers a planned season once it has a round', () => {
    expect(seasonsForFilter(seasons, [{ season_id: 's20' }]).map((s) => s.name)).toEqual(['ATC20', 'ATC19']);
  });

  it('offers nothing it was not given', () => {
    expect(seasonsForFilter([], [{ season_id: 's18' }])).toEqual([]);
  });
});

describe('getFilterSeasons', () => {
  it('offers every season when the rounds cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('/curated_rounds')
          ? new Response('{}', { status: 500 })
          : new Response(JSON.stringify(seasons)),
      ),
    );
    const env = { url: 'https://project.example.test', anonKey: 'anon-key' };
    expect(await getFilterSeasons(env)).toHaveLength(4);
  });
});

describe('visitor season filters', () => {
  it.each([
    'results/fragment',
    'standings/fragment',
    'teams/fragment',
    'interviews/fragment',
    'kudos/fragment',
    'advanced-stats',
  ])('%s reads its seasons through the rule', (page) => {
    const source = PAGES[`/src/pages/${page}.astro`];
    expect(source).toContain('getFilterSeasons(supabaseEnv)');
    expect(source).not.toMatch(/\bgetSeasons\(/);
  });
});
