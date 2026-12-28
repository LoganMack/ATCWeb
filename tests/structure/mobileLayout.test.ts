/**
 * Phone layout (mobile-layout-batch, functional-spec 2 and 3): wide detail tables scroll inside their row or
 * card with local headers, the Circuits incidents box keeps its header at the top of its own box, flags sit
 * in a slot before the name, and the per-page phone changes hide or regroup what the spec lists.
 */
import { beforeAll, describe, expect, it } from 'vitest';

const SRC = import.meta.glob('/src/**/*.{astro,ts}', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;
const P = '/src/pages/';
const page = (path: string) => {
  const text = SRC[P + path] ?? SRC[path];
  if (text === undefined) throw new Error(`missing ${path}`);
  return text;
};

// Vitest empties .css imports, even with ?raw, so the stylesheet is read from disk (as in frontEnd.test.ts).
let GLOBAL_CSS = '';
beforeAll(async () => {
  const fs = await import('node:fs/promises' as string);
  GLOBAL_CSS = await fs.readFile(new URL('../../src/styles/global.css', import.meta.url), 'utf8');
});

const CELL_SCROLL = 'w-0 min-w-full overflow-x-auto sm:w-auto sm:min-w-0 sm:overflow-visible';
const CARD_SCROLL = 'max-w-full overflow-x-auto sm:overflow-visible';

/** The opening tag of the element that wraps the first table with this min width. */
function wrapperBefore(text: string, tableMarker: string, from = 0): string {
  const at = text.indexOf(tableMarker, from);
  expect(at, tableMarker).toBeGreaterThan(-1);
  const open = text.lastIndexOf('<div', at);
  return text.slice(open, text.indexOf('>', open) + 1);
}

describe('scrollable detail tables (BR2.1, BR2.2)', () => {
  it.each([
    ['driver-stats/fragment.astro', 'min-w-[860px]', CELL_SCROLL],
    ['team-stats/fragment.astro', 'min-w-[920px]', CELL_SCROLL],
    ['hall-of-fame/fragment.astro', 'min-w-[860px]', CARD_SCROLL],
    ['awards/fragment.astro', 'min-w-[480px]', CARD_SCROLL],
    ['champions/season-results/[seasonId]/[driverId].astro', 'min-w-[720px]', CARD_SCROLL],
  ])('%s scrolls its %s detail table locally', (file, marker, scroll) => {
    const tag = wrapperBefore(page(file), marker);
    expect(tag).toContain(`class="${scroll}"`);
    expect(tag).toContain('data-local-scroll="static"');
  });

  it('scrolls both History > Incidents detail tables in their rows', () => {
    const text = page('incidents/fragment.astro');
    const first = text.indexOf('min-w-[640px]');
    const second = text.indexOf('min-w-[640px]', first + 1);
    expect(second).toBeGreaterThan(first);
    for (const from of [0, first + 1]) {
      const tag = wrapperBefore(text, 'min-w-[640px]', from);
      expect(tag).toContain(`class="${CELL_SCROLL}"`);
      expect(tag).toContain('data-local-scroll="static"');
    }
  });

  it('scrolls the History > Incidents table cards sideways on phones instead of clipping them', () => {
    const card = '<div class="rounded-xl border border-white/10" data-sticky-thead data-local-scroll="static">';
    expect(page('incidents/fragment.astro').split(card)).toHaveLength(3);
    expect(SRC['/src/components/IncidentsAllTable.astro']).toContain(card);
    const media = GLOBAL_CSS.indexOf('@media (max-width: 639.98px) {');
    const rule = GLOBAL_CSS.indexOf("[data-sticky-thead][data-local-scroll='static'].rounded-xl {");
    expect(rule).toBeGreaterThan(media);
    // Still inside the phone media block, which closes before the (all-width) sticky rule.
    expect(GLOBAL_CSS.indexOf("[data-sticky-thead] [data-local-scroll='sticky'] thead th {")).toBeGreaterThan(rule);
    expect(GLOBAL_CSS.slice(rule, rule + 120)).toMatch(/overflow-x: auto;/);
  });

  it('lets the team finishes table scroll inside its standings row instead of widening it', () => {
    const tag = wrapperBefore(page('standings/fragment.astro'), 'min-w-[640px]');
    expect(tag).toContain('w-0 min-w-full overflow-x-auto');
    expect(tag).toContain('data-local-scroll="static"');
  });

  it('scrolls the profile Splits tables inside their cards', () => {
    const text = page('drivers/[id]/fragment.astro');
    const boxes = text.match(/<div class="max-w-full overflow-x-auto border-t border-white\/10 p-3 sm:overflow-visible" data-local-scroll="static" data-sticky-thead>/g);
    expect(boxes).toHaveLength(2);
  });

  it('marks only the Circuits incidents box sticky, leaving IncidentHistory itself unchanged', () => {
    expect(page('circuits/layout-detail/[layoutId].astro')).toMatch(
      /<div class="mt-1\.5" data-incident-details-scope data-local-scroll="sticky">\s*<IncidentHistory/,
    );
    expect(SRC['/src/components/IncidentHistory.astro']).not.toContain('data-local-scroll');
    const sticky = Object.keys(SRC).filter((f) => SRC[f].includes('data-local-scroll="sticky"'));
    expect(sticky).toEqual(['/src/pages/circuits/layout-detail/[layoutId].astro']);
  });

  it('adds the local-scroll rules after the page sticky-header rule, unsticking only below 640px', () => {
    const base = GLOBAL_CSS.indexOf('[data-sticky-thead] thead th {');
    const media = GLOBAL_CSS.indexOf('@media (max-width: 639.98px) {', base);
    const sticky = GLOBAL_CSS.indexOf("[data-sticky-thead] [data-local-scroll='sticky'] thead th {");
    expect(base).toBeGreaterThan(-1);
    expect(media).toBeGreaterThan(base);
    expect(sticky).toBeGreaterThan(media);
    const block = GLOBAL_CSS.slice(media, sticky);
    expect(block).toContain("[data-sticky-thead] [data-local-scroll='static'] thead th,");
    expect(block).toContain("[data-sticky-thead][data-local-scroll='static'] thead th {");
    expect(block).toMatch(/position: static;/);
    expect(GLOBAL_CSS.slice(sticky, sticky + 120)).toMatch(/top: 0;/);
  });
});

describe('phone text and flag slot (BR2.3, BR3.1)', () => {
  it.each(['driver-stats/fragment.astro', 'team-stats/fragment.astro', 'incidents/fragment.astro'])(
    '%s uses one text step smaller rows and detail tables below 640px',
    (file) => {
      const text = page(file);
      expect(text).toContain('class="cursor-pointer border-b border-white/5 text-xs transition hover:bg-white/[0.04] sm:text-sm"');
      expect(text).toContain('bg-white/[0.02] text-[11px] sm:text-xs');
      expect(text).not.toContain('text-sm transition hover:bg-white/[0.04]"');
    },
  );

  it('shrinks the Hall of Fame and Champions names on phones', () => {
    expect(page('hall-of-fame/fragment.astro')).toContain('<h3 class="font-display text-2xl leading-none sm:text-3xl">');
    expect(SRC['/src/components/ChampionCard.astro']).toContain('<h3 class="font-display text-2xl leading-none sm:text-3xl">');
  });

  it.each(['driver-stats/fragment.astro', 'hall-of-fame/fragment.astro'])(
    '%s puts the flag in a slot before the name on phones, after it from 640px up',
    (file) => {
      const text = page(file);
      expect(text).toMatch(/data-chevron\s+class="order-first /);
      expect(text).toMatch(
        /<span class="-order-1 inline-flex w-6 shrink-0 sm:order-none sm:w-auto" data-flag-slot>\s*<DriverFlag /,
      );
    },
  );

  it('keeps Team Stats driver names lined up with a fixed flag slot', () => {
    expect(page('team-stats/fragment.astro')).toMatch(
      /<span class="inline-flex w-6 shrink-0 sm:w-auto" data-flag-slot>\s*<DriverFlag /,
    );
  });
});

describe('per-page phone changes (BR4.1 to BR4.11)', () => {
  it('shows the overall winner alone, and no layout suffix, on the Results list on phones (BR4.1)', () => {
    const text = page('results/fragment.astro');
    expect(text).toContain('<td class="px-3 sm:hidden" data-testid="overall-winner">');
    expect(text).toContain('class="hidden px-2 text-white/80 sm:table-cell" data-winner-slot={slot}');
    expect(text).toContain('<span class="hidden sm:inline" data-testid="round-layout-suffix">');
  });

  it('shows only the next event, smaller names and no flags on the home page (BR4.2, BR4.3)', () => {
    const text = page('home/fragment.astro');
    expect(text).toMatch(/<div class="hidden sm:block" data-testid="upcoming-event-later">\s*<UpcomingEventCard /);
    expect(text).toContain('class="hidden h-5 w-6 flex-none items-center justify-center sm:flex" data-testid="home-result-flag"');
    expect(text).toContain('class="hidden h-5 w-6 flex-none items-center justify-center sm:flex" data-testid="home-standings-flag"');
    // Six: the four result and standings rows, plus Season Leaders' default row and its row template.
    expect(text.match(/min-w-0 flex-1 truncate text-sm font-semibold sm:text-base/g)).toHaveLength(6);
    expect(text).toContain('class="mb-6 mt-1 hidden text-sm text-white/50 sm:block" data-testid="broadcast-subtitle"');
    // The Previous Result podium tiles (only used on the home page) follow the same rule.
    const podium = SRC['/src/components/PodiumTile.astro'];
    expect(podium).toContain('class="hidden h-4 w-5 items-center justify-center sm:flex" data-testid="podium-flag"');
    expect(podium).toContain('class="flex w-full justify-center gap-1 text-xs font-semibold sm:text-sm"');
  });

  it('hides Site Analytics and Email on the admin home on phones (BR4.4)', () => {
    const text = page('admin/fragment.astro');
    expect(text).toMatch(/<section class="mt-12 hidden sm:block" data-testid="admin-analytics-section">\s*<h2[^>]*>Site Analytics/);
    expect(text).toMatch(/<section class="mt-12 hidden sm:block" data-email-counts>\s*<h2[^>]*>Email</);
  });

  it('stacks the profile icons beside the photo and hides them in the name row on phones (BR4.5)', () => {
    const shell = page('drivers/[id].astro');
    expect(shell).toContain('<div class="flex items-center gap-6 sm:contents">');
    expect(shell).toContain('class="flex h-40 flex-col items-center justify-evenly sm:hidden" data-testid="driver-header-icon-column"');
    const row = shell.slice(shell.indexOf('data-testid="driver-header-name-row"'), shell.indexOf('<h1'));
    expect(row).toContain('<span class="hidden flex-none items-center gap-3 sm:flex" data-testid="driver-header-name-icons">');
  });

  it('switches profile tables from a phone dropdown handled in the shell (BR4.6)', () => {
    const fragment = page('drivers/[id]/fragment.astro');
    expect(fragment).toMatch(/<select\s+aria-label="Table"\s+data-driver-tab-select\s+class="[^"]*\bsm:hidden"/);
    const keys = [...fragment.matchAll(/data-driver-tab="(\w+)"/g)].map((m) => m[1]);
    const options = [...fragment.matchAll(/<option value="(\w+)"[^>]*>[^<]*<\/option>/g)]
      .map((m) => m[1])
      .filter((k) => keys.includes(k));
    expect(options).toEqual(keys);
    expect(fragment).toContain('<div class="mb-3 hidden flex-wrap gap-2 sm:flex" role="tablist">');
    expect(page('drivers/[id].astro')).toMatch(/closest<HTMLSelectElement>\('\[data-driver-tab-select\]'\)/);
  });

  it('hides " (Race N)" and keeps the profile grid within the screen on phones (BR4.7, BR4.8)', () => {
    const fragment = page('drivers/[id]/fragment.astro');
    expect(fragment).toContain('<span class="hidden sm:inline" data-testid="race-number-suffix">{` (Race ${r.raceNumber})`}</span>');
    expect(fragment).toContain('<div class="flex min-w-0 flex-col gap-8 lg:col-span-2">');
    expect(fragment).toContain('<div class="flex min-w-0 flex-col gap-8">');
  });

  it('lays out the standings round strips seven to a row on phones (BR4.9, BR4.10)', () => {
    const text = page('standings/fragment.astro');
    expect(text).toContain('class="mb-4 grid grid-cols-7 items-end gap-x-1 gap-y-2 border-b border-white/10 pb-4 sm:flex sm:flex-wrap" data-testid="driver-round-strip"');
    expect(text).toContain('class="mb-4 grid grid-cols-7 items-end gap-x-1 gap-y-2 border-b border-white/10 pb-4 sm:flex sm:flex-wrap" data-testid="team-round-strip"');
    // The driver Total is hidden on phones but keeps its live hook, so the slider still updates it.
    expect(text).toMatch(/<div class="ml-auto hidden flex-col items-end gap-1 pl-3 sm:flex">\s*<span[^>]*>Total<\/span>\s*<span[^>]*data-live="mtotal"/);
    expect(text).toMatch(/<div class="col-span-7 ml-auto flex flex-col items-end gap-1 pl-3">\s*<span[^>]*>Total<\/span>\s*<span[^>]*data-live="mtotal"/);
  });

  it('drops the Cars subtitle at every width (BR4.11)', () => {
    const text = page('cars.astro');
    expect(text).not.toContain('Measurements are metric');
    expect(text).toMatch(/<h1[^>]*>Cars<\/h1>\s*<div class="reveal mt-10 grid/);
  });
});
