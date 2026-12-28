import { restGet, restGetAll, type SupabaseEnv } from '../db/client';
import type { EventRecord } from '../db/events';
import { memoized } from '../requestMemo';
import { isChampionshipSeason } from './shared';
import type { RoundSummary } from './rows';

// ---------------------------------------------------------------------------
// Race results — browsing rounds and their race-by-race results
// ---------------------------------------------------------------------------

const ROUND_SUMMARY_SELECT =
  'subsession_id,season_id,start_time,track_name,season_label,round_number,format,strength_of_field,num_drivers';

/** Every round for a season, most recent first. */
export function getRoundsForSeason(env: SupabaseEnv, seasonId: string) {
  return restGet<RoundSummary[]>(
    env,
    `curated_rounds?select=${ROUND_SUMMARY_SELECT}&season_id=eq.${encodeURIComponent(seasonId)}&order=start_time.desc`,
  );
}

/** Every round across every season, most recent first — powers the "link to a round" picker on the news post editor (src/pages/admin/news/*), which needs to search/pick across all of history rather than one season at a time. One query rather than N getRoundsForSeason() calls, since a per-season loop would be exactly the kind of N+1 this file's header already warns against on pages that list many seasons at once. */
export function getAllRounds(env: SupabaseEnv) {
  // restGetAll: there are enough rounds that a plain restGet could silently stop at Supabase's 1000-row cap.
  return memoized(env, 'getAllRounds', [], () =>
    restGetAll<RoundSummary>(env, `curated_rounds?select=${ROUND_SUMMARY_SELECT}&order=start_time.desc`),
  );
}

/** A round with its admin-set layout name, for the km and corners stats (resolveLayout). */
export interface RoundWithLayout extends RoundSummary {
  layout: string | null;
}

/**
 * Every round of these seasons with its layout, newest first: one read where the live path needs the
 * season's rounds and getRoundLayoutsForSubsessions. Memoized, so the homepage's standings and Season
 * Leaders cards share one read of the current season.
 */
export function getRoundsWithLayoutsForSeasons(env: SupabaseEnv, seasonIds: string[]) {
  if (seasonIds.length === 0) return Promise.resolve([] as RoundWithLayout[]);
  const ids = seasonIds.map((id) => encodeURIComponent(id)).join(',');
  return memoized(env, 'getRoundsWithLayoutsForSeasons', [ids], () =>
    restGetAll<RoundWithLayout>(
      env,
      `curated_rounds?select=${ROUND_SUMMARY_SELECT},layout&season_id=in.(${ids})&order=start_time.desc,subsession_id.asc`,
    ),
  );
}

/** One round as the results page's round picker lists it: only the columns the picker reads (FR3.7). */
export interface PickerRound {
  subsession_id: number;
  season_id: string;
  season_label: string | null;
  round_number: number | null;
  start_time: string;
  track_name: string;
}

export const PICKER_ROUND_SELECT = 'subsession_id,season_id,season_label,round_number,start_time,track_name';

/**
 * Every round for the results page's picker, newest first, with only the picker's columns; the exhibition and
 * test flags come from the round_overrides sets the page already reads.
 */
export function getRoundPickerRounds(env: SupabaseEnv) {
  return restGetAll<PickerRound>(env, `curated_rounds?select=${PICKER_ROUND_SELECT}&order=start_time.desc`);
}

/**
 * Start times of officially scored rounds, for the "X/12 rounds absent" inactivity tooltip, counted the way
 * sync_driver_statuses() does (0063). Probation (isOnProbationNow in src/lib/penalties/penaltyPoints.ts)
 * counts calendar events instead; inactivity must match the database rule or the tooltip runs ahead of it.
 */
export function getOfficialRoundStartTimes(env: SupabaseEnv) {
  return restGetAll<{ start_time: string }>(
    env,
    `curated_rounds?select=start_time&status=eq.official&order=start_time.asc`,
  );
}

export async function getRoundBySubsessionId(
  env: SupabaseEnv,
  subsessionId: number,
): Promise<(RoundSummary & { event_id: string | null }) | null> {
  // event_id lets the results page read its event's wet flags in one request.
  const rounds = await restGet<(RoundSummary & { event_id: string | null })[]>(
    env,
    `curated_rounds?select=${ROUND_SUMMARY_SELECT},event_id&subsession_id=eq.${subsessionId}`,
  );
  return rounds[0] ?? null;
}

/** Just the newest round on file (by start_time) — powers the homepage's "Previous Result" card. A dedicated `limit=1` query rather than getAllRounds()[0]; no reason to pull the whole table's history down to the edge function just to look at the first row. */
export async function getMostRecentRound(env: SupabaseEnv): Promise<RoundSummary | null> {
  const rounds = await restGet<RoundSummary[]>(
    env,
    `curated_rounds?select=${ROUND_SUMMARY_SELECT}&order=start_time.desc&limit=1`,
  );
  return rounds[0] ?? null;
}

/**
 * Resolves an admin-scheduled event to its curated_rounds row, live (0035_events_rounds_categories.sql).
 * First by season_id + the pipeline's own round_number (not the display "Round N"; manual imports leave it
 * null), then by the admin-pinned subsession_id.
 */
export async function getEventRound(env: SupabaseEnv, event: EventRecord): Promise<RoundSummary | null> {
  if (event.season_id && event.round_number != null) {
    const rounds = await getRoundsForSeason(env, event.season_id);
    const match = rounds.find((r) => r.round_number === event.round_number);
    if (match) return match;
  }
  if (event.subsession_id != null) {
    return getRoundBySubsessionId(env, event.subsession_id);
  }
  return null;
}

/**
 * Each round's displayed "Round N", chronological within the season, skipping exhibition and test rounds
 * (flagged per round, or a non-championship season) so no gap is left (Logan). Null for an excluded round,
 * which the UI labels "Exhibition" or "Test".
 */
export function computeDisplayRoundNumbers(
  rounds: RoundSummary[],
  exhibitionRoundIds: Set<number>,
  testRoundIds: Set<number>,
): Map<number, number | null> {
  const chronological = [...rounds].sort(
    (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime(),
  );
  const out = new Map<number, number | null>();
  let counter = 0;
  for (const r of chronological) {
    const excluded =
      exhibitionRoundIds.has(r.subsession_id) ||
      testRoundIds.has(r.subsession_id) ||
      (r.season_label ? !isChampionshipSeason(r.season_label) : false);
    out.set(r.subsession_id, excluded ? null : ++counter);
  }
  return out;
}
