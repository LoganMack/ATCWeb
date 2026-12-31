/** Page rules of the homepage news, Last Race, livery cycling and banner opacity work. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = import.meta.glob(['/src/pages/**/*.astro', '/src/components/**/*.astro'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const at = (path: string) => SRC[`/src/${path}`].replace(/\r\n/g, '\n');
const HOME = at('pages/home/fragment.astro');
const CARD = at('components/HomeNewsCard.astro');

describe('the homepage (BR7.1-BR7.3)', () => {
  it('cycles stories 1 to 5 of the 16 it reads and lists the rest', () => {
    expect(HOME).toContain('getNewsPosts(supabaseEnv, 16)');
    expect(HOME).toContain('const cycledNews = latestNews.slice(0, 5);');
    expect(HOME).toContain('const moreNews = latestNews.slice(5);');
  });

  it('keeps each More News story on one line, the title cut and the date whole', () => {
    expect(HOME).toMatch(/<span class="min-w-0 truncate font-semibold" title=\{post\.title\}>/);
    expect(HOME).toMatch(
      /<span class="flex-none whitespace-nowrap [^"]*">\{formatDate\(post\.published_at\)\}/,
    );
  });

  it('gives the news card a fixed picture and text size, with the controls outside the links', () => {
    expect(CARD).toContain('aspect-[16/9]');
    expect(CARD).toContain('h-[11.25rem] overflow-hidden');
    expect(CARD).toContain('line-clamp-3');
    expect(CARD).toContain('line-clamp-2');
    expect(CARD.indexOf('<CycleControls')).toBeGreaterThan(CARD.lastIndexOf('</a>'));
  });

  it('is one width: the page, its loading shape and the open poll', () => {
    const poll = readFileSync('src/scripts/homePollCard.ts', 'utf8');
    for (const source of [HOME, at('pages/index.astro'), poll]) {
      expect(source).toContain('max-w-[86.4rem]');
      expect(source).not.toContain('max-w-6xl');
    }
  });

  it('lifts a section above the next while its dropdown is open', () => {
    const css = readFileSync('src/styles/global.css', 'utf8');
    expect(css).toMatch(
      /:where\(\.reveal:has\(\[role='combobox'\]\[aria-expanded='true'\]\)\) \{\s+position: relative;\s+z-index: 10;/,
    );
  });

  it('hides the stories that are not up, whatever their display class', () => {
    const css = readFileSync('src/styles/global.css', 'utf8');
    expect(css).toMatch(/\.cycle-content \[hidden\],\s+\.cycle-controls\[hidden\] \{\s+display: none;/);
    expect(CARD).toContain('class="cycle-content cycle-stack"');
  });

  it('puts the last race before Standings on phones, broadcast first, and full width below on desktop', () => {
    const last = HOME.indexOf('data-testid="last-race"');
    const broadcast = HOME.indexOf('{lastRace.broadcastTitle}</h3>');
    const result = HOME.indexOf('data-previous-result-widget');
    const standings = HOME.indexOf('data-standings-widget');
    expect(last).toBeGreaterThan(-1);
    expect([last, broadcast, result, standings]).toEqual(
      [last, broadcast, result, standings].sort((a, b) => a - b),
    );
    expect(HOME).toMatch(/<section class="min-w-0 lg:col-span-2 lg:row-start-3" data-testid="last-race">/);
  });
});

describe('the Spotter Guide details (BR6.5)', () => {
  it('has one status line for the picked driver and nothing else that speaks as liveries change', () => {
    const guide = at('pages/spotter-guide/fragment.astro');
    const stage = /<section data-spotter-stage[\s\S]*?<\/section>/.exec(guide)?.[0] ?? '';
    expect(stage).not.toContain('aria-live');
    expect(stage).toContain('role="status" data-spotter-picked');
    expect(at('components/SpotterDetails.astro')).not.toMatch(/aria-live|role="status"/);
  });
});

describe('the banner opacity (BR9.1-BR9.4)', () => {
  const SETTINGS = at('pages/admin/site-properties/index.astro');

  it.each([
    ['components/PageBanner.astro', 'image'],
    ['pages/index.astro', 'heroImage'],
  ])('%s reads it only for a photo and fades only the photo', (path, image) => {
    const page = at(path);
    expect(page).toMatch(new RegExp(`= ${image} \\? await loadBannerOpacity\\(`));
    const img = /<img\s+data-backdrop[\s\S]*?\n\s*\/>/.exec(page)?.[0] ?? '';
    expect(img).toContain('opacity: ${');
    expect(page.split('opacity: ${')).toHaveLength(2);
  });

  it('is saved by full Admins only, checked by the server and logged with the old value', () => {
    expect(SETTINGS).toContain('requireFullAdmin(Astro)');
    expect(SETTINGS).toContain("parseBannerOpacity(form.get('opacity'))");
    expect(SETTINGS).toContain('details: `${before}% to ${opacity}%`');
    expect(SETTINGS).toContain('A change can take a few minutes to show.');
  });
});
