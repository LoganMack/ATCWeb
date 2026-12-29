/** The Spotter Guide migration's access rules. supabase/checks/spotter-guide-fixtures.sql runs them in Postgres. */
import { describe, expect, it } from 'vitest';
import up from '../../supabase/migrations/20261229120000_spotter_guide.sql?raw';
import down from '../../supabase/down/20261229120000_spotter_guide.down.sql?raw';
import seasonsUp from '../../supabase/migrations/20261230120000_spotter_guide_seasons.sql?raw';
import seasonsDown from '../../supabase/down/20261230120000_spotter_guide_seasons.down.sql?raw';
import workflow from '../../.github/workflows/migrations-pr.yml?raw';
import { CAR_SPECS, LIVERY_CARS } from '../../src/lib/carSpecs';
import { SPOTTER_IMAGE_MAX_BYTES } from '../../src/lib/spotterRenders';

describe('the Spotter Guide migration', () => {
  it.each([/check \(car_name in \(([^)]*)\)\)/, /r\.car_name in \(([^)]*)\)/])(
    'allows exactly the site’s four cars: %s',
    (pattern) => {
      const list = pattern.exec(up)?.[1] ?? '';
      expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual(
        CAR_SPECS.map((c) => c.carName).sort(),
      );
    },
  );

  it('gives visitors only the shown view, and the functions only to the service role', () => {
    const toVisitors = [...up.matchAll(/^grant (.+) to ([^;]*(?:anon|authenticated)[^;]*);/gm)].map(
      (m) => m[1],
    );
    expect(toVisitors).toEqual([
      'insert (car_name) on table public.liveries',
      'update (car_name) on table public.liveries',
      'select on table public.spotter_renders_shown',
      'select on table public.driver_last_cars',
    ]);
    expect(up.match(/^revoke all on function .* from public, anon, authenticated;/gm)).toHaveLength(3);
    expect(up).toContain('not coalesce(s.hide_name, false)');
  });

  it('keeps the bucket limit in step with the endpoint', () => {
    expect(up).toContain(`true, ${SPOTTER_IMAGE_MAX_BYTES}, '{image/webp}'`);
  });

  it('drops everything it made, and its checks run in CI', () => {
    for (const [, kind, name] of up.matchAll(/^create (view|table|function) ([\w.]+)/gm)) {
      expect(down).toContain(`drop ${kind} ${name}`);
    }
    expect(down).toContain('drop column car_name');
    expect(workflow).toContain('supabase/checks/spotter-guide-fixtures.sql');
  });
});

describe('the Spotter Guide seasons migration', () => {
  const cars = (sql: string) =>
    [...(/check \(car_name in \(([^)]*)\)\)/.exec(sql)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);

  it('allows exactly the cars the upload form offers, and the four again when undone', () => {
    expect(cars(seasonsUp).sort()).toEqual(LIVERY_CARS.map((c) => c.carName).sort());
    expect(cars(seasonsDown).sort()).toEqual(CAR_SPECS.map((c) => c.carName).sort());
  });

  it('caps liveries at one per car and season under the same per-account lock', () => {
    expect(seasonsUp).toContain(
      "pg_advisory_xact_lock(hashtextextended('liveries:' || new.profile_id::text, 0))",
    );
    expect(seasonsUp).toContain('l.car_name is not distinct from new.car_name');
    expect(seasonsUp).toContain("raise exception 'LIMIT_REACHED:");
  });

  it('opens only the season list to visitors', () => {
    expect(seasonsUp.match(/^grant .*;/gm)).toEqual([
      'grant select on table public.spotter_season_drivers to anon, authenticated;',
    ]);
    expect(seasonsDown).toContain('drop view public.spotter_season_drivers;');
  });
});
