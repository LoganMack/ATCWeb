/**
 * The Race Results table's rows: one per race, rounds newest first and a round's races in order, with each
 * race's winners by column.
 */
import type { Season } from '../db/seasons';
import {
  WINNER_SLOTS,
  type OverallWinner,
  type RaceWinner,
  type RaceWinners,
  type WinnerSlot,
} from './raceWinners';
import { computeDisplayRoundNumbers } from './rounds';
import type { RoundSummary } from './rows';
import { isChampionshipSeason } from './shared';

export interface ResultRow {
  round: RoundSummary;
  /** Null when no race of the round has a winner on file. */
  raceNumber: number | null;
  /** True when the round ran more than one race, so the row has to say which. */
  severalRaces: boolean;
  winners: Partial<Record<WinnerSlot, RaceWinner>>;
  /** First overall, whatever the class: the one winner a phone shows. */
  overall: OverallWinner | null;
}

export function buildResultRows(
  rounds: readonly RoundSummary[],
  winners: ReadonlyMap<number, RaceWinners[]>,
  overall: ReadonlyMap<number, OverallWinner[]>,
): ResultRow[] {
  return rounds.flatMap((round) => {
    const byRace = new Map((winners.get(round.subsession_id) ?? []).map((r) => [r.raceNumber, r.winners]));
    const firsts = new Map((overall.get(round.subsession_id) ?? []).map((w) => [w.raceNumber, w]));
    const races: (number | null)[] = [...new Set([...byRace.keys(), ...firsts.keys()])].sort((a, b) => a - b);
    if (races.length === 0) races.push(null);
    return races.map((raceNumber) => ({
      round,
      raceNumber,
      severalRaces: races.length > 1,
      winners: Object.fromEntries((byRace.get(raceNumber ?? 0) ?? []).map((w) => [w.slot, w])),
      overall: firsts.get(raceNumber ?? 0) ?? null,
    }));
  });
}

/** The winner columns to show: those at least one listed race has a winner for. */
export function winnerColumns(rows: readonly ResultRow[]): WinnerSlot[] {
  return WINNER_SLOTS.filter((slot) => rows.some((row) => row.winners[slot]));
}

/**
 * Every championship race weekend of every ATC season, newest first, with its round number in its own season.
 * Exhibition seasons, exhibition rounds and test sessions keep their own filter entries.
 */
export function championshipRounds(
  seasons: readonly Pick<Season, 'id' | 'name'>[],
  rounds: readonly RoundSummary[],
  exhibitionIds: Set<number>,
  testIds: Set<number>,
): { rounds: RoundSummary[]; numbers: Map<number, number | null> } {
  const bySeason = new Map<string, RoundSummary[]>(
    seasons.filter((s) => isChampionshipSeason(s.name)).map((s) => [s.id, []]),
  );
  for (const round of rounds) if (round.season_id) bySeason.get(round.season_id)?.push(round);
  const numbers = new Map<number, number | null>();
  for (const list of bySeason.values())
    for (const [id, n] of computeDisplayRoundNumbers(list, exhibitionIds, testIds)) numbers.set(id, n);
  return { rounds: rounds.filter((r) => numbers.get(r.subsession_id) != null), numbers };
}
