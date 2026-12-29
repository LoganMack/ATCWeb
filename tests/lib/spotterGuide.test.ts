/** Roster > Spotter Guide: who is listed, in which car and picture, and how search, filters and teams behave. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import type { Driver } from '../../src/lib/db/client';
import { participationKey } from '../../src/lib/admin/driverSeasonEdit';
import { CAR_SPECS } from '../../src/lib/carSpecs';
import { buildSpotterCars, loadSpotterGuide } from '../../src/lib/spotterGuide';
import { groupByTeam, spotterView, tileMatches } from '../../src/scripts/spotterGuide';

const driver = (id: string, car_number: number | null, extra: Partial<Driver> = {}) =>
  ({
    id,
    car_number,
    name: `Driver ${id}`,
    driver_statuses: { name: 'Active' },
    driver_classes: { name: 'Alpha' },
    nationality_1: null,
    nationality_2: null,
    ...extra,
  }) as Driver;
const AUDI = 'Audi RS3 LMS Gen2 TCR';
const base = {
  storageUrl: 'https://db.test',
  seasonId: 's19',
  numbers: new Map<string, number>(),
  renders: [],
  lastCars: [],
  teams: [],
};

describe('buildSpotterCars', () => {
  it('lists numbered drivers who are not Inactive, in number order, by season number', () => {
    const cars = buildSpotterCars({
      ...base,
      drivers: [
        driver('a', 50),
        driver('b', 7),
        driver('c', null),
        driver('d', 3, { driver_statuses: { name: 'Inactive' } }),
      ],
      numbers: new Map([[participationKey('a', 's19'), 2]]),
    });
    expect(cars.map((c) => [c.driverId, c.number])).toEqual([
      ['a', 2],
      ['b', 7],
    ]);
  });

  it('shows the livery picture over the last car, else a plain picture with a note', () => {
    const [a, b, c] = buildSpotterCars({
      ...base,
      drivers: [driver('a', 1), driver('b', 2), driver('c', 3)],
      renders: [{ driver_id: 'a', car_name: AUDI, car_number: 1, image_path: 'l/f.webp' }],
      lastCars: [
        { driver_id: 'a', car_name: 'Honda Civic Type R TCR' },
        { driver_id: 'b', car_name: 'Honda Civic Type R TCR' },
      ],
    });
    expect(a).toMatchObject({
      carName: AUDI,
      imageUrl: 'https://db.test/storage/v1/object/public/spotter-cars/l/f.webp',
      note: '',
    });
    expect(b).toMatchObject({
      imageUrl: '/images/spotter/hondacivictyper.webp',
      note: 'No livery picture yet',
    });
    expect(c).toMatchObject({ carName: null, imageUrl: null });
  });

  it('has a plain picture for every series car', () => {
    for (const { carName } of CAR_SPECS) {
      const [car] = buildSpotterCars({
        ...base,
        drivers: [driver('a', 1)],
        lastCars: [{ driver_id: 'a', car_name: carName }],
      });
      expect(existsSync(`public${car.imageUrl}`), carName).toBe(true);
    }
  });

  it('gives a hidden driver no profile link and no note about a livery', () => {
    const [car] = buildSpotterCars({
      ...base,
      drivers: [driver('a', 1, { name: 'Hidden Driver', is_hidden: true })],
    });
    expect(car).toMatchObject({ name: 'Hidden Driver', profileHref: null, note: '' });
  });

  it('keeps only a real team colour', () => {
    const team = (hex: string) => ({
      driver_id: 'a',
      teams: { id: 't', name: 'Team', primary_color_hex: hex },
    });
    const colour = (hex: string) =>
      buildSpotterCars({ ...base, drivers: [driver('a', 1)], teams: [team(hex)] })[0].team?.colour;
    expect(colour('#ABCDEF')).toBe('#abcdef');
    expect(colour('red;background:url(x)')).toBeNull();
  });
});

describe('loadSpotterGuide', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fails as a whole when the pictures cannot be read, instead of saying there are none', async () => {
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input);
      if (url.includes('spotter_renders_shown')) return new Response('{}', { status: 500 });
      return new Response(
        JSON.stringify(url.includes('/seasons') ? [{ id: 's19', name: 'ATC19', is_current: true }] : []),
      );
    });
    await expect(loadSpotterGuide({ url: 'https://spot.test', anonKey: 'k' })).rejects.toThrow('500');
  });
});

describe('the page script', () => {
  const tile = { number: '61', name: 'Owen Pryce', class: 'Delta', car: AUDI, team: 'Tidewater' };
  const all = { search: '', class: 'All', car: 'All' };

  it('searches by the start of a number, or part of a driver or team', () => {
    for (const search of ['', '6', '#61', 'pryce', 'TIDE'])
      expect(tileMatches(tile, { ...all, search })).toBe(true);
    for (const search of ['1', '#611', 'audi']) expect(tileMatches(tile, { ...all, search })).toBe(false);
  });

  it('combines the class and car filters', () => {
    expect(tileMatches(tile, { ...all, class: 'Delta', car: AUDI })).toBe(true);
    expect(tileMatches(tile, { ...all, class: 'Alpha' })).toBe(false);
    expect(tileMatches(tile, { ...all, car: 'Honda Civic Type R TCR' })).toBe(false);
  });

  it('opens on Cards for no view or an unknown one', () => {
    expect([null, 'x', 'teams', 'numbers'].map(spotterView)).toEqual(['cards', 'cards', 'teams', 'numbers']);
  });

  it('groups by team in name order, with drivers without a team last', () => {
    const t = (number: string, team: string) => ({ dataset: { number, team, teamId: team && `id-${team}` } });
    const groups = groupByTeam([t('1', ''), t('2', 'Zed'), t('3', 'Apex'), t('4', 'Zed')]);
    expect(groups.map((g) => g.map((x) => x.dataset.number))).toEqual([['3'], ['2', '4'], ['1']]);
  });
});
