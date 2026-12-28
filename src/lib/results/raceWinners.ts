/**
 * Per-race winners for the Race Results list (FR4.2; BR4.1-BR4.6): the Alpha, Gamma and Delta class winners and
 * the Alpha Team and Delta Team winners of every race of the listed rounds, from the database function
 * race_winners_for_rounds, which applies the raw/final rule, the team top-two rule and name masking. Phones show
 * the overall winner instead, read from the same masked views.
 */
import { restGet, restGetAll, restRpc, type SupabaseEnv } from '../db/client';

export type WinnerSlot = 'alpha' | 'gamma' | 'delta' | 'alpha_team' | 'delta_team';

export const WINNER_SLOTS: readonly WinnerSlot[] = ['alpha', 'gamma', 'delta', 'alpha_team', 'delta_team'];

/** The class name each slot is shown with (its class image for drivers). */
export const SLOT_CLASS_NAME: Record<WinnerSlot, string> = {
  alpha: 'Alpha',
  gamma: 'Gamma',
  delta: 'Delta',
  alpha_team: 'Alpha',
  delta_team: 'Delta',
};

/**
 * Rounds per race_winners_for_rounds call. One answer holds at most 1000 rows and is cut off silently past that:
 * at five winners a race and five races a round (the most so far), 30 rounds stay under it.
 */
export const RACE_WINNERS_BATCH = 30;
/** Ids per table read. These are paged, so only the address length limits them. */
const ID_BATCH = 100;

/** One row as race_winners_for_rounds returns it. */
export interface RaceWinnerRow {
  subsession_id: number;
  race_number: number;
  slot: WinnerSlot;
  driver_id: string | null;
  driver_name: string | null;
  driver_hidden: boolean | null;
  team_id: string | null;
  team_name: string | null;
  team_logo_url: string | null;
}

export type RaceWinner =
  | { slot: 'alpha' | 'gamma' | 'delta'; kind: 'driver'; driverId: string; name: string; hidden: boolean }
  | { slot: 'alpha_team' | 'delta_team'; kind: 'team'; teamId: string; name: string; logoUrl: string | null };

export interface RaceWinners {
  raceNumber: number;
  winners: RaceWinner[];
}

function toWinner(row: RaceWinnerRow): RaceWinner | null {
  if (row.slot === 'alpha_team' || row.slot === 'delta_team') {
    if (!row.team_id) return null;
    return {
      slot: row.slot,
      kind: 'team',
      teamId: row.team_id,
      name: row.team_name ?? 'Unknown team',
      logoUrl: row.team_logo_url,
    };
  }
  if (!WINNER_SLOTS.includes(row.slot) || !row.driver_id) return null;
  return {
    slot: row.slot,
    kind: 'driver',
    driverId: row.driver_id,
    name: row.driver_name ?? 'Unknown driver',
    hidden: row.driver_hidden === true,
  };
}

/** Groups rows by round, then race (ascending), each race's winners in slot order. */
export function groupRaceWinners(rows: RaceWinnerRow[]): Map<number, RaceWinners[]> {
  const byRound = new Map<number, Map<number, RaceWinner[]>>();
  for (const row of rows) {
    const winner = toWinner(row);
    if (!winner) continue;
    const roundId = Number(row.subsession_id);
    if (!byRound.has(roundId)) byRound.set(roundId, new Map());
    const races = byRound.get(roundId)!;
    if (!races.has(row.race_number)) races.set(row.race_number, []);
    races.get(row.race_number)!.push(winner);
  }
  const out = new Map<number, RaceWinners[]>();
  for (const [roundId, races] of byRound) {
    out.set(
      roundId,
      [...races.entries()]
        .sort(([a], [b]) => a - b)
        .map(([raceNumber, winners]) => ({
          raceNumber,
          winners: winners.sort((a, b) => WINNER_SLOTS.indexOf(a.slot) - WINNER_SLOTS.indexOf(b.slot)),
        })),
    );
  }
  return out;
}

export interface OverallWinner {
  raceNumber: number;
  driverId: string;
  name: string;
  hidden: boolean;
}

/** What was read, keyed by subsession id. `failed` tells a missing winner from one that couldn't be loaded. */
export interface WinnersResult<T> {
  byRound: Map<number, T[]>;
  failed: boolean;
}

function batches<T>(ids: readonly T[], size: number): T[][] {
  const unique = [...new Set(ids)];
  const out: T[][] = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

/** Class and team winners of every race of these rounds. Never throws, so the list still renders without them. */
export async function getRaceWinnersForRounds(
  env: SupabaseEnv,
  subsessionIds: number[],
): Promise<WinnersResult<RaceWinners>> {
  try {
    const rows = await Promise.all(
      batches(subsessionIds.filter(Number.isSafeInteger), RACE_WINNERS_BATCH).map((ids) =>
        restRpc<RaceWinnerRow[]>(env, 'race_winners_for_rounds', { p_subsession_ids: ids }),
      ),
    );
    return { byRound: groupRaceWinners(rows.flatMap((r) => r ?? [])), failed: false };
  } catch (err) {
    console.error('Failed to load race winners:', err);
    return { byRound: new Map(), failed: true };
  }
}

/**
 * The best placed driver in every race of these rounds, penalties included, with masked names. Never throws.
 * Position 1 can be empty (a disqualified or unrostered driver keeps it), so class winners are read as well.
 */
export async function getOverallWinnersForRounds(
  env: SupabaseEnv,
  subsessionIds: number[],
): Promise<WinnersResult<OverallWinner>> {
  try {
    const placed = (
      await Promise.all(
        batches(subsessionIds.filter(Number.isSafeInteger), ID_BATCH).map((ids) =>
          restGetAll<{ subsession_id: number; race_number: number; driver_id: string }>(
            env,
            `race_score_results_public?select=subsession_id,race_number,driver_id,shown_position&subsession_id=in.(${ids.join(',')})&or=(shown_position.eq.1,shown_class_position.eq.1)&dsq=is.false&order=subsession_id.asc,race_number.asc,shown_position.asc.nullslast,driver_id.asc`,
          ),
        ),
      )
    ).flat();
    // The first row of each race is its best placed driver.
    const races = new Map<string, (typeof placed)[number]>();
    for (const row of placed) {
      const key = `${row.subsession_id}:${row.race_number}`;
      if (!races.has(key)) races.set(key, row);
    }
    const winners = [...races.values()];
    const drivers = (
      await Promise.all(
        batches(
          winners.map((f) => f.driver_id),
          ID_BATCH,
        ).map((ids) =>
          restGet<{ id: string; name: string; is_hidden: boolean | null }[]>(
            env,
            `drivers_shown?select=id,name,is_hidden&id=in.(${ids.map(encodeURIComponent).join(',')})`,
          ),
        ),
      )
    ).flat();
    const driverById = new Map(drivers.map((d) => [d.id, d]));
    const byRound = new Map<number, OverallWinner[]>();
    for (const { subsession_id, race_number, driver_id } of winners) {
      const roundId = Number(subsession_id);
      const listed = byRound.get(roundId) ?? [];
      const driver = driverById.get(driver_id);
      listed.push({
        raceNumber: race_number,
        driverId: driver_id,
        name: driver?.name ?? 'Unknown driver',
        hidden: driver?.is_hidden === true,
      });
      byRound.set(roundId, listed);
    }
    return { byRound, failed: false };
  } catch (err) {
    console.error('Failed to load overall race winners:', err);
    return { byRound: new Map(), failed: true };
  }
}
