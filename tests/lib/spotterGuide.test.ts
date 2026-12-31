/** Roster > Spotter Guide: who is listed, in which car and picture, and how search, filters and teams behave. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import type { Driver } from '../../src/lib/db/client';
import { participationKey } from '../../src/lib/admin/driverSeasonEdit';
import { LIVERY_CARS } from '../../src/lib/carSpecs';
import { buildSpotterCars, loadSpotterGuide, type ShownLivery } from '../../src/lib/spotterGuide';
import type { SeasonNumber } from '../../src/lib/seasonCarNumbers';
import { splitDriverName } from '../../src/lib/db/circuits';
import { groupByTeam, spotterView, tileMatches, withParam } from '../../src/scripts/spotterGuide';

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
const livery = (driver_id: string, extra: Partial<ShownLivery> = {}): ShownLivery => ({
  driver_id,
  position: 1,
  name: null,
  car_name: AUDI,
  image_path: 'l/f.webp',
  ...extra,
});
const base = {
  storageUrl: 'https://db.test',
  seasonId: 's19',
  numbers: new Map<string, SeasonNumber>(),
  liveries: [] as ShownLivery[],
  lastCars: [],
  seasonDrivers: null,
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
      numbers: new Map([[participationKey('a', 's19'), { car_number: 2 }]]),
    });
    expect(cars.map((c) => [c.driverId, c.number])).toEqual([
      ['a', 2],
      ['b', 7],
    ]);
  });

  it('shows numbers as typed and sorts them as numbers (driver-profile-redesign BR3.1)', () => {
    const cars = buildSpotterCars({
      ...base,
      drivers: [
        driver('a', 10),
        driver('b', 4, { car_number_text: '04' }),
        driver('c', 0, { car_number_text: '00' }),
      ],
      numbers: new Map([[participationKey('a', 's19'), { car_number: 2, car_number_text: '002' }]]),
    });
    expect(cars.map((c) => c.numberText)).toEqual(['00', '002', '04']);
  });

  it('shows the livery picture over the last car, else a plain picture', () => {
    const [a, b, c] = buildSpotterCars({
      ...base,
      drivers: [driver('a', 1), driver('b', 2), driver('c', 3)],
      liveries: [livery('a')],
      lastCars: [
        { driver_id: 'a', car_name: 'Honda Civic Type R TCR' },
        { driver_id: 'b', car_name: 'Honda Civic Type R TCR' },
      ],
    });
    expect(a.liveries).toEqual([
      {
        name: null,
        carName: AUDI,
        imageUrl: 'https://db.test/storage/v1/object/public/spotter-cars/l/f.webp',
      },
    ]);
    expect(b.liveries).toMatchObject([{ imageUrl: '/images/spotter/hondacivictyper.webp' }]);
    expect(c.liveries).toEqual([{ name: null, carName: null, imageUrl: null }]);
  });

  it('carries every livery in order, the active one in a plain car until it is drawn (BR5.3)', () => {
    const [car] = buildSpotterCars({
      ...base,
      drivers: [driver('a', 1)],
      liveries: [
        livery('a', { name: 'Night Shift', image_path: null }),
        livery('a', { position: 3, car_name: 'Honda Civic Type R TCR' }),
      ],
      lastCars: [{ driver_id: 'a', car_name: 'Honda Civic Type R TCR' }],
    });
    expect(car.liveries).toEqual([
      { name: 'Night Shift', carName: AUDI, imageUrl: '/images/spotter/audirs3lmsgen2.webp' },
      {
        name: null,
        carName: 'Honda Civic Type R TCR',
        imageUrl: 'https://db.test/storage/v1/object/public/spotter-cars/l/f.webp',
      },
    ]);
  });

  it('has a plain picture for every car a livery can be for', () => {
    for (const { carName } of LIVERY_CARS) {
      const [car] = buildSpotterCars({
        ...base,
        drivers: [driver('a', 1)],
        lastCars: [{ driver_id: 'a', car_name: carName }],
      });
      expect(existsSync(`public${car.liveries[0].imageUrl}`), carName).toBe(true);
    }
  });

  it('lists who raced or has a drawn livery in a past season, Inactive or not, in that season’s class', () => {
    const inactive = { driver_statuses: { name: 'Inactive' } };
    const cars = buildSpotterCars({
      ...base,
      drivers: [driver('a', 1, inactive), driver('b', 2, inactive), driver('c', 3)],
      liveries: [livery('b'), livery('c', { image_path: null })],
      lastCars: [{ driver_id: 'a', car_name: '[Legacy] Audi RS3 LMS TCR' }],
      seasonDrivers: [{ driver_id: 'a', car_name: '[Legacy] Audi RS3 LMS TCR', class_name: 'Delta' }],
    });
    expect(cars.map((c) => [c.driverId, c.className, c.liveries[0].imageUrl])).toEqual([
      ['a', 'Delta', '/images/spotter/audirs3lms.webp'],
      ['b', 'Alpha', 'https://db.test/storage/v1/object/public/spotter-cars/l/f.webp'],
    ]);
  });

  it('gives a hidden driver no profile link', () => {
    const [car] = buildSpotterCars({
      ...base,
      drivers: [driver('a', 1, { name: 'Hidden Driver', is_hidden: true })],
    });
    expect(car).toMatchObject({ name: 'Hidden Driver', profileHref: null });
  });

  it('drops the number iRacing adds to a duplicate name', () => {
    const [car] = buildSpotterCars({ ...base, drivers: [driver('a', 1, { name: 'Chris Macdonald5' })] });
    expect(car.name).toBe('Chris Macdonald');
  });

  it('splits a name over two lines, keeping surname words together', () => {
    const split = (name: string) => Object.values(splitDriverName(name));
    expect(split('Chris Macdonald5')).toEqual(['Chris', 'Macdonald']);
    expect(split('Ian N Fisher')).toEqual(['Ian N', 'Fisher']);
    expect(split('Mike de Almeida')).toEqual(['Mike', 'de Almeida']);
    expect(split('Van Morrison')).toEqual(['Van', 'Morrison']);
    expect(split('Cher')).toEqual(['Cher', '']);
  });

  it('keeps only a real team colour', () => {
    const team = (hex: string) => ({
      driver_id: 'a',
      teams: { id: 't', name: 'Team', primary_color_hex: hex, logo_url: null },
    });
    const colour = (hex: string) =>
      buildSpotterCars({ ...base, drivers: [driver('a', 1)], teams: [team(hex)] })[0].team?.colour;
    expect(colour('#ABCDEF')).toBe('#abcdef');
    expect(colour('red;background:url(x)')).toBeNull();
  });
});

describe('loadSpotterGuide', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads everything for the picked season, and the current one for none or an unknown one', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL) => {
      urls.push(String(input));
      const seasons = [
        { id: 's19', number: 19, name: 'ATC19', is_current: true },
        { id: 's18', number: 18, name: 'ATC18', is_current: false },
      ];
      const isRounds = String(input).includes('/curated_rounds');
      const rows = isRounds ? [{ season_id: 's18' }] : String(input).includes('/seasons') ? seasons : [];
      return new Response(JSON.stringify(rows));
    });
    const load = async (number: number | null, host: string) =>
      (await loadSpotterGuide({ url: `https://${host}.test`, anonKey: 'k' }, number))?.season.name;
    expect(await load(18, 'past')).toBe('ATC18');
    const past = urls.filter((u) => u.includes('past.test'));
    for (const table of ['spotter_season_drivers', 'spotter_liveries_shown']) {
      expect(past.find((u) => u.includes(table))).toContain('season_id=eq.s18');
    }
    expect(past.find((u) => u.includes('spotter_liveries_shown'))).toContain('order=position');
    expect(await load(null, 'none')).toBe('ATC19');
    expect(await load(99, 'unknown')).toBe('ATC19');
    expect(urls.some((u) => u.includes('none.test') && u.includes('driver_last_cars'))).toBe(true);
  });

  it('fails as a whole when the pictures cannot be read, instead of saying there are none', async () => {
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input);
      if (url.includes('spotter_liveries_shown')) return new Response('{}', { status: 500 });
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

  it('finds 04 by 4, 04 and 004', () => {
    const zeroes = { ...tile, number: '04' };
    for (const search of ['4', '04', '004', '#0']) expect(tileMatches(zeroes, { ...all, search })).toBe(true);
    expect(tileMatches(zeroes, { ...all, search: '40' })).toBe(false);
  });

  it('combines the class and car filters', () => {
    expect(tileMatches(tile, { ...all, class: 'Delta', car: AUDI })).toBe(true);
    expect(tileMatches(tile, { ...all, class: 'Alpha' })).toBe(false);
    expect(tileMatches(tile, { ...all, car: 'Honda Civic Type R TCR' })).toBe(false);
  });

  it('opens on Cards for no view or an unknown one', () => {
    expect([null, 'x', 'teams', 'numbers'].map(spotterView)).toEqual(['cards', 'cards', 'teams', 'numbers']);
  });

  it('keeps only choices off their default in the address', () => {
    const href = 'https://atc.test/spotter-guide?view=teams';
    expect(withParam(href, 'season', '18', '19')).toBe(`${href}&season=18`);
    expect(withParam(`${href}&season=18`, 'season', '19', '19')).toBe(href);
  });

  it('keeps the logo of a team', () => {
    const teams = [
      { driver_id: 'a', teams: { id: 't', name: 'Team', primary_color_hex: null, logo_url: '/t.png' } },
    ];
    expect(buildSpotterCars({ ...base, drivers: [driver('a', 1)], teams })[0].team?.logoUrl).toBe('/t.png');
  });

  it('groups by team in name order, with drivers without a team last', () => {
    const t = (number: string, team: string) => ({ dataset: { number, team, teamId: team && `id-${team}` } });
    const groups = groupByTeam([t('1', ''), t('2', 'Zed'), t('3', 'Apex'), t('4', 'Zed')]);
    expect(groups.map((g) => g.map((x) => x.dataset.number))).toEqual([['3'], ['2', '4'], ['1']]);
  });
});
