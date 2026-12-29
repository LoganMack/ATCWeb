/**
 * Roster > Spotter Guide: every numbered driver's car this season, wearing their active livery when iRacing has
 * drawn it (docs/spotter-guide.md), else a plain picture of the series car they last raced.
 */
import { normaliseLogoColour } from './circuitCategory';
import { getDrivers, restGet, type Driver, type SupabaseEnv } from './db/client';
import { getSeasons } from './db/seasons';
import { getTeamRosterWithTeamsForSeason } from './db/teams';
import { driverHref, isDriverHidden } from './privacy';
import { loadSeasonNumberBook, shownCarNumber, type SeasonNumberBook } from './seasonCarNumbers';
import { SPOTTER_BUCKET } from './spotterRenders';

/** Plain pictures in public/images/spotter/, by exact car name. */
const PLAIN_PICTURES: Record<string, string> = {
  'Hyundai Veloster N TCR': '/images/spotter/hyundaivelostern.webp',
  'Hyundai Elantra N TCR': '/images/spotter/hyundaielantracn7.webp',
  'Honda Civic Type R TCR': '/images/spotter/hondacivictyper.webp',
  'Audi RS3 LMS Gen2 TCR': '/images/spotter/audirs3lmsgen2.webp',
};

export interface SpotterRender {
  driver_id: string;
  car_name: string;
  car_number: number;
  image_path: string;
}

export interface SpotterCar {
  driverId: string;
  number: number;
  name: string;
  /** Null for a hidden driver. */
  profileHref: string | null;
  className: string;
  team: { id: string; name: string; colour: string | null } | null;
  nationality1: string | null;
  nationality2: string | null;
  carName: string | null;
  /** Null when the driver has never raced a series car. */
  imageUrl: string | null;
  /** Shown in place of a livery; empty when there is one, or when the driver hides their name. */
  note: string;
}

export interface SpotterGuide {
  seasonLabel: string;
  cars: SpotterCar[];
}

/** The cars in number order: active drivers with a number (AI entrants are not in `drivers`). */
export function buildSpotterCars(input: {
  storageUrl: string;
  seasonId: string;
  drivers: Driver[];
  numbers: SeasonNumberBook;
  renders: SpotterRender[];
  lastCars: { driver_id: string; car_name: string }[];
  teams: {
    driver_id: string;
    teams: { id: string; name: string; primary_color_hex: string | null } | null;
  }[];
}): SpotterCar[] {
  const renderOf = new Map(input.renders.map((r) => [r.driver_id, r]));
  const lastCarOf = new Map(input.lastCars.map((r) => [r.driver_id, r.car_name]));
  const teamOf = new Map(input.teams.map((r) => [r.driver_id, r.teams]));
  return input.drivers
    .flatMap((driver): SpotterCar[] => {
      const number = shownCarNumber(driver, input.seasonId, input.numbers, true);
      if (number === null || driver.driver_statuses?.name === 'Inactive') return [];
      const render = renderOf.get(driver.id);
      const team = teamOf.get(driver.id);
      const carName = render?.car_name ?? lastCarOf.get(driver.id) ?? null;
      return [
        {
          driverId: driver.id,
          number,
          name: driver.name,
          profileHref: driverHref(driver),
          className: driver.driver_classes?.name ?? '',
          team: team
            ? { id: team.id, name: team.name, colour: normaliseLogoColour(team.primary_color_hex) }
            : null,
          nationality1: driver.nationality_1,
          nationality2: driver.nationality_2,
          carName,
          imageUrl: render
            ? `${input.storageUrl}/storage/v1/object/public/${SPOTTER_BUCKET}/${render.image_path}`
            : ((carName && PLAIN_PICTURES[carName]) ?? null),
          note: render || isDriverHidden(driver) ? '' : 'No livery picture yet',
        },
      ];
    })
    .sort((a, b) => a.number - b.number);
}

/** Null when there is no season. A failed read throws, so a page never claims that liveries are missing. */
export async function loadSpotterGuide(env: SupabaseEnv): Promise<SpotterGuide | null> {
  const seasons = await getSeasons(env);
  const season = seasons.find((s) => s.is_current) ?? seasons[0];
  if (!season) return null;
  const [drivers, numbers, renders, lastCars, teams] = await Promise.all([
    getDrivers(env),
    loadSeasonNumberBook(env),
    restGet<SpotterRender[]>(
      env,
      `spotter_renders_shown?select=driver_id,car_name,car_number,image_path&season_id=eq.${encodeURIComponent(season.id)}`,
    ),
    restGet<{ driver_id: string; car_name: string }[]>(env, 'driver_last_cars?select=driver_id,car_name'),
    getTeamRosterWithTeamsForSeason(env, season.id),
  ]);
  return {
    seasonLabel: season.name,
    cars: buildSpotterCars({
      storageUrl: env.url ?? '',
      seasonId: season.id,
      drivers,
      numbers,
      renders,
      lastCars,
      teams,
    }),
  };
}
