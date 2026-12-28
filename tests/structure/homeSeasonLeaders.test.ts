/**
 * The homepage Season Leaders card's markup (FR10 to FR17, D4, NFR4): it follows the Standings card, its
 * selects and list are labelled, Leader is marked Overall only, the data block is escaped with safeJson, and
 * its script is started from the homepage shell, not the fragment (whose scripts never run).
 */
import { describe, expect, it } from 'vitest';

const SRC = Object.fromEntries(
  Object.entries(
    import.meta.glob(['/src/pages/home/fragment.astro', '/src/pages/index.astro'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  ).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]),
);
const FRAGMENT = SRC['/src/pages/home/fragment.astro'];
const SHELL = SRC['/src/pages/index.astro'];

describe('Season Leaders card', () => {
  it('comes after the Standings card', () => {
    const standings = FRAGMENT.indexOf('Full standings &rarr;');
    const leaders = FRAGMENT.indexOf('<h2 class="font-display text-3xl">Season Leaders</h2>');
    expect(standings).toBeGreaterThan(-1);
    expect(leaders).toBeGreaterThan(standings);
  });

  it('labels both selects and announces the list politely (NFR4)', () => {
    expect(FRAGMENT).toMatch(/id="season-leaders-category"\s+aria-label="Award category"/);
    expect(FRAGMENT).toMatch(/id="season-leaders-class"\s+aria-label="Class"/);
    expect(FRAGMENT).toMatch(/<ol id="season-leaders-list" aria-live="polite"/);
  });

  it('marks each category option with the classes it allows (Leader: overall only)', () => {
    expect(FRAGMENT).toContain("data-classes={o.classes.join(' ')}");
  });

  it('ships a row template and a safeJson data block', () => {
    expect(FRAGMENT).toContain('<template id="season-leaders-row">');
    expect(FRAGMENT).toContain(
      '<script type="application/json" id="season-leaders-data" set:html={safeJson(leadersPayload)} />',
    );
  });

  it('shows the empty, no-results and unavailable lines', () => {
    expect(FRAGMENT).toContain('Season Leaders is unavailable right now.');
    expect(FRAGMENT).toContain('No results yet this season.');
    expect(FRAGMENT).toContain('No driver qualifies yet.');
  });

  it('starts the card from the homepage shell, not the fragment', () => {
    expect(SHELL).toContain("import { initSeasonLeadersWidget } from '../scripts/seasonLeaders';");
    expect(SHELL).toContain("document.addEventListener('astro:page-load', initSeasonLeadersWidget);");
    expect(FRAGMENT).not.toContain('initSeasonLeadersWidget');
    expect(FRAGMENT).not.toContain("scripts/seasonLeaders'");
  });

  it('keeps the fragment cache header', () => {
    expect(FRAGMENT).toContain("'public, s-maxage=60, stale-while-revalidate=300'");
  });
});
