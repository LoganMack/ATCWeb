/**
 * Serve-stale-while-refreshing rules in src/lib/edgeCache.ts: the windows a page declares, the stored-copy
 * format and the per-instance refresh guard (BR2.1-BR2.4, BR2.6, BR3.1).
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_STALE_SECONDS,
  PAGE_CACHE_CONTROL_HEADER,
  STORED_AT_HEADER,
  cacheKeyUrl,
  cacheWindows,
  createRefreshGuard,
  readStoredCopy,
  toStoredCopy,
} from '../../src/lib/edgeCache';
import { canonicalSeasonNumber } from '../../src/lib/compareRows';
import { resolveCompareSeason } from '../../src/lib/results/compareStats';
import type { Season } from '../../src/lib/db/seasons';

const PAGE_CC = 'public, s-maxage=60, stale-while-revalidate=300';
const STORED_AT = 1_800_000_000_000;

function page(cacheControl: string, body = '<p>standings</p>'): Response {
  return new Response(body, {
    status: 200,
    headers: { 'Cache-Control': cacheControl, 'Content-Type': 'text/html' },
  });
}

/** A copy as the edge cache hands it back, stored at STORED_AT. */
function storedPage(cacheControl = PAGE_CC): Response {
  return toStoredCopy(page(cacheControl), STORED_AT);
}

describe('cacheWindows', () => {
  it('reads the fresh and stale windows a page declares', () => {
    expect(cacheWindows(PAGE_CC)).toEqual({ freshSeconds: 60, staleSeconds: 300 });
  });

  it('gives a stale window of 0 when the page declares only s-maxage', () => {
    expect(cacheWindows('public, s-maxage=120')).toEqual({ freshSeconds: 120, staleSeconds: 0 });
  });

  it('caps a long stale window at an hour', () => {
    expect(cacheWindows('public, s-maxage=86400, stale-while-revalidate=604800')).toEqual({
      freshSeconds: 86400,
      staleSeconds: MAX_STALE_SECONDS,
    });
    expect(MAX_STALE_SECONDS).toBe(3600);
  });

  it('is null when there is no s-maxage, so the page sets no edge lifetime', () => {
    expect(cacheWindows('public, max-age=3600')).toBeNull();
    expect(cacheWindows('no-store')).toBeNull();
    expect(cacheWindows(null)).toBeNull();
  });
});

describe('toStoredCopy', () => {
  it('keeps the copy for fresh plus stale time and records when and what the page declared', async () => {
    const original = page(PAGE_CC, '<p>body</p>');
    const copy = toStoredCopy(original, STORED_AT);

    expect(copy.headers.get('Cache-Control')).toBe('public, s-maxage=360');
    expect(copy.headers.get(STORED_AT_HEADER)).toBe(String(STORED_AT));
    expect(copy.headers.get(PAGE_CACHE_CONTROL_HEADER)).toBe(PAGE_CC);
    // A clone: the response sent to the visitor keeps its own header and body.
    expect(original.headers.get('Cache-Control')).toBe(PAGE_CC);
    expect(await copy.text()).toBe('<p>body</p>');
    expect(await original.text()).toBe('<p>body</p>');
  });
});

describe('readStoredCopy', () => {
  it('is fresh at 59 s', () => {
    expect(readStoredCopy(storedPage(), STORED_AT + 59_000).state).toBe('fresh');
  });

  it('is stale at 61 s', () => {
    expect(readStoredCopy(storedPage(), STORED_AT + 61_000).state).toBe('stale');
  });

  it('is expired at 361 s, past fresh plus stale time', () => {
    expect(readStoredCopy(storedPage(), STORED_AT + 361_000).state).toBe('expired');
  });

  it('counts a copy stored before this format (no stored-at) as fresh', () => {
    const legacy = page(PAGE_CC);
    const { state, response } = readStoredCopy(legacy, STORED_AT + 10 * 60_000);
    expect(state).toBe('fresh');
    expect(response.headers.get('Cache-Control')).toBe(PAGE_CC);
  });

  it('restores the declared Cache-Control and removes the internal headers', async () => {
    const { response } = readStoredCopy(storedPage(), STORED_AT + 61_000);
    expect(response.headers.get('Cache-Control')).toBe(PAGE_CC);
    expect(response.headers.has(STORED_AT_HEADER)).toBe(false);
    expect(response.headers.has(PAGE_CACHE_CONTROL_HEADER)).toBe(false);
    expect(response.headers.get('Content-Type')).toBe('text/html');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<p>standings</p>');
  });
});

