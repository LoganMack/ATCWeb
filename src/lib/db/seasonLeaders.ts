/**
 * Reads only Season Leaders needs beyond the Standings card's (BR9.3). The rookie rule needs each driver's
 * earlier championship seasons, which would otherwise be a whole-history read; the database answers it with
 * ids only (BR7.3, BR9.5).
 */
import { restRpc, type SupabaseEnv } from './client';

/**
 * Drivers who had 3 or more appearances in a championship season before this one, so are not rookies in it
 * (prior_veteran_driver_ids, migration 20261209120000). An unknown season gives an empty set.
 */
export async function getPriorVeteranDriverIds(env: SupabaseEnv, seasonId: string): Promise<Set<string>> {
  const rows = await restRpc<unknown>(env, 'prior_veteran_driver_ids', { p_season_id: seasonId });
  if (!Array.isArray(rows)) throw new Error('prior_veteran_driver_ids returned an unexpected shape');
  // A setof function comes back as bare values; tolerate the object form too.
  return new Set(
    rows
      .map((r) =>
        typeof r === 'string' ? r : (r as Record<string, unknown> | null)?.prior_veteran_driver_ids,
      )
      .filter((id): id is string => typeof id === 'string'),
  );
}
