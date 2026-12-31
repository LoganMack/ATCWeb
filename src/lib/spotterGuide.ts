/**
 * Roster > Spotter Guide: every numbered driver's car in one season, wearing their active livery when iRacing has
 * drawn it (docs/spotter-guide.md), else a plain picture of its car, or of the car they last raced when they have no
 * livery. A driver's other drawn liveries go along for the details to cycle through. The current season lists the active drivers; a past one lists everyone who raced in it.
 */
import { normaliseLogoColour } from './circuitCategory';
import { displayDriverName } from './db/circuits';
import { getDrivers, restGet, type Driver, type SupabaseEnv } from './db/client';
import type { Season } from './db/seasons';
import { getFilterSeasons } from './seasonFilter';
import { getTeamRosterWithTeamsForSeason } from './db/teams';
import { driverHref } from './privacy';
import { buildSeasonLogoMap, getAllTeamSeasonLogosSafe, resolveTeamLogo } from './results/rows';
import {
  loadSeasonNumberBook,
  shownCarNumber,
  shownCarNumberText,
  type SeasonNumberBook,
} from './seasonCarNumbers';
import { SPOTTER_BUCKET } from './spotterRenders';

/** Plain pictures in public/images/spotter/, by exact car name. */
const PLAIN_PICTURES: Record<string, string> = {
  'Hyundai Veloster N TCR': '/images/spotter/hyundaivelostern.webp',
  'Hyundai Elantra N TCR': '/images/spotter/hyundaielantracn7.webp',
  'Honda Civic Type R TCR': '/images/spotter/hondacivictyper.webp',
  'Audi RS3 LMS Gen2 TCR': '/images/spotter/audirs3lmsgen2.webp',
  '[Legacy] Audi RS3 LMS TCR': '/images/spotter/audirs3lms.webp',
};

/** One row of the spotter_liveries_shown view. Position 1 is the active livery, drawn or not; later ones are drawn. */
export interface ShownLivery {
  driver_id: string;
  position: number;
  name: string | null;
  car_name: string;
  image_path: string | null;
}

/** One picture in a driver's details. */
export interface SpotterLivery {
  name: string | null;
  carName: string | null;
  /** Null for a car with no plain picture, or no car at all. */
  imageUrl: string | null;
}

export interface SpotterCar {
  driverId: string;
  /** For sorting; `numberText` is what shows. */
  number: number;
  numberText: string;
  name: string;
  /** Null for a hidden driver. */
  profileHref: string | null;
  className: string;
  team: { id: string; name: string; colour: string | null; logoUrl: string | null } | null;
  nationality1: string | null;
  nationality2: string | null;
  /** At least one. The first is the car and picture the lists show. */
  liveries: SpotterLivery[];
}

/** One row of the spotter_season_drivers view. */
export interface SeasonDriver {
  driver_id: string;
  car_name: string | null;
  class_name: string | null;
}

export interface SpotterGuide {
  /** The seasons to offer, newest first. */
  seasons: Season[];
  season: Season;
  cars: SpotterCar[];
}

/** A drawn livery's picture when there is one, else the plain picture of the car; null without either. */
export function spotterPicture(
  storageUrl: string,
  drawn: { image_path: string | null } | undefined,
  carName: string | null,
): string | null {
  if (drawn?.image_path)
    return `${storageUrl}/storage/v1/object/public/${SPOTTER_BUCKET}/${drawn.image_path}`;
  return (carName && PLAIN_PICTURES[carName]) || null;
}

