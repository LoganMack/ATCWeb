/**
 * Phone filters popup (mobile-layout-batch, functional-spec 1.1): every listed filter card renders through
 * FilterCard, keep-only cards stay as they are, each shell imports filterPopup, and section pickers and
 * search boxes stay on the card instead of moving into the popup.
 */
import { describe, expect, it } from 'vitest';

const ASTRO = import.meta.glob('/src/**/*.astro', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;
const P = '/src/pages/';
const COMPONENT = ASTRO['/src/components/FilterCard.astro'];

/** The page that renders each card, and the shell that must import the popup script. */
const CARDS: { file: string; shell: string }[] = [
  { file: 'driver-stats.astro', shell: 'driver-stats.astro' },
  { file: 'team-stats.astro', shell: 'team-stats.astro' },
  { file: 'season-stats.astro', shell: 'season-stats.astro' },
  { file: 'advanced-stats.astro', shell: 'advanced-stats.astro' },
  { file: 'champions.astro', shell: 'champions.astro' },
  { file: 'incidents/fragment.astro', shell: 'incidents.astro' },
  { file: 'kudos/fragment.astro', shell: 'kudos.astro' },
  { file: 'interviews/fragment.astro', shell: 'interviews.astro' },
  { file: 'calendar/fragment.astro', shell: 'calendar.astro' },
  { file: 'media/fragment.astro', shell: 'media.astro' },
  { file: 'news/fragment.astro', shell: 'news/index.astro' },
  { file: 'results/fragment.astro', shell: 'results.astro' },
  { file: 'results/[subsessionId]/fragment.astro', shell: 'results/[subsessionId].astro' },
  { file: 'roster/fragment.astro', shell: 'roster.astro' },
  { file: 'spotter-guide/fragment.astro', shell: 'spotter-guide.astro' },
  { file: 'teams/fragment.astro', shell: 'teams.astro' },
  { file: 'standings/fragment.astro', shell: 'standings.astro' },
  { file: 'admin/users/index.astro', shell: 'admin/users/index.astro' },
];

/** Cards with nothing to move into a popup. */
const KEEP_ONLY = ['circuits.astro', 'hall-of-fame/fragment.astro', 'awards/fragment.astro', 'admin/teams/index.astro'];

/** Loading skeletons that mirror the real card, so the Filters button does not jump in when it loads. */
const SKELETONS = ['incidents.astro', 'kudos.astro', 'interviews.astro', 'roster.astro', 'spotter-guide.astro'];

function filterCardBlocks(text: string): string[] {
  return [...text.matchAll(/<FilterCard\b[\s\S]*?<\/FilterCard>/g)].map((m) => m[0]);
}

/** The block with every element or Fragment placed in a keep or after slot cut out: what goes in the popup. */
function panelPart(block: string): string {
  return block
    .replace(/<Fragment slot="(?:keep-start|keep-end|after)">[\s\S]*?<\/Fragment>/g, '')
    .replace(/<(\w+)\s+slot="(?:keep-start|keep-end|after)"[^>]*\/>/g, '')
    .replace(/<(\w+)\s+slot="(?:keep-start|keep-end|after)"[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<input\b[^>]*\bslot="(?:keep-start|keep-end)"[^>]*\/>/g, '');
}

describe('FilterCard component', () => {
  it('opens a native dialog that turns into plain card content from 640px up', () => {
    expect(COMPONENT).toMatch(/<dialog\b[^>]*data-filter-panel/);
    expect(COMPONENT).toMatch(/<dialog\b[^>]*class="[^"]*\bsm:contents\b/);
    expect(COMPONENT).toMatch(/data-filter-open[\s\S]*?aria-haspopup="dialog"/);
    expect(COMPONENT).toContain('data-filter-apply');
    expect(COMPONENT).toContain('data-filter-cancel');
    expect(COMPONENT).toContain('data-filter-count');
  });

  it('styles its buttons only through the shared .btn classes and theme tokens', () => {
    const buttons = [...COMPONENT.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const tag of buttons) expect(tag).toMatch(/class=(?:"btn btn-(?:neutral|primary)\b|\{buttonClass\})/);
    expect(COMPONENT).toMatch(/const buttonClass = 'btn btn-neutral\b/);
    expect(COMPONENT).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it('keeps the Filters button for phones only', () => {
    expect(COMPONENT).toMatch(/const buttonClass = '[^']*\bsm:hidden\b[^']*'/);
    expect(COMPONENT).toMatch(/class=\{buttonClass\}\s+data-filter-open/);
  });
});

describe('phone filters popup on the listed cards', () => {
  it.each(CARDS)('$file renders its card through FilterCard', ({ file }) => {
    const text = ASTRO[P + file];
    expect(text, file).toBeDefined();
    expect(text).toMatch(/import FilterCard from '(?:\.\.\/)+components\/FilterCard\.astro';/);
    const blocks = filterCardBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).not.toMatch(/<FilterCard\b[^>]*\splaceholder\b(?!=)/);
    // ClassFilterSelect states its own default.
    expect(blocks[0], 'each panel control states its default').toMatch(/data-filter-default|<ClassFilterSelect\b/);
  });

  it.each(CARDS)('$shell imports filterPopup', ({ shell }) => {
    expect(ASTRO[P + shell]).toMatch(/import ['"](?:\.\.\/)+scripts\/filterPopup['"]/);
  });

  it('never loads filterPopup from the site-wide layout', () => {
    expect(ASTRO['/src/layouts/Layout.astro']).not.toContain('filterPopup');
  });

  it.each(KEEP_ONLY)('%s keeps its card without a popup', (file) => {
    const text = ASTRO[P + file];
    expect(text, file).toBeDefined();
    expect(text).not.toContain('FilterCard');
  });

  it.each(SKELETONS)('%s skeleton uses a placeholder FilterCard', (file) => {
    const blocks = filterCardBlocks(ASTRO[P + file]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatch(/<FilterCard\b[^>]*\splaceholder\b/);
  });

  it.each(CARDS)('$file keeps section pickers and search boxes out of the popup', ({ file }) => {
    const block = filterCardBlocks(ASTRO[P + file])[0];
    const panel = panelPart(block);
    expect(panel, 'section picker').not.toMatch(/<(?:StatsTabs|HistoryTabs)\b/);
    expect(panel, 'search box').not.toMatch(/type="search"/);
  });

  it('reads the stats section pickers into keep-start wherever the card has one', () => {
    for (const { file } of CARDS) {
      const block = filterCardBlocks(ASTRO[P + file])[0];
      if (!/<(?:StatsTabs|HistoryTabs)\b/.test(block)) continue;
      expect(block, file).toMatch(/(?:<(?:StatsTabs|HistoryTabs) slot="keep-start"|<Fragment slot="keep-start">\s*<(?:StatsTabs|HistoryTabs))/);
    }
  });
});
