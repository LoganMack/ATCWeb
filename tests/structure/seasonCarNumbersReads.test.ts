/**
 * Season car numbers on display (BR1.3, BR3.1, project rule "route data access through src/lib"): pages never
 * read driver_season_car_numbers or call resolveSeasonCarNumber themselves; the single-season pages go through
 * src/lib/seasonCarNumbers.ts, and the career-wide pages keep the primary number. Incident lines (History >
 * Incidents, the profile Incidents tab) show the number used in each incident's season, applied by
 * src/lib/incidents.ts (pace-numbers-awards FR3).
 */
import { describe, expect, it } from 'vitest';

// Bundled by Vite's glob import, so the test needs no Node file-system access.
const PAGES = import.meta.glob(['/src/pages/**/*.astro', '/src/pages/**/*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const LIB = import.meta.glob(['/src/lib/incidents.ts', '/src/lib/driverPage/load.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const LIB_INCIDENTS = LIB['/src/lib/incidents.ts'];
const DRIVER_PAGE_LOAD = LIB['/src/lib/driverPage/load.ts'];

/** A string literal naming the table, as a PostgREST path would: a read, not a mention in a comment. */
const TABLE_READ = /['"`/]driver_season_car_numbers\b/;

describe('season car numbers in pages', () => {
  it('reads the pages', () => {
    expect(Object.keys(PAGES)).toContain('/src/pages/standings/fragment.astro');
  });

  it('never reads the table or calls the resolver from a page (BR1.3)', () => {
    const offenders = Object.entries(PAGES)
      .filter(([, src]) => TABLE_READ.test(src) || /\bresolveSeasonCarNumber\b/.test(src))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it('applies the shared helpers on the single-season pages (FR2, FR3)', () => {
    for (const path of [
      '/src/pages/results/[subsessionId]/incidents/fragment.astro',
      '/src/pages/results/[subsessionId]/incidents/submissions/fragment.astro',
      '/src/pages/standings/fragment.astro',
      '/src/pages/champions/fragment.astro',
      '/src/pages/awards/fragment.astro',
      '/src/pages/teams/fragment.astro',
      '/src/pages/interviews/fragment.astro',
      '/src/pages/home/fragment.astro',
    ]) {
      expect(PAGES[path], path).toMatch(/lib\/seasonCarNumbers'|withSeasonInvolvedCars/);
    }
  });

  it('keeps the primary number on career-wide pages (FR4.1, BR3.1)', () => {
    const careerWide = Object.keys(PAGES).filter((path) =>
      /^\/src\/pages\/(hall-of-fame|driver-stats|team-stats|roster|media)[/.]/.test(path),
    );
    expect(careerWide.length).toBeGreaterThan(0);
    for (const path of careerWide) expect(PAGES[path], path).not.toMatch(/seasonCarNumbers/);
  });

  // pace-numbers-awards FR3.1, FR3.4, BR3.1: incident lines show the number used in the incident's season.
  // The incident readers apply it, so History > Incidents and the profile Incidents tab get it through
  // src/lib/incidents.ts and never touch the season number helpers themselves.
  it('season-numbers incident lines through src/lib/incidents.ts (FR3.1, BR3.1)', () => {
    expect(LIB_INCIDENTS).toMatch(/from '\.\/seasonCarNumbers'/);
    expect(LIB_INCIDENTS).toMatch(/\bwithSeasonNumber\(/);
    expect(PAGES['/src/pages/incidents/fragment.astro']).toMatch(/\bgetAllIncidents\b.*lib\/incidents'/);
    expect(PAGES['/src/pages/drivers/[id].astro']).toMatch(/\bloadIncidentPanel\b.*lib\/incidents'/);
    expect(DRIVER_PAGE_LOAD).toMatch(/\bgetIncidentsForDriver\b.*'\.\.\/incidents'/);
    for (const path of ['/src/pages/incidents/fragment.astro', '/src/pages/drivers/[id].astro'])
      expect(PAGES[path], path).not.toMatch(/seasonCarNumbers/);
  });
});
