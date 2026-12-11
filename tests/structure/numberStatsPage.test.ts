/**
 * Stats > Numbers page (pace-numbers-awards FR4.2-FR4.7, BR4.5): a shell plus fragment like Driver Stats,
 * with the Stats picker, search and class filter, expandable number rows whose season lines name the driver,
 * and a search script loaded by this page only.
 */
import { describe, expect, it } from 'vitest';
import { numberRowMatches } from '../../src/scripts/numberStatsSearch';

const SRC = Object.fromEntries(
  Object.entries(
    import.meta.glob('/src/**/*.{astro,ts}', { query: '?raw', import: 'default', eager: true }) as Record<
      string,
      string
    >,
  ).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]),
);
const SHELL = SRC['/src/pages/number-stats.astro'];
const FRAGMENT = SRC['/src/pages/number-stats/fragment.astro'];

describe('Numbers shell (FR4.2, FR4.7)', () => {
  it('is a shell that loads its fragment with the page query, with banner, picker, search and class filter', () => {
    expect(SHELL).toContain('data-fragment-url={`/number-stats/fragment${Astro.url.search}`}');
    expect(SHELL).toContain("bindFragment('[data-number-stats-results]'");
    expect(SHELL).toContain("bannerUrlFor(await pageBannersPromise, 'number-stats')");
    expect(SHELL).toContain('<StatsTabs active="numbers" />');
    expect(SHELL).toContain('id="number-stats-search"');
    expect(SHELL).toContain('data-testid="number-stats-search"');
    expect(SHELL).toContain('<ClassFilterSelect options={classOptions} />');
    expect(SHELL).toContain("classFilterOptions('/number-stats', classFilter, classes)");
    // The shell reads no stats itself.
    expect(SHELL).not.toMatch(/computeDriverCareerStats|loadSeasonNumberBook/);
  });

  it('loads the search script from this page only', () => {
    const importers = Object.keys(SRC).filter((path) =>
      /import ['"](?:\.\.\/)+scripts\/numberStatsSearch['"]/.test(SRC[path]),
    );
    expect(importers).toEqual(['/src/pages/number-stats.astro']);
  });
});

describe('Numbers fragment (FR4.3, FR4.4, BR4.5)', () => {
  it('reads what Driver Stats reads plus the season number book, through src/lib', () => {
    for (const read of ['getDriverClasses(', 'getSeasons(', 'getStandingsExcludedRoundIds(', 'loadCareerRefs(']) {
      expect(FRAGMENT, read).toContain(read);
    }
    expect(FRAGMENT).toContain('loadSeasonNumberBook(supabaseEnv)');
    expect(FRAGMENT).toContain('buildNumberCareerStats(careerStats, book, classFilter)');
    expect(FRAGMENT).not.toMatch(/restGet|fetch\(/);
  });

  it('renders sortable expandable number rows with a numeric sort value and search text', () => {
    expect(FRAGMENT).toContain('data-sortable');
    expect(FRAGMENT).toContain('<tbody id="number-stats-body">');
    expect(FRAGMENT).toMatch(/<tr\s+data-expand-row\s+data-search=\{entry\.searchText\}/);
    expect(FRAGMENT).toContain('data-col="number" data-sort-value={entry.carNumber}');
    expect(FRAGMENT).toContain('<tr data-detail-row');
    expect(FRAGMENT).toContain('No numbers match your search.');
  });

  it('gives each season line a Driver column right after Season, masked through DriverLink', () => {
    const head = FRAGMENT.slice(FRAGMENT.indexOf('<th class="py-2 pr-3 font-medium">Season</th>'));
    expect(head).toMatch(/Season<\/th>\s*<th class="py-2 pr-3 font-medium">Driver<\/th>/);
    expect(FRAGMENT).toContain('<DriverLink id={driver.id} hidden={driver.is_hidden}>');
  });
});

describe('numberRowMatches (C7)', () => {
  const row = '#7 7 john smith amy jones';

  it('matches a number exactly, with or without #, so 7 never finds #17', () => {
    expect(numberRowMatches(row, '7')).toBe(true);
    expect(numberRowMatches(row, '#7')).toBe(true);
    expect(numberRowMatches('#17 17 ann brown', '7')).toBe(false);
  });

  it('matches part of any driver name, and everything when the search is empty', () => {
    expect(numberRowMatches(row, 'Jones')).toBe(true);
    expect(numberRowMatches(row, 'brown')).toBe(false);
    expect(numberRowMatches(row, '  ')).toBe(true);
  });
});
