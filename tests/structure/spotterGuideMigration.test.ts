/** The Spotter Guide migration's access rules. supabase/checks/spotter-guide-fixtures.sql runs them in Postgres. */
import { describe, expect, it } from 'vitest';
import up from '../../supabase/migrations/20261229120000_spotter_guide.sql?raw';
import down from '../../supabase/down/20261229120000_spotter_guide.down.sql?raw';
import workflow from '../../.github/workflows/migrations-pr.yml?raw';
import { CAR_SPECS } from '../../src/lib/carSpecs';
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
