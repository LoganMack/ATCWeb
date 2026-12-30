/**
 * The car in the driver profile's header (docs/driver-profile.md): this season's drawn livery first, then the
 * plain picture of the car last raced, then none; nothing is read for a hidden driver, and a failed read only
 * costs the picture.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { loadHeaderCar } from '../../src/lib/driverPage/headerCar';

const env: SupabaseEnv = { url: 'https://db.example.test', anonKey: 'anon-key' };
const DRIVER = { id: '99999999-0000-0000-0000-000000000701' };
const HONDA = 'Honda Civic Type R TCR';

/** Answers each table with its rows, or with a 500 for null; returns the requested addresses. */
function stubReads(tables: Record<string, unknown[] | null>): URL[] {
  const calls: URL[] = [];
  vi.stubGlobal('fetch', (input: string) => {
    const url = new URL(String(input));
    calls.push(url);
    const rows = tables[url.pathname.split('/rest/v1/')[1]];
    return Promise.resolve(
      rows ? new Response(JSON.stringify(rows)) : new Response('upstream failure', { status: 500 }),
    );
  });
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadHeaderCar', () => {
  it('shows the livery drawn for the current season, whatever car was raced last', async () => {
    const calls = stubReads({
      spotter_renders_shown: [{ image_path: 'liv1/abc.webp' }],
      driver_last_cars: [{ car_name: HONDA }],
    });
    expect(await loadHeaderCar(env, DRIVER, 's19')).toBe(
      'https://db.example.test/storage/v1/object/public/spotter-cars/liv1/abc.webp',
    );
    // Two small reads, each for this driver only.
    expect(calls).toHaveLength(2);
    for (const url of calls) expect(url.searchParams.get('driver_id')).toBe(`eq.${DRIVER.id}`);
    expect(calls[0].searchParams.get('season_id')).toBe('eq.s19');
  });

  it('falls back to the plain picture of the car last raced', async () => {
    stubReads({ spotter_renders_shown: [], driver_last_cars: [{ car_name: HONDA }] });
    expect(await loadHeaderCar(env, DRIVER, 's19')).toBe('/images/spotter/hondacivictyper.webp');
  });

  it('shows no car for a car with no picture, or a driver who never raced', async () => {
    stubReads({ spotter_renders_shown: [], driver_last_cars: [{ car_name: 'Skip Barber' }] });
    expect(await loadHeaderCar(env, DRIVER, 's19')).toBeNull();
    stubReads({ spotter_renders_shown: [], driver_last_cars: [] });
    expect(await loadHeaderCar(env, DRIVER, 's19')).toBeNull();
  });

  it('reads nothing for a hidden driver', async () => {
    const calls = stubReads({
      spotter_renders_shown: [{ image_path: 'liv1/abc.webp' }],
      driver_last_cars: [{ car_name: HONDA }],
    });
    expect(await loadHeaderCar(env, { ...DRIVER, is_hidden: true }, 's19')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('logs a failed read and shows no car instead of failing the page', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubReads({ spotter_renders_shown: null, driver_last_cars: [{ car_name: HONDA }] });
    expect(await loadHeaderCar(env, DRIVER, 's19')).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
