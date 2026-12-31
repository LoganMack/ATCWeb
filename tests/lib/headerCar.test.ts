/**
 * The cars in the driver profile's header (docs/driver-profile.md): every drawn livery, else the plain picture
 * of the car last raced, else none; nothing is read for a hidden driver, and a failed read only
 * costs the picture.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { loadHeaderCars } from '../../src/lib/driverPage/headerCar';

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

const SEASONS = [
  { id: 's19', name: 'ATC19', number: 19 },
  { id: 's18', name: 'ATC18', number: 18 },
];
const livery = (season_id: string, position: number, name: string | null = null) => ({
  season_id,
  position,
  name,
  car_name: HONDA,
  image_path: `${season_id}/${position}.webp`,
});
const drawn = (path: string) => `https://db.example.test/storage/v1/object/public/spotter-cars/${path}`;
const urls = async (driver: Parameters<typeof loadHeaderCars>[1] = DRIVER) =>
  (await loadHeaderCars(env, driver, SEASONS)).map((car) => car.url);

describe('loadHeaderCars', () => {
  it('gives every drawn livery, newest season first and the active one first in each', async () => {
    const calls = stubReads({
      spotter_liveries_shown: [
        livery('s18', 2),
        livery('s19', 2),
        livery('s18', 1, 'Night Shift'),
        livery('s19', 1),
      ],
      driver_last_cars: [{ car_name: HONDA }],
    });
    const cars = await loadHeaderCars(env, DRIVER, SEASONS);
    expect(cars.map((car) => car.url)).toEqual(
      ['s19/1', 's19/2', 's18/1', 's18/2'].map((p) => drawn(`${p}.webp`)),
    );
    expect(cars[2].title).toBe(`ATC18, Night Shift, ${HONDA}`);
    // Two small reads, each for this driver only; undrawn liveries are not asked for.
    expect(calls).toHaveLength(2);
    for (const url of calls) expect(url.searchParams.get('driver_id')).toBe(`eq.${DRIVER.id}`);
    expect(calls[0].searchParams.get('image_path')).toBe('not.is.null');
  });

  it('falls back to the plain picture of the car last raced', async () => {
    stubReads({ spotter_liveries_shown: [], driver_last_cars: [{ car_name: HONDA }] });
    expect(await urls()).toEqual(['/images/spotter/hondacivictyper.webp']);
  });

  it('shows no car for a car with no picture, or a driver who never raced', async () => {
    stubReads({ spotter_liveries_shown: [], driver_last_cars: [{ car_name: 'Skip Barber' }] });
    expect(await urls()).toEqual([]);
    stubReads({ spotter_liveries_shown: [], driver_last_cars: [] });
    expect(await urls()).toEqual([]);
  });

  it('reads nothing for a hidden driver', async () => {
    const calls = stubReads({
      spotter_liveries_shown: [livery('s19', 1)],
      driver_last_cars: [{ car_name: HONDA }],
    });
    expect(await urls({ ...DRIVER, is_hidden: true })).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('logs a failed read and shows no car instead of failing the page', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubReads({ spotter_liveries_shown: null, driver_last_cars: [{ car_name: HONDA }] });
    expect(await urls()).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });
});
