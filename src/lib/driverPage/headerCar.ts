/**
 * The car in the driver profile's header: the livery drawn for the driver this season, else the plain picture
 * of the car they last raced, else none (docs/driver-profile.md).
 */
import { restGet, type SupabaseEnv } from '../db/client';
import { isDriverHidden, type DriverPrivacyFlags } from '../privacy';
import { spotterPicture, type SpotterRender } from '../spotterGuide';

/**
 * The picture's address, or null. Decoration, so a failed read is logged and shows no car. A hidden driver's
 * livery would name them, so nothing is read for one.
 */
export async function loadHeaderCar(
  env: SupabaseEnv,
  driver: { id: string } & DriverPrivacyFlags,
  seasonId: string,
): Promise<string | null> {
  if (isDriverHidden(driver)) return null;
  const driverFilter = `driver_id=eq.${encodeURIComponent(driver.id)}`;
  try {
    const [renders, lastCars] = await Promise.all([
      restGet<Pick<SpotterRender, 'image_path'>[]>(
        env,
        `spotter_renders_shown?select=image_path&season_id=eq.${encodeURIComponent(seasonId)}&${driverFilter}`,
      ),
      restGet<{ car_name: string | null }[]>(env, `driver_last_cars?select=car_name&${driverFilter}`),
    ]);
    return spotterPicture(env.url ?? '', renders[0], lastCars[0]?.car_name ?? null);
  } catch (err) {
    console.error('Failed to load the profile header car:', err);
    return null;
  }
}
