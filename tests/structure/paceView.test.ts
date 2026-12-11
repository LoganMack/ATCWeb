/**
 * Advanced Stats > Pace Analysis (pace-numbers-awards FR6.1, FR6.4, FR6.9, FR6.11, BR6.9-BR6.11): the shell's
 * selects and placeholder, and the fragment's table, divider, phone columns, chart and states.
 */
import { describe, expect, it } from 'vitest';

const SRC = Object.fromEntries(
  Object.entries(
    import.meta.glob(['/src/pages/advanced-stats.astro', '/src/pages/advanced-stats/pace/fragment.astro'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  ).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]),
);
const SHELL = SRC['/src/pages/advanced-stats.astro'];
const FRAGMENT = SRC['/src/pages/advanced-stats/pace/fragment.astro'];

describe('Pace Analysis shell (FR6.1, FR6.11)', () => {
  it('has the fragment route and binds it with the pace error text', () => {
    expect(FRAGMENT).toBeDefined();
    expect(SHELL).toContain('<div data-pace-view data-fragment-url={paceFragmentUrl}>');
    expect(SHELL).toContain('const paceFragmentUrl = `/advanced-stats/pace/fragment${paceQuery(');
    expect(SHELL).toMatch(/bindFragment\('\[data-pace-view\]'[\s\S]*?Couldn’t load pace analysis right now — try refreshing the page\./);
  });

  it('shows Season and Class selects for the pace view only', () => {
    for (const id of ['pace-season-select', 'pace-class-select']) {
      const at = SHELL.indexOf(`data-testid="${id}"`);
      expect(at, id).toBeGreaterThan(-1);
      expect(SHELL.lastIndexOf("{view === 'pace' && (", at), id).toBeGreaterThan(SHELL.lastIndexOf(')}', at));
    }
  });
});

describe('Pace Analysis fragment (FR6.4, FR6.9, BR6.9-BR6.11)', () => {
  it('reads one season through src/lib only', () => {
    expect(FRAGMENT).toContain('loadSeasonPace(supabaseEnv, season, drivers');
    expect(FRAGMENT).not.toMatch(/restGet|fetch\(/);
  });

  it('keeps the divider as a fixed row between the ranked and unranked rows', () => {
    expect(FRAGMENT).toMatch(/<tr data-sort-fixed[^>]*data-testid="pace-divider"/);
    expect(FRAGMENT).toContain('Too few races (needs {table!.threshold} of {table!.countedRaces})');
  });

  it('shows Pos, Driver and Overall on phones and the rest from sm up', () => {
    expect(FRAGMENT).toContain("{ key: 'overall', label: 'Overall', phone: true }");
    for (const key of ['qualifying', 'bestLap', 'averageLap']) expect(FRAGMENT).toMatch(new RegExp(`key: '${key}'.*phone: false`));
    expect(FRAGMENT).toContain('<th class="hidden py-3 pr-3 text-center font-medium sm:table-cell" data-sort-key="races">');
    expect(FRAGMENT).toContain("!c.phone && 'hidden sm:table-cell'");
  });

  it('draws bars from 90%, marks the ranked best in gold and flags missing measures', () => {
    expect(FRAGMENT).toContain('(value - 90) / 10');
    expect(FRAGMENT).toContain('bg-brand-primary/15');
    expect(FRAGMENT).toContain("const best = line.ranked && isBestPct(value, table!.best[c.key]);");
    expect(FRAGMENT).toContain("best ? 'font-semibold text-brand-gold'");
    expect(FRAGMENT).toContain('data-pace-missing');
    expect(FRAGMENT).toContain('data-sort-missing={value === null ?');
  });

  it('draws the chart as an image with a legend, followed by the race table, and uses season numbers', () => {
    expect(FRAGMENT).toContain('role="img"');
    expect(FRAGMENT).toContain('aria-label={chart.ariaLabel}');
    expect(FRAGMENT).toContain('<figcaption');
    expect(FRAGMENT).toContain('Gap (avg lap)');
    expect(FRAGMENT).toContain('shownCarNumber(line.driver, seasonId, book, true)');
  });

  it('has the empty and error texts', () => {
    expect(FRAGMENT).toContain("'No pace data for this season yet.'");
    expect(FRAGMENT).toContain("'No pace data for this class this season.'");
    expect(FRAGMENT).toContain('Couldn’t load pace analysis right now — try refreshing the page.');
  });
});
