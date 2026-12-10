/**
 * Short driver names in tight rows (FR1.1, FR3, FR4.1, NFR1, AC6): the four covered tables mark their name
 * row and both name spans for src/scripts/fitDriverNames.ts (and their badge group, where they have one), the
 * shell pages that render them load the script (the site-wide layout does not), and global.css holds the
 * data-fit rules without any colour.
 */
import { beforeAll, describe, expect, it } from 'vitest';

const MARKUP = import.meta.glob('/src/**/*.astro', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

// Vitest empties .css imports, so the stylesheet is read from disk.
let GLOBAL_CSS = '';
beforeAll(async () => {
  const fs = await import('node:fs/promises' as string);
  GLOBAL_CSS = await fs.readFile(new URL('../../src/styles/global.css', import.meta.url), 'utf8');
});

function source(path: string): string {
  const text = MARKUP[path];
  if (text === undefined) throw new Error(`${path} is missing`);
  return text;
}

const TABLES = [
  '/src/components/ResultsTable.astro',
  '/src/components/QualifyingResultsTable.astro',
  '/src/components/PracticeResultsTable.astro',
  '/src/pages/standings/fragment.astro',
];

// Tables whose row ends in a flag/car/team badge group; Qualifying and Practice have none.
const BADGED_TABLES = ['/src/components/ResultsTable.astro', '/src/pages/standings/fragment.astro'];

const SHELLS = ['/src/pages/results/[subsessionId].astro', '/src/pages/standings.astro'];

/** The markup of the first `data-fit-name` row, up to the short-name span's closing tag. */
function fitRow(text: string): string {
  const start = text.indexOf('data-fit-name');
  if (start < 0) return '';
  const shortAt = text.indexOf('data-name-short', start);
  if (shortAt < 0) return text.slice(start);
  return text.slice(start, text.indexOf('</span>', shortAt) + '</span>'.length);
}

describe('covered tables', () => {
  it.each(TABLES)('%s marks the name row and both name spans', (path) => {
    const row = fitRow(source(path));
    expect(row).toMatch(/^data-fit-name>/);
    expect(row).toMatch(/<span class="hidden sm:inline" data-name-full>/);
    // The short span and its link carry the full name as hover text, which the link's default title would hide.
    expect(row).toMatch(
      /<span class="sm:hidden" data-name-short title=\{displayDriverName\(row\.driver\.name\)\}>\s*<DriverLink id=\{row\.driver\.id\} hidden=\{row\.driver\.is_hidden\} title=\{displayDriverName\(row\.driver\.name\)\}>\{shortDriverName\(row\.driver\.name\)\}<\/DriverLink>/,
    );
  });

  // BUG-1: clip rows hide this group so the driver column cannot outgrow the table's frame.
  it.each(BADGED_TABLES)('%s marks the badge group after the name spans', (path) => {
    const text = source(path);
    const group = '<span class="ml-auto hidden items-center gap-2 sm:flex" data-fit-badges>';
    const badges = text.indexOf(group);
    expect(badges).toBeGreaterThan(text.indexOf('data-name-short'));
    expect(text.indexOf('data-fit-badges', badges + group.length)).toBe(-1);
    // The flag, car and team slots are the only things clip rows hide.
    expect(text.slice(badges).match(/ data-fit-logo>/g)).toHaveLength(3);
  });

  it('lets DriverLink take a title and keeps its default hover text otherwise', () => {
    expect(source('/src/components/DriverLink.astro')).toContain("title={title ?? 'Click to view profile'}");
  });
});

describe('script loading', () => {
  it.each(SHELLS)('%s imports fitDriverNames', (path) => {
    expect(source(path)).toMatch(/import '(\.\.\/)+scripts\/fitDriverNames';/);
  });

  it('is not loaded by the site-wide layout', () => {
    expect(source('/src/layouts/Layout.astro')).not.toContain('fitDriverNames');
  });
});

describe('global.css', () => {
  /** Every rule whose selector mentions data-fit. */
  function fitRules(): string[] {
    return [...GLOBAL_CSS.matchAll(/([^{}]*\[data-fit[^{}]*)\{([^{}]*)\}/g)].map((m) => `${m[1]}{${m[2]}}`);
  }

  it('swaps in the short name, and in clip rows keeps one line and hides the badges', () => {
    const css = fitRules().join('\n');
    expect(css).toMatch(/\[data-fit-name\]\[data-fit\] \[data-name-full\] \{\s*display: none;/);
    expect(css).toMatch(/\[data-fit-name\]\[data-fit\] \[data-name-short\] \{\s*display: inline;/);
    expect(css).toMatch(/\[data-fit-name\]\[data-fit='clip'\] \{\s*flex-wrap: nowrap;/);
    expect(css).toMatch(
      /\[data-fit-name\]\[data-fit='clip'\] \[data-fit-badges\] \[data-fit-logo\] \{\s*display: none;\s*\}/,
    );
    // Tags such as NC and penalties stay visible: only the logo slots are hidden.
    expect(css).not.toMatch(/\[data-fit-badges\] \{\s*display: none;/);
  });

  it('gives way with the badges, never by cutting the name (BUG-1)', () => {
    const css = fitRules().join('\n');
    expect(css).not.toMatch(/ellipsis|text-overflow|min-width/);
  });

  it('keeps the rules in the components layer and adds no colour', () => {
    const layerStart = GLOBAL_CSS.indexOf('@layer components {');
    // The layer closes at the first unindented brace after it (line endings may be CRLF on Windows).
    const layerEnd = layerStart + GLOBAL_CSS.slice(layerStart).search(/\r?\n\}\r?\n/);
    expect(GLOBAL_CSS.indexOf('[data-fit-name]')).toBeGreaterThan(layerStart);
    expect(GLOBAL_CSS.indexOf('[data-fit-name]')).toBeLessThan(layerEnd);
    for (const rule of fitRules()) {
      expect(rule).not.toMatch(/color|background|border|#[0-9a-f]{3,8}\b|rgb|hsl|theme\(/i);
    }
  });
});
