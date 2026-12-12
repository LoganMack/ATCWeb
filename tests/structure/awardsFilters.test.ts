/**
 * The Awards page (pace-numbers-awards FR5.1-FR5.6, BR5.2, BR5.5): a filter card with Category and Season
 * selects in place of the collapsible sections, and a fragment that shows one category: winners by season,
 * or one season's ranking with the winner highlighted.
 */
import { describe, expect, it } from 'vitest';

const SRC = Object.fromEntries(
  Object.entries(
    import.meta.glob(['/src/pages/awards.astro', '/src/pages/awards/fragment.astro'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  ).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]),
);
const SHELL = SRC['/src/pages/awards.astro'];
const FRAGMENT = SRC['/src/pages/awards/fragment.astro'];

describe('Awards shell (FR5.1-FR5.3, FR5.6)', () => {
  it('replaces the collapsible sections with Category and Season selects beside the History picker', () => {
    expect(SHELL + FRAGMENT).not.toContain('<details');
    expect(SHELL).toContain('<HistoryTabs active="awards" />');
    const category = SHELL.indexOf('data-testid="awards-category-select"');
    const season = SHELL.indexOf('data-testid="awards-season-select"');
    expect(category).toBeGreaterThan(-1);
    expect(season).toBeGreaterThan(category);
    expect(SHELL).toMatch(/<span class=\{labelClass\}>Category<\/span>\s*<select aria-label="Category"[^>]*data-navigate-on-change/);
    expect(SHELL).toMatch(/<span class=\{labelClass\}>Season<\/span>\s*<select aria-label="Season"[^>]*data-navigate-on-change/);
  });

  it('lists the fourteen categories and pins All first in the Season select', () => {
    expect(SHELL).toContain('AWARD_PAGE_CATEGORIES.map((category) => (');
    expect(SHELL).toMatch(/const seasonOptions = \[\s*\{ label: 'All',/);
    expect(SHELL).toContain('...seasonChoices.map((s) => ({');
  });

  it('passes the resolved choice to the fragment address', () => {
    expect(SHELL).toContain('data-fragment-url={`/awards/fragment${awardsQueryString(query)}`}');
  });
});

describe('Awards fragment (FR5.4, FR5.5, BR5.2)', () => {
  it('reads the same two values and resolves them like the shell', () => {
    expect(FRAGMENT).toContain("Astro.url.searchParams.get('category')");
    expect(FRAGMENT).toContain("Astro.url.searchParams.get('season')");
    expect(FRAGMENT).toContain('resolveAwardsQuery(');
  });

  it('shows the season ranking with positions and highlights the winner rows in gold', () => {
    expect(FRAGMENT).toContain('data-testid="awards-ranking-table"');
    expect(FRAGMENT).toContain('sa.rankings[computedCategory]');
    expect(FRAGMENT).toContain("r.isWinner ? 'border-brand-gold text-brand-gold'");
  });

  it('uses the empty texts for All, a season with no results and a manual award with no winner', () => {
    expect(FRAGMENT).toContain("'No results.'");
    expect(FRAGMENT).toContain("'No results for this season.'");
    expect(FRAGMENT).toContain("'No winner recorded for this season.'");
  });
});