/** The cars in number order, drivers with a number only (AI entrants are not in `drivers`). */
export function buildSpotterCars(input: {
  storageUrl: string;
  seasonId: string;
  drivers: Driver[];
  numbers: SeasonNumberBook;
  /** In position order. */
  liveries: ShownLivery[];
  lastCars: { driver_id: string; car_name: string | null }[];
  /** Who raced in a past season; null for the current one. */
  seasonDrivers: SeasonDriver[] | null;
  teams: {
    driver_id: string;
    teams: { id: string; name: string; primary_color_hex: string | null; logo_url: string | null } | null;
  }[];
}): SpotterCar[] {
  const liveriesOf = new Map<string, ShownLivery[]>();
  for (const l of input.liveries) liveriesOf.set(l.driver_id, [...(liveriesOf.get(l.driver_id) ?? []), l]);
  const lastCarOf = new Map(input.lastCars.map((r) => [r.driver_id, r.car_name]));
  const seasonDriverOf = input.seasonDrivers && new Map(input.seasonDrivers.map((r) => [r.driver_id, r]));
  const listed = (driver: Driver) =>
    seasonDriverOf
      ? seasonDriverOf.has(driver.id) || Boolean(liveriesOf.get(driver.id)?.[0].image_path)
      : driver.driver_statuses?.name !== 'Inactive';
  const teamOf = new Map(input.teams.map((r) => [r.driver_id, r.teams]));
  return input.drivers
    .flatMap((driver): SpotterCar[] => {
      const number = shownCarNumber(driver, input.seasonId, input.numbers, true);
      if (number === null || !listed(driver)) return [];
      const team = teamOf.get(driver.id);
      const lastCar = lastCarOf.get(driver.id) ?? null;
      const liveries = liveriesOf.get(driver.id)?.map((l) => ({
        name: l.name,
        carName: l.car_name,
        imageUrl: spotterPicture(input.storageUrl, l, l.car_name),
      }));
      return [
        {
          driverId: driver.id,
          number,
          numberText: shownCarNumberText(driver, input.seasonId, input.numbers, true) ?? String(number),
          name: displayDriverName(driver.name),
          profileHref: driverHref(driver),
          className: seasonDriverOf?.get(driver.id)?.class_name ?? driver.driver_classes?.name ?? '',
          team: team
            ? {
                id: team.id,
                name: team.name,
                colour: normaliseLogoColour(team.primary_color_hex),
                logoUrl: team.logo_url,
              }
            : null,
          nationality1: driver.nationality_1,
          nationality2: driver.nationality_2,
          liveries: liveries ?? [
            { name: null, carName: lastCar, imageUrl: spotterPicture(input.storageUrl, undefined, lastCar) },
          ],
        },
      ];
    })
    .sort((a, b) => a.number - b.number);
}

/**
 * `seasonNumber` picks the season; none, or one that isn't offered, is the current season. Null when there is no
 * season. A failed read throws, so a page never claims that liveries are missing.
 */
export async function loadSpotterGuide(
  env: SupabaseEnv,
  seasonNumber: number | null = null,
): Promise<SpotterGuide | null> {
  const seasons = await getFilterSeasons(env);
  const current = seasons.find((s) => s.is_current) ?? seasons[0];
  const season = seasons.find((s) => s.number === seasonNumber) ?? current;
  if (!season) return null;
  const isPast = season !== current;
  const seasonFilter = `season_id=eq.${encodeURIComponent(season.id)}`;
  const [drivers, numbers, liveries, lastCars, teams, seasonLogos] = await Promise.all([
    getDrivers(env),
    loadSeasonNumberBook(env),
    restGet<ShownLivery[]>(
      env,
      `spotter_liveries_shown?select=driver_id,position,name,car_name,image_path&${seasonFilter}&order=position`,
    ),
    restGet<SeasonDriver[]>(
      env,
      isPast
        ? `spotter_season_drivers?select=driver_id,car_name,class_name&${seasonFilter}`
        : 'driver_last_cars?select=driver_id,car_name',
    ),
    getTeamRosterWithTeamsForSeason(env, season.id),
    getAllTeamSeasonLogosSafe(env),
  ]);
  const logos = buildSeasonLogoMap(seasonLogos);
  return {
    seasons,
    season,
    cars: buildSpotterCars({
      storageUrl: env.url ?? '',
      seasonId: season.id,
      drivers,
      numbers,
      liveries,
      lastCars,
      seasonDrivers: isPast ? lastCars : null,
      teams: teams.map((r) => ({
        ...r,
        teams: r.teams && { ...r.teams, logo_url: resolveTeamLogo(r.teams, season.id, logos) },
      })),
    }),
  };
}
