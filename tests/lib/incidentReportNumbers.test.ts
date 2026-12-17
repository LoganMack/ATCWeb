/**
 * The pin editor's turn text (src/lib/incidentReportNumbers.ts; FR2.1-FR2.6, NFR5). Report numbers come from the
 * database's incident_report_order rows (one round per call), so these tests feed order rows, not a sort.
 */
import { describe, expect, it } from 'vitest';
import type { ReportOrderRow } from '../../src/lib/incidentOrder';
import {
  MAX_TURN_ROUNDS,
  parseIncidentNumber,
  roundsNeedingTurns,
  turnLabel,
  turnsForPenalties,
  type TurnReport,
} from '../../src/lib/incidentReportNumbers';

function order(rows: Array<[string, number | null]>): ReportOrderRow[] {
  return rows.map(([report_id, number], i) => ({ report_id, position: i + 1, number }));
}

describe('parseIncidentNumber', () => {
  it.each([
    ['3', 3],
    ['#3', 3],
    [' # 3 ', 3],
    ['12', 12],
    ['3a', null],
    ['##3', null],
    ['', null],
    ['   ', null],
    [null, null],
  ])('%j -> %j', (value, expected) => {
    expect(parseIncidentNumber(value)).toBe(expected);
  });
});

describe('turnLabel', () => {
  it.each([
    ['3', 'Turn 3'],
    ['3/4', 'Turn 3/4'],
    ['T3', 'T3'],
    ['turn 9', 'turn 9'],
    ['Turn 3/4', 'Turn 3/4'],
    ['  5  ', 'Turn 5'],
    ['', null],
    ['  ', null],
    [null, null],
  ])('%j -> %j', (turn, expected) => {
    expect(turnLabel(turn)).toBe(expected);
  });
});

describe('roundsNeedingTurns', () => {
  it('lists each round with a numbered penalty once, newest first', () => {
    expect(
      roundsNeedingTurns([
        { id: 'a', subsessionId: 10, incidentNumber: '1' },
        { id: 'b', subsessionId: 30, incidentNumber: '#2' },
        { id: 'c', subsessionId: 10, incidentNumber: '3' },
        { id: 'd', subsessionId: 20, incidentNumber: null },
        { id: 'e', subsessionId: 40, incidentNumber: 'n/a' },
      ]),
    ).toEqual([30, 10]);
  });

  it('caps the rounds so the page stays within its subrequest budget', () => {
    const penalties = Array.from({ length: MAX_TURN_ROUNDS + 5 }, (_, i) => ({
      id: `p${i}`,
      subsessionId: i + 1,
      incidentNumber: '1',
    }));
    const rounds = roundsNeedingTurns(penalties);
    expect(rounds).toHaveLength(MAX_TURN_ROUNDS);
    expect(rounds[0]).toBe(MAX_TURN_ROUNDS + 5);
    expect(roundsNeedingTurns(penalties, 2)).toEqual([MAX_TURN_ROUNDS + 5, MAX_TURN_ROUNDS + 4]);
  });
});

describe('turnsForPenalties', () => {
  const reports: TurnReport[] = [
    { id: 'n1', subsession_id: 100, turn: '3' },
    { id: 'n2', subsession_id: 100, turn: 'T7' },
    { id: 'dismissed', subsession_id: 100, turn: '12' },
    { id: 'n3', subsession_id: 100, turn: 'Turn 9/10' },
  ];
  // The database numbers the round 1, 2, 3 and leaves the dismissed report unnumbered.
  const round100 = order([
    ['n1', 1],
    ['n2', 2],
    ['dismissed', null],
    ['n3', 3],
  ]);

  it('matches the requirements acceptance example', () => {
    const turns = turnsForPenalties(
      [
        { id: 'p1', subsessionId: 100, incidentNumber: '1' },
        { id: 'p2', subsessionId: 100, incidentNumber: '#2' },
        { id: 'p3', subsessionId: 100, incidentNumber: '3' },
        { id: 'p4', subsessionId: 100, incidentNumber: '4' },
      ],
      reports,
      new Map([[100, round100]]),
    );
    expect(turns.get('p1')).toBe('Turn 3');
    expect(turns.get('p2')).toBe('T7');
    expect(turns.get('p3')).toBe('Turn 9/10');
    expect(turns.has('p4')).toBe(false);
  });

  it('uses the database numbers as given, not the order reports were read in', () => {
    const turns = turnsForPenalties(
      [{ id: 'p', subsessionId: 100, incidentNumber: '1' }],
      reports,
      new Map([
        [
          100,
          order([
            ['n3', 1],
            ['n1', 2],
          ]),
        ],
      ]),
    );
    expect(turns.get('p')).toBe('Turn 9/10');
  });

  it('gives no turn to a penalty with no or a non-numeric incident number, or a blank-turn report', () => {
    const turns = turnsForPenalties(
      [
        { id: 'none', subsessionId: 100, incidentNumber: null },
        { id: 'text', subsessionId: 100, incidentNumber: '1a' },
        { id: 'blank-turn', subsessionId: 300, incidentNumber: '1' },
      ],
      [...reports, { id: 'blank', subsession_id: 300, turn: '  ' }],
      new Map([
        [100, round100],
        [300, order([['blank', 1]])],
      ]),
    );
    expect(turns.size).toBe(0);
  });

  it('only matches reports in the penalty own round, and skips a round whose order read failed', () => {
    const turns = turnsForPenalties(
      [
        { id: 'here', subsessionId: 100, incidentNumber: '1' },
        { id: 'there', subsessionId: 200, incidentNumber: '1' },
        { id: 'failed', subsessionId: 400, incidentNumber: '1' },
        { id: 'nowhere', subsessionId: 999, incidentNumber: '1' },
      ],
      [
        ...reports,
        { id: 'other', subsession_id: 200, turn: '15' },
        { id: 'lost', subsession_id: 400, turn: '2' },
      ],
      new Map<number, ReportOrderRow[] | null>([
        [100, round100],
        [200, order([['other', 1]])],
        [400, null],
      ]),
    );
    expect(turns.get('here')).toBe('Turn 3');
    expect(turns.get('there')).toBe('Turn 15');
    expect(turns.has('failed')).toBe(false);
    expect(turns.has('nowhere')).toBe(false);
  });
});
