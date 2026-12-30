/**
 * Advanced Stats > Pace Analysis (pace-numbers-awards FR6.1, FR6.4, FR6.9, FR6.11, BR6.9-BR6.11): the shell's
 * selects, Minimum Starts % stepper and placeholder, and the fragment's table, phone columns, chart and states
 * (pace-leaders-tweaks FR1-FR5).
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

  it('ends the pace filters with a Minimum Starts % stepper, default 50, stepping by 5 (pace-leaders-tweaks FR3)', () => {
    const at = SHELL.indexOf('data-testid="pace-min-pct"');
    expect(at).toBeGreaterThan(SHELL.indexOf('data-testid="pace-class-select"'));
    expect(SHELL.lastIndexOf("{view === 'pace' && (", at)).toBeGreaterThan(SHELL.lastIndexOf(')}', at));
    const start = SHELL.indexOf('data-pace-min-starts>');
    const control = SHELL.slice(start, SHELL.indexOf(')}', start));
    expect(start).toBeGreaterThan(-1);
    expect(control).toContain('data-testid="pace-min-pct"');
    expect(control).toContain('Minimum Starts %');
    expect(control).toContain('data-min-starts-step="-5"');
    expect(control).toContain('data-min-starts-step="5"');
    for (const attr of ['min="0"', 'max="100"', 'step="1"', 'value="50"', 'data-filter-default="50"', 'data-pace-min-pct-input']) {
      expect(control, attr).toContain(attr);
    }
    expect(SHELL).toContain('<div class="flex flex-col gap-1.5 sm:ml-auto" data-pace-min-starts>');
    expect(SHELL).toMatch(/import '\.\.\/scripts\/paceMinStarts';/);
  });
});

describe('Pace Analysis fragment (FR6.4, FR6.9, BR6.9-BR6.11)', () => {
  it('reads one season through src/lib only', () => {
    expect(FRAGMENT).toContain('loadSeasonPace(supabaseEnv, season, drivers');
    expect(FRAGMENT).not.toMatch(/restGet|fetch\(/);
  });

  it('has no method subtitle and no "Too few races" divider (pace-leaders-tweaks FR2, FR3)', () => {
    expect(FRAGMENT).not.toContain('pace-method');
    expect(FRAGMENT).not.toContain('Pace = fastest time');
    expect(FRAGMENT).not.toContain('pace-divider');
    expect(FRAGMENT).not.toContain('Too few races');
    expect(FRAGMENT).not.toContain('data-sort-fixed');
  });

  it('renders every driver in one list for the Minimum Starts % filter, under-50% rows hidden (FR3)', () => {
    expect(FRAGMENT).toContain('data-pace-counted-races={table.countedRaces}');
    expect(FRAGMENT).toContain('data-pace-races={line.races}');
    expect(FRAGMENT).toContain("data-pace-overall={line.overallPct ?? ''}");
    expect(FRAGMENT.match(/hidden=\{!line\.ranked\}/g)).toHaveLength(2);
    expect(FRAGMENT).toContain('No drivers have raced that often.');
    expect(FRAGMENT).toContain('data-pace-min-empty');
    expect(FRAGMENT).toContain('data-pace-pct');
  });

  it('gives the four percentage columns one shared width (FR1)', () => {
    expect(FRAGMENT).toContain("const PCT_WIDTH = 'w-28';");
    expect(FRAGMENT).toContain("class:list={[PCT_WIDTH, 'py-3 pr-3 font-medium'");
    expect(FRAGMENT).toContain("class:list={[PCT_WIDTH, 'relative py-2.5 pr-3 tabular-nums'");
  });

  it('prints the Round cell as one string with a space, "R3 Sebring" (FR4)', () => {
    expect(FRAGMENT).toContain('{`${paceRaceLabel(race, 1)} ${race.sample.trackName}`}');
    expect(FRAGMENT).not.toContain('{paceRaceLabel(race, 1)} {race.sample.trackName}');
  });

  it('draws the chart full width at two sizes, wide from sm up (FR5)', () => {
    expect(FRAGMENT).toContain("{ width: PACE_CHART_WIDE_WIDTH, class: 'hidden sm:block' }");
    expect(FRAGMENT).toContain("{ width: PACE_CHART_WIDTH, class: 'sm:hidden' }");
    expect(FRAGMENT).toContain("class:list={['h-auto w-full', size.class]}");
    expect(FRAGMENT).not.toContain('max-w-[560px]');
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
    expect(FRAGMENT).toContain('shownCarNumberText(line.driver, seasonId, book, true)');
  });

  it('has the empty and error texts', () => {
    expect(FRAGMENT).toContain("'No pace data for this season yet.'");
    expect(FRAGMENT).toContain("'No pace data for this class this season.'");
    expect(FRAGMENT).toContain('Couldn’t load pace analysis right now — try refreshing the page.');
  });
});