describe('cacheKeyUrl', () => {
  it('has one key per page, with no broadcaster variant (only signed-out renders are stored)', () => {
    const key = cacheKeyUrl(new URL('https://x.test/standings?season=atc-17&__variant=broadcaster'));
    expect(key).toBe('https://x.test/standings?season=atc-17');
    expect(cacheKeyUrl.length).toBe(1);
  });

  it('keys the incident page shell and fragment on from=reporting (nav-admin-polish BR2.6)', () => {
    expect(cacheKeyUrl(new URL('https://x.test/results/42/incidents?from=reporting&season=atc-18'))).toBe(
      'https://x.test/results/42/incidents?from=reporting&season=atc-18',
    );
    expect(
      cacheKeyUrl(new URL('https://x.test/results/42/incidents/fragment?view=reports&from=reporting')),
    ).toBe('https://x.test/results/42/incidents/fragment?from=reporting&view=reports');
  });

  it('drops any other from value, so it shares the page without the marker', () => {
    for (const value of ['xyz', 'REPORTING', '']) {
      expect(
        cacheKeyUrl(new URL(`https://x.test/results/42/incidents?view=reports&from=${value}`)),
        value,
      ).toBe('https://x.test/results/42/incidents?view=reports');
    }
  });

  it('ignores from on every other route', () => {
    expect(cacheKeyUrl(new URL('https://x.test/results/42?from=reporting&season=atc-18'))).toBe(
      'https://x.test/results/42?season=atc-18',
    );
    expect(cacheKeyUrl(new URL('https://x.test/standings?from=reporting'))).toBe('https://x.test/standings');
  });

  it('keys Advanced Stats on class, season and view, never on the slot picks (BR5.2)', () => {
    for (const path of ['/advanced-stats', '/advanced-stats/fragment']) {
      expect(
        cacheKeyUrl(
          new URL(`https://x.test${path}?a=d:1&class=Delta&b=t:2&season=17&c=c:x&d=d:3&view=compare`),
        ),
        path,
      ).toBe(`https://x.test${path}?class=Delta&season=17&view=compare`);
      expect(cacheKeyUrl(new URL(`https://x.test${path}?a=d:1&b=d:2`)), path).toBe(`https://x.test${path}`);
    }
  });

  it('drops an unknown class, view or season on Advanced Stats, so stray values share the default copy', () => {
    expect(
      cacheKeyUrl(new URL('https://x.test/advanced-stats/fragment?class=alpha&view=table&season=atc-17')),
    ).toBe('https://x.test/advanced-stats/fragment');
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats?class=Combined&season=all'))).toBe(
      'https://x.test/advanced-stats?class=Combined&season=all',
    );
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats?season=12345'))).toBe(
      'https://x.test/advanced-stats',
    );
  });

  it('keys the four Advanced Stats views and the calculator championship on the shell (points-calc FR1)', () => {
    for (const view of ['compare', 'contenders', 'irating', 'lineups']) {
      expect(cacheKeyUrl(new URL(`https://x.test/advanced-stats?view=${view}`))).toBe(
        `https://x.test/advanced-stats?view=${view}`,
      );
    }
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats?view=matrix'))).toBe(
      'https://x.test/advanced-stats',
    );
    // The removed Points Scenarios view renders Points Contenders, so it shares that copy rather than storing its own.
    expect(
      cacheKeyUrl(
        new URL('https://x.test/advanced-stats?view=scenarios&season=18&championship=delta_team&x=1'),
      ),
    ).toBe('https://x.test/advanced-stats?championship=delta_team&season=18&view=contenders');
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats?view=scenarios'))).toBe(
      'https://x.test/advanced-stats?view=contenders',
    );
    // Overall is the bare key, and unknown championships share it.
    for (const value of ['overall', 'Overall', 'teams', '']) {
      expect(
        cacheKeyUrl(new URL(`https://x.test/advanced-stats?view=contenders&championship=${value}`)),
      ).toBe('https://x.test/advanced-stats?view=contenders');
    }
  });

  it('keys Lineup Changes on the shell with its season, so it never shares the Compare copy (lineup-changes BR1.1)', () => {
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats?view=lineups&season=18&x=1'))).toBe(
      'https://x.test/advanced-stats?season=18&view=lineups',
    );
  });

  it('keys the lineups fragment on a canonical season number only (lineup-changes NFR2.2)', () => {
    expect(
      cacheKeyUrl(
        new URL('https://x.test/advanced-stats/lineups/fragment?season=18&view=lineups&class=Alpha'),
      ),
    ).toBe('https://x.test/advanced-stats/lineups/fragment?season=18');
    for (const value of ['all', 'abc', '018', '0', '']) {
      expect(
        cacheKeyUrl(new URL(`https://x.test/advanced-stats/lineups/fragment?season=${value}`)),
        value,
      ).toBe('https://x.test/advanced-stats/lineups/fragment');
    }
  });

  it('keys the calculator fragment on season and championship only, never on edits (points-calc FR2.8)', () => {
    expect(
      cacheKeyUrl(
        new URL(
          'https://x.test/advanced-stats/points/fragment?championship=alpha&season=18&view=scenarios&e=1',
        ),
      ),
    ).toBe('https://x.test/advanced-stats/points/fragment?championship=alpha&season=18');
    expect(
      cacheKeyUrl(new URL('https://x.test/advanced-stats/points/fragment?season=0018&championship=Alpha')),
    ).toBe('https://x.test/advanced-stats/points/fragment');
  });

  it('keys the ratings fragment on the three rating classes only (points-calc FR7.1)', () => {
    for (const value of ['Alpha', 'Gamma', 'Delta']) {
      expect(cacheKeyUrl(new URL(`https://x.test/advanced-stats/ratings/fragment?class=${value}`))).toBe(
        `https://x.test/advanced-stats/ratings/fragment?class=${value}`,
      );
    }
    for (const value of ['Overall', 'Combined', 'gamma', 'x']) {
      expect(
        cacheKeyUrl(new URL(`https://x.test/advanced-stats/ratings/fragment?class=${value}&season=18`)),
      ).toBe('https://x.test/advanced-stats/ratings/fragment');
    }
  });

  it('keys a rating history on its class and a well-formed driver key only', () => {
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(
      cacheKeyUrl(new URL(`https://x.test/advanced-stats/ratings/history?driver=h42&class=Alpha&x=1`)),
    ).toBe('https://x.test/advanced-stats/ratings/history?class=Alpha&driver=h42');
    expect(cacheKeyUrl(new URL(`https://x.test/advanced-stats/ratings/history?driver=${uuid}`))).toBe(
      `https://x.test/advanced-stats/ratings/history?driver=${uuid}`,
    );
    // An unknown class or a malformed key never gets its own copy.
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats/ratings/history?driver=h42&class=gamma'))).toBe(
      'https://x.test/advanced-stats/ratings/history?driver=h42',
    );
    for (const bad of ['x42', 'h42%27', 'h1234567890123', '']) {
      expect(cacheKeyUrl(new URL(`https://x.test/advanced-stats/ratings/history?driver=${bad}`)), bad).toBe(
        'https://x.test/advanced-stats/ratings/history',
      );
    }
  });

  it('keeps the Advanced Stats season only in canonical form, so 0007 or 9999 never get their own copy', () => {
    for (const path of ['/advanced-stats', '/advanced-stats/fragment']) {
      for (const value of ['0007', '07', '9999', '-1', 'abc', '0', '']) {
        expect(cacheKeyUrl(new URL(`https://x.test${path}?season=${value}`)), `${path} ${value}`).toBe(
          `https://x.test${path}`,
        );
      }
      expect(cacheKeyUrl(new URL(`https://x.test${path}?season=17`))).toBe(`https://x.test${path}?season=17`);
      expect(cacheKeyUrl(new URL(`https://x.test${path}?season=7`))).toBe(`https://x.test${path}?season=7`);
    }
  });

  it('reads the season the same way on the page, so a dropped value renders All like the bare key', () => {
    const seasons = [
      { id: 's7', name: 'ATC7', number: 7, is_current: false },
      { id: 's17', name: 'ATC17', number: 17, is_current: false },
    ] as Season[];
    for (const value of ['0007', '07', '9999', '-1', 'abc']) {
      expect(canonicalSeasonNumber(value), value).toBeNull();
      expect(resolveCompareSeason(value, seasons), value).toBeNull();
    }
    expect(resolveCompareSeason('7', seasons)?.id).toBe('s7');
    expect(resolveCompareSeason('17', seasons)?.id).toBe('s17');
  });

  it('keys a driver profile and its fragment on a season number only (driver profile Season filter)', () => {
    for (const path of ['/drivers/x', '/drivers/x/fragment']) {
      const key = (query: string) => cacheKeyUrl(new URL(`https://x.test${path}?${query}`));
      expect(key('season=17&view=splits&count=class')).toBe(`https://x.test${path}?season=17`);
      expect(key('season=0017')).toBe(`https://x.test${path}`);
    }
    // The awards card always holds every season.
    expect(cacheKeyUrl(new URL('https://x.test/drivers/x/awards?season=17'))).toBe(
      'https://x.test/drivers/x/awards',
    );
  });

  it('keeps class=Combined on Driver Stats and drops an unknown class (BR3.1)', () => {
    expect(cacheKeyUrl(new URL('https://x.test/driver-stats/fragment?class=Combined'))).toBe(
      'https://x.test/driver-stats/fragment?class=Combined',
    );
    expect(cacheKeyUrl(new URL('https://x.test/driver-stats?class=Overall'))).toBe(
      'https://x.test/driver-stats?class=Overall',
    );
    expect(cacheKeyUrl(new URL('https://x.test/driver-stats?class=Nonsense'))).toBe(
      'https://x.test/driver-stats',
    );
  });

  // pace-numbers-awards BR7.1, BR7.3.
  it('keys Awards and its fragment on a known category and a season number (FR5.6, BR5.6)', () => {
    for (const path of ['/awards', '/awards/fragment']) {
      expect(cacheKeyUrl(new URL(`https://x.test${path}?season=17&category=dominator&x=1`))).toBe(
        `https://x.test${path}?category=dominator&season=17`,
      );
      expect(cacheKeyUrl(new URL(`https://x.test${path}?category=mostWins&season=017`))).toBe(
        `https://x.test${path}`,
      );
      expect(cacheKeyUrl(new URL(`https://x.test${path}?category=rookieOfTheSeason&season=all`))).toBe(
        `https://x.test${path}`,
      );
    }
  });

  it('keys the Pace Analysis view and fragment on a season number and a known class (FR6.11, BR7.1)', () => {
    expect(cacheKeyUrl(new URL('https://x.test/advanced-stats?view=pace&season=17&class=Gamma&x=1'))).toBe(
      'https://x.test/advanced-stats?class=Gamma&season=17&view=pace',
    );
    expect(
      cacheKeyUrl(new URL('https://x.test/advanced-stats/pace/fragment?class=Gamma&season=17&x=1')),
    ).toBe('https://x.test/advanced-stats/pace/fragment?class=Gamma&season=17');
    // Combined reads as Overall and junk falls back, so they share the bare key.
    for (const query of ['class=Combined', 'class=gamma', 'season=017', 'season=all']) {
      expect(cacheKeyUrl(new URL(`https://x.test/advanced-stats/pace/fragment?${query}`)), query).toBe(
        'https://x.test/advanced-stats/pace/fragment',
      );
    }
  });

  it('keys Numbers and its fragment on a known class only (FR4.7)', () => {
    for (const path of ['/number-stats', '/number-stats/fragment']) {
      for (const value of ['Combined', 'Alpha', 'Gamma', 'Delta']) {
        expect(cacheKeyUrl(new URL(`https://x.test${path}?class=${value}&x=1`)), `${path} ${value}`).toBe(
          `https://x.test${path}?class=${value}`,
        );
      }
      for (const value of ['alpha', 'junk', '']) {
        expect(cacheKeyUrl(new URL(`https://x.test${path}?class=${value}`)), `${path} ${value}`).toBe(
          `https://x.test${path}`,
        );
      }
    }
  });
});

