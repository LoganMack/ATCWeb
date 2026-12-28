/**
 * Which seasons a visitor's season filter offers: those with a round on file, and the current one even before its
 * first round. A season planned for later stays out until then. Admin forms and the Calendar keep every season.
 */
import type { SupabaseEnv } from './db/client';
import { getSeasons, type Season } from './db/seasons';
import { getAllRounds } from './results/rounds';

export function seasonsForFilter<T extends { id: string; is_current: boolean }>(
  seasons: readonly T[],
  rounds: readonly { season_id: string | null }[],
): T[] {
  const withRounds = new Set(rounds.map((r) => r.season_id));
  return seasons.filter((s) => s.is_current || withRounds.has(s.id));
}

/** The seasons to offer, newest first. Every season when the rounds can't be read, rather than none. */
export async function getFilterSeasons(env: SupabaseEnv): Promise<Season[]> {
  const [seasons, rounds] = await Promise.all([
    getSeasons(env),
    getAllRounds(env).catch((err: unknown) => {
      console.error('Failed to load rounds for a season filter:', err);
      return null;
    }),
  ]);
  return rounds ? seasonsForFilter(seasons, rounds) : seasons;
}
