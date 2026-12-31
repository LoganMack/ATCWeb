/**
 * The cars in the driver profile's header: every livery of the driver's that iRacing has drawn, to take turns, else
 * the plain picture of the car they last raced, else none (docs/driver-profile.md).
 */
import { restGet, type SupabaseEnv } from '../db/client';
import type { Season } from '../db/seasons';
import { isDriverHidden, type DriverPrivacyFlags } from '../privacy';
import { spotterPicture, type ShownLivery } from '../spotterGuide';

export interface HeaderCar {
  url: string;
  /** Season, livery and car, for a visitor who picks it and can't see it. */
  title: string;
}

/**
 * Newest season first; in a season the active livery first, then the newest. Decoration, so a failed read is logged
 * and shows no car. A hidden driver's livery would name them, so nothing is read for one.
 */
export async function loadHeaderCars(
  env: SupabaseEnv,
  driver: { id: string } & DriverPrivacyFlags,
  seasons: readonly Pick<Season, 'id' | 'name' | 'number'>[],
): Promise<HeaderCar[]> {
  if (isDriverHidden(driver)) return [];
  const driverFilter = `driver_id=eq.${encodeURIComponent(driver.id)}`;
  try {
    const [liveries, lastCars] = await Promise.all([
      restGet<(ShownLivery & { season_id: string })[]>(
        env,
        `spotter_liveries_shown?select=season_id,position,name,car_name,image_path&image_path=not.is.null&${driverFilter}`,
      ),
      restGet<{ car_name: string | null }[]>(env, `driver_last_cars?select=car_name&${driverFilter}`),
    ]);
    const seasonOf = new Map(seasons.map((s) => [s.id, s]));
    const cars = liveries
      .map((livery) => ({ livery, season: seasonOf.get(livery.season_id) }))
      .sort(
        (a, b) => (b.season?.number ?? 0) - (a.season?.number ?? 0) || a.livery.position - b.livery.position,
      )
      .flatMap(({ livery, season }) => {
        const url = spotterPicture(env.url ?? '', livery, null);
        const title = [season?.name, livery.name, livery.car_name].filter(Boolean).join(', ');
        return url ? [{ url, title }] : [];
      });
    if (cars.length > 0) return cars;
    const lastCar = lastCars[0]?.car_name ?? null;
    const url = spotterPicture(env.url ?? '', undefined, lastCar);
    return url ? [{ url, title: lastCar ?? '' }] : [];
  } catch (err) {
    console.error('Failed to load the profile header cars:', err);
    return [];
  }
}
