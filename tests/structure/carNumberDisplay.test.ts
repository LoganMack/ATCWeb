/**
 * Every driver number shows as typed (driver-profile-redesign FR3, BR3.1): pages, components and page scripts build
 * "#04" with the src/lib/carNumber.ts helpers, never from the whole number, which has lost its zeroes.
 */
import { describe, expect, it } from 'vitest';

// Bundled by Vite's glob import, so the test needs no Node file-system access.
const SOURCES = import.meta.glob(
  ['/src/{components,layouts,pages}/**/*.{astro,ts}', '/src/lib/**/*.ts', '/src/scripts/**/*.ts'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

/**
 * Not a driver's number for display: the lap charts carry iRacing's own number text, and the import's messages
 * repeat the uploaded row.
 */
const EXEMPT = ['/src/scripts/lapChart.ts', '/src/scripts/lapData.ts', '/src/lib/raceResultsImport.ts'];

/** `#{x.car_number}`, `#${x.carNumber}` or `#${String(x.car_number)}`. */
const HASH_NUMBER = /#\$?\{[^}]*\b(?:car_number|carNumber)\b(?!\()[^}]*\}/g;
/** The whole number on its own between tags: `>{x.car_number}<`. */
const BARE_NUMBER = />\s*\{[\w.!?]*\bcar_number\}\s*</g;

const offenders = (text: string) => [
  ...(text.match(HASH_NUMBER) ?? []).filter((m) => !m.includes('car_number_text')),
  ...(text.match(BARE_NUMBER) ?? []),
];

describe('driver numbers on screen', () => {
  it('recognises a number built without the helper', () => {
    expect(offenders('<b>#{row.driver.car_number}</b>')).toHaveLength(1);
    expect(offenders('`#${driver!.car_number} ${name}`')).toHaveLength(1);
    expect(offenders('`#${entry.carNumber}`')).toHaveLength(1);
    expect(offenders('<span>{driver.car_number}</span>')).toHaveLength(1);
    expect(offenders('{carNumberLabel(driver)} #{entry.carNumberText}')).toEqual([]);
  });

  it('always goes through the shared helper', () => {
    expect(Object.keys(SOURCES)).toContain('/src/pages/standings/fragment.astro');
    const found = Object.entries(SOURCES)
      .filter(([path]) => !EXEMPT.includes(path))
      .flatMap(([path, text]) => offenders(text).map((match) => `${path}: ${match}`));
    // Award winners carry the text under `carNumber`, and Numbers search text is the plain number by design.
    const allowed = [
      '/src/pages/awards/fragment.astro: #{w.carNumber}',
      '/src/pages/awards/fragment.astro: #{r.driver.carNumber}',
      '/src/lib/results/numberStats.ts: #${carNumber}',
    ];
    expect(found.filter((f) => !allowed.includes(f))).toEqual([]);
  });

  it('shows the profile number and the Link Driver rows as typed', () => {
    const header = SOURCES['/src/components/ProfileHeader.astro'];
    expect(header).toContain('const numberText = carNumberText(driver);');
    expect(header.match(/\{numberText\}/g)).toHaveLength(2);
    expect(header).not.toContain('driver.car_number');
    expect(SOURCES['/src/pages/link-driver.astro']).toContain("data-number={carNumberText(d) ?? ''}");
  });
});
