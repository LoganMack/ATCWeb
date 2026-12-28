/** The Race Results table's rows: one per race, its winner columns, and the rounds "All" lists. */
import { describe, expect, it } from 'vitest';
import { buildResultRows, championshipRounds, winnerColumns } from '../../src/lib/results/resultsList';
import type { RaceWinners } from '../../src/lib/results/raceWinners';
import type { RoundSummary } from '../../src/lib/results/rows';

const round = (subsession_id: number, season_id: string, day: number, season_label = 'ATC1') =>
  ({
    subsession_id,
    season_id,
    season_label,
    start_time: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z`,
    track_name: 'Track',
  }) as RoundSummary;
const alpha = (name: string) => ({
  slot: 'alpha' as const,
  kind: 'driver' as const,
  driverId: name,
  name,
  hidden: false,
});
const team = (name: string) => ({
  slot: 'delta_team' as const,
  kind: 'team' as const,
  teamId: name,
  name,
  logoUrl: null,
});

describe('buildResultRows', () => {
  const winners = new Map<number, RaceWinners[]>([
    [
      2,
      [
        { raceNumber: 1, winners: [alpha('Al')] },
        { raceNumber: 2, winners: [alpha('Bo'), team('Red')] },
      ],
    ],
    [1, [{ raceNumber: 1, winners: [alpha('Cy')] }]],
  ]);
  const overall = new Map([[2, [{ raceNumber: 2, driverId: 'Bo', name: 'Bo', hidden: false }]]]);
  const rows = buildResultRows([round(3, 's', 3), round(2, 's', 2), round(1, 's', 1)], winners, overall);

  it('gives every race its own row in list order, and a round without winners one row', () => {
    expect(rows.map((r) => [r.round.subsession_id, r.raceNumber, r.severalRaces])).toEqual([
      [3, null, false],
      [2, 1, true],
      [2, 2, true],
      [1, 1, false],
    ]);
  });

  it('puts each winner under its own column, from its own race', () => {
    expect(rows[2].winners).toMatchObject({ alpha: { name: 'Bo' }, delta_team: { name: 'Red' } });
    expect(rows[1].winners.delta_team).toBeUndefined();
    expect(rows.map((r) => r.overall?.name ?? null)).toEqual([null, null, 'Bo', null]);
  });

  it('shows only columns some race has a winner for, in the fixed order', () => {
    expect(winnerColumns(rows)).toEqual(['alpha', 'delta_team']);
    expect(winnerColumns([])).toEqual([]);
  });
});

describe('championshipRounds', () => {
  it('numbers rounds in their own season and leaves out exhibitions, tests and other series', () => {
    const list = [
      round(24, 'b', 24, 'ATC2'),
      round(23, 'b', 23, 'ATC2'),
      round(22, 'b', 22, 'ATC2'),
      round(12, 'x', 12, 'LCC1'),
      round(2, 'a', 2),
      round(1, 'a', 1),
    ];
    const seasons = [
      { id: 'b', name: 'ATC2' },
      { id: 'a', name: 'ATC1' },
      { id: 'x', name: 'LCC1' },
    ];
    const { rounds, numbers } = championshipRounds(seasons, list, new Set([23]), new Set([1]));
    expect(rounds.map((r) => [r.subsession_id, numbers.get(r.subsession_id)])).toEqual([
      [24, 2],
      [22, 1],
      [2, 1],
    ]);
  });
});