describe('createRefreshGuard', () => {
  function clock(start = 0) {
    let now = start;
    return { now: () => now, advance: (ms: number) => (now += ms) };
  }

  it('refuses a second refresh of the same key within 30 s', () => {
    const c = clock();
    const guard = createRefreshGuard(c.now);
    expect(guard.tryStart('k')).toBe(true);
    c.advance(29_000);
    expect(guard.tryStart('k')).toBe(false);
  });

  it('allows a refresh again once the first one finishes', () => {
    const guard = createRefreshGuard(clock().now);
    expect(guard.tryStart('k')).toBe(true);
    guard.finish('k');
    expect(guard.tryStart('k')).toBe(true);
  });

  it('allows a refresh after 30 s even if the first one never finished', () => {
    const c = clock();
    const guard = createRefreshGuard(c.now);
    expect(guard.tryStart('k')).toBe(true);
    c.advance(30_000);
    expect(guard.tryStart('k')).toBe(true);
  });

  it('keeps keys independent', () => {
    const guard = createRefreshGuard(clock().now);
    expect(guard.tryStart('https://x.test/standings')).toBe(true);
    expect(guard.tryStart('https://x.test/standings?season=atc-17')).toBe(true);
    expect(guard.tryStart('https://x.test/standings')).toBe(false);
  });
});
