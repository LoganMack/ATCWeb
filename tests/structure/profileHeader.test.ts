/**
 * The driver profile's markup after the header redesign: everything the header held is still there, the class
 * block is decoration only, the filters' labels, the figures Show Percentages switches, and the two livery cards.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import FRAGMENT from '../../src/pages/drivers/[id]/fragment.astro?raw';
import SHELL from '../../src/pages/drivers/[id].astro?raw';
import ACCOUNT from '../../src/components/driverProfile/ProfileAccountPanel.astro?raw';
import CELL from '../../src/components/driverProfile/PercentCell.astro?raw';
import FILTERS from '../../src/components/driverProfile/ProfileFilters.astro?raw';
import HEADER from '../../src/components/ProfileHeader.astro?raw';
import LIVERIES from '../../src/components/LiveriesPanel.astro?raw';
import RACES from '../../src/components/driverProfile/RacesView.astro?raw';
import SEASONS from '../../src/components/driverProfile/SeasonsView.astro?raw';
import SPLITS from '../../src/components/driverProfile/SplitsView.astro?raw';
import TOTALS from '../../src/components/driverProfile/ProfileTotals.astro?raw';

let css = '';
beforeAll(async () => {
  const fs = await import('node:fs/promises' as string);
  css = await fs.readFile(new URL('../../src/styles/global.css', import.meta.url), 'utf8');
});

describe('the profile header', () => {
  it('is drawn once by the page, inside the profile form', () => {
    expect(SHELL.match(/<ProfileHeader\b/g)).toHaveLength(1);
    expect(SHELL).not.toContain('<header');
    expect(SHELL.indexOf('<ProfileHeader')).toBeGreaterThan(SHELL.indexOf('<ProfileTag'));
    expect(SHELL.indexOf('<ProfileHeader')).toBeLessThan(SHELL.indexOf('</ProfileTag>'));
  });

  it('keeps everything it held before (BR8.4)', () => {
    for (const kept of [
      '<img src={photoUrl} alt={displayName}',
      '{photoBadge}',
      '{displayName}',
      '#{numberText}',
      '{driver.bio}</p>',
      '<ClassBadge',
      '<DriverFlag',
      '<TeamLogo',
      'data-driver-kudos=',
      'Hall of Fame',
      'Rookie',
      '{statusName}</span>',
      '{probation.text}</span>',
      '{statusTooltip}</span>',
      'Earned after 75 appearances.',
    ])
      expect(HEADER, kept).toContain(kept);
    expect(HEADER.match(/<h1\b/g)).toHaveLength(1);
  });

  it('keeps photo and bio editing for the owner only', () => {
    expect(HEADER.match(/\{isOwner && \(/g)).toHaveLength(2);
    for (const hook of [
      'name="photo"',
      'data-photo-input',
      'data-photo-preview',
      'name="bio"',
      'data-bio-input',
      'data-bio-count',
      'data-photo-error',
    ])
      expect(HEADER.match(new RegExp(hook, 'g')), hook).toHaveLength(1);
  });

  it('hides the number and car from screen readers and clicks, in the class colour or neutral (BR8.1)', () => {
    const block = HEADER.slice(
      HEADER.indexOf("'pointer-events-none relative select-none"),
      HEADER.indexOf('data-testid="driver-header-car"'),
    );
    expect(block).toContain('aria-hidden="true"');
    expect(block).toContain("hasClassColour ? classColour : 'bg-white/10'");
    expect(block).toMatch(/<img\s+src=\{car\.url\}\s+alt=""/);
    expect(block).not.toMatch(/<a\b|<button\b|tabindex/);
    // Clipping belongs to the block: the icons' hover names and the kudos dialog must be able to leave the card.
    expect(
      HEADER.slice(HEADER.indexOf('<header'), HEADER.indexOf('<div', HEADER.indexOf('<header'))),
    ).not.toContain('overflow-hidden');
  });

  it('puts the controls of several liveries outside the hidden block', () => {
    expect(HEADER).toMatch(/<\/div>\s+\{cycles && \(\s+<CycleControls thing="livery"/);
    expect(SHELL).toContain("import '../../scripts/headerCars';");
    // The details' padding reaches over the block, so it needs to be above them to be clicked.
    expect(HEADER).toContain('class="cycle-content relative z-10 md:absolute');
  });

  it('loads the car with the other status reads, never for a private profile (BR8.3)', () => {
    const guarded = SHELL.slice(SHELL.indexOf('if (!loadError && driver && !privateProfile) {'));
    expect(guarded).toContain('loadHeaderCars(supabaseEnv, driver, seasons)');
    expect(SHELL.match(/loadHeaderCars\(/g)).toHaveLength(1);
  });
});

describe('the filters', () => {
  it('label the count filter Class and keep its hook (BR6.2)', () => {
    expect(FILTERS).toMatch(/<span class=\{labelClass\}>Class<\/span>\s*<select data-profile-count/);
    expect(FILTERS).not.toContain('>Count<');
  });

  it('offer Show Percentages, unticked and with no name, so Save Profile never posts it (BR7.1)', () => {
    const box = FILTERS.match(/<input\b[^>]*data-profile-percent[^>]*>\s*([^<]*)/)!;
    expect(box[1].trim()).toBe('Show Percentages');
    expect(box[0]).toContain('type="checkbox"');
    expect(box[0]).not.toMatch(/\s(name=|checked|data-held-setting)/);
  });
});

describe('Show Percentages', () => {
  const keys = (source: string, on: boolean) =>
    [...source.matchAll(/<th [^>]*?data-sort-key=(?:"(\w+)"|\{`?([^`}]*)`?\}|\{([\w.]+)\})[^>]*>/g)]
      .filter((m) => m[0].includes(on ? 'percent-on' : 'percent-off'))
      .map((m) => m[1] ?? m[2] ?? m[3]);

  it('hides one of the two forms in CSS, the percentage by default', () => {
    expect(css).toMatch(
      /\[data-percent='true'\] \.percent-off,\s*\[data-driver-profile\]:not\(\[data-percent='true'\]\) \.percent-on \{\s*display: none;/,
    );
  });

  it('gives each form of a column its own sort key, and a dash sorts last (BR7.7, BR7.8)', () => {
    expect(keys(RACES, false)).toEqual(['laps', 'led']);
    expect(keys(RACES, true)).toEqual(['lapsPct', 'ledPct']);
    expect(keys(SEASONS, false).slice(-2)).toEqual(['laps', 'lapsLed']);
    expect(keys(SEASONS, true).slice(-2)).toEqual(['lapsPct', 'lapsLedPct']);
    expect(keys(SEASONS, true)).toHaveLength(4);
    for (const [source, cols] of [
      [RACES, ['lapsPct', 'ledPct']],
      [SEASONS, ['lapsPct', 'lapsLedPct']],
    ] as const)
      for (const col of cols) expect(source).toMatch(new RegExp(`<PercentCell [^>]*col="${col}"`));
    expect(CELL).toContain("data-sort-missing={percent.sort === null ? '' : undefined}");
    expect(CELL).toContain("'percent-on'");
  });

  it('converts Splits’ counts and Led only, and gives every view what it divides by', () => {
    const converted = SPLITS.slice(SPLITS.indexOf('const PERCENT_OF'), SPLITS.indexOf('---', 10));
    expect([...converted.matchAll(/^ {2}(\w+): '%/gm)].map((m) => m[1])).toEqual([
      'starts',
      'wins',
      'podiums',
      'top5s',
      'lapsLed',
    ]);
    expect(TOTALS).toContain("t.percent && 'percent-off'");
    expect(FRAGMENT).toContain('<SeasonsView rows={data.seasonRows} races={data.races} />');
    expect(FRAGMENT).toContain('starts={data.races.length}');
  });
});

describe('the Liveries view', () => {
  it('is an Upload Livery card, then a Saved Liveries card, side by side in the tree and the same width (BR6.1)', () => {
    const upload = LIVERIES.indexOf('<section class={cardClass} data-testid="liveries-upload">');
    const saved = LIVERIES.indexOf('<section class={cardClass} data-testid="liveries-saved">');
    expect(upload).toBeGreaterThan(-1);
    expect(saved).toBeGreaterThan(upload);
    const first = LIVERIES.slice(upload, saved);
    expect(first.match(/<section\b/g)).toHaveLength(1);
    expect(first.match(/<\/section>/g)).toHaveLength(1);
    expect(first).toContain('>Upload Livery</h3>');
    expect(first).toContain('data-liveries-status');
    const second = LIVERIES.slice(saved);
    expect(second).toContain('>Saved Liveries</h3>');
    expect(second.indexOf('data-liveries-rows')).toBeGreaterThan(-1);
    // The view around them is not a card itself.
    expect(ACCOUNT).toMatch(/<section class="hidden min-w-0 scroll-mt-24" \{\.\.\.panel\('liveries'\)\}>/);
  });
});
