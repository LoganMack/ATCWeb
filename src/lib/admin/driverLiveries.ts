/**
 * A driver's liveries on their admin page, for full Admins: which season, which car and what name. No paint files or
 * pictures. An Admin can empty a name but never write one; public.admin_clear_livery_name() checks the role
 * (20270101120000_livery_names_and_limit.sql).
 */
import { restGetAuthed, restPost, type SupabaseEnv } from '../db/client';

export interface DriverLivery {
  id: string;
  season_id: string;
  car_name: string | null;
  name: string | null;
  is_active: boolean;
  created_at: string;
}

/** Newest season first; within a season the active livery, then newest. */
export async function getDriverLiveries(
  env: SupabaseEnv,
  accessToken: string,
  driverId: string,
  seasons: { id: string; number: number }[],
): Promise<DriverLivery[]> {
  const rows = await restGetAuthed<DriverLivery[]>(
    env,
    accessToken,
    `liveries?select=id,season_id,car_name,name,is_active,created_at&driver_id=eq.${encodeURIComponent(driverId)}` +
      '&order=is_active.desc,created_at.desc',
  );
  const number = new Map(seasons.map((s) => [s.id, s.number]));
  return rows.sort((a, b) => (number.get(b.season_id) ?? 0) - (number.get(a.season_id) ?? 0));
}

/** Empties a livery's name; returns whose it was and for which season. Throws when refused. */
export async function clearLiveryName(
  env: SupabaseEnv,
  accessToken: string,
  liveryId: string,
): Promise<{ driver_id: string | null; season_id: string }> {
  return restPost(env, accessToken, 'rpc/admin_clear_livery_name', { p_id: liveryId });
}
