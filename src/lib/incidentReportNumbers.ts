/**
 * Turn text for the layout map's pin editor (FR2). A penalty's incident number is the number of the report it
 * was logged from, and the database owns that numbering (incident_report_order, one round per call), so the
 * editor asks it per round rather than numbering reports with a second rule.
 */

import type { ReportOrderRow } from './incidentOrder';

export interface TurnReport {
  id: string;
  subsession_id: number;
  turn: string | null;
}

export interface TurnPenalty {
  id: string;
  subsessionId: number;
  incidentNumber: string | null;
}

/**
 * Each order read is a Worker subrequest. The Free plan allows 50 per request, and the editor's own reads
 * (auth, circuit, layout, rounds, penalties, map details) already use roughly 15-20, so only this many rounds
 * (the newest) get their turns, which leaves headroom.
 */
export const MAX_TURN_ROUNDS = 20;

/** A penalty's incident number as a whole number ("3", "#3", " # 3 "), or null for anything else. */
export function parseIncidentNumber(value: string | null | undefined): number | null {
  const match = /^#?\s*([0-9]+)$/.exec((value ?? '').trim());
  return match ? Number(match[1]) : null;
}

/** The turn as the row shows it: as typed when it already starts with "T" (T3, Turn 3), else "Turn 3". */
export function turnLabel(turn: string | null | undefined): string | null {
  const text = (turn ?? '').trim();
  if (text === '') return null;
  return /^t/i.test(text) ? text : `Turn ${text}`;
}

/** The rounds worth numbering: those with a penalty whose incident number could match a report, newest first. */
export function roundsNeedingTurns(penalties: readonly TurnPenalty[], limit = MAX_TURN_ROUNDS): number[] {
  const rounds = new Set<number>();
  for (const p of penalties) {
    if (parseIncidentNumber(p.incidentNumber) !== null) rounds.add(p.subsessionId);
  }
  return [...rounds].sort((a, b) => b - a).slice(0, limit);
}

/**
 * Each penalty's turn, from the report in its round whose database number is the penalty's incident number.
 * A round whose order read failed (null) or wasn't made gives its penalties no turn.
 */
export function turnsForPenalties(
  penalties: readonly TurnPenalty[],
  reports: readonly TurnReport[],
  orderByRound: ReadonlyMap<number, readonly ReportOrderRow[] | null>,
): Map<string, string> {
  const turnById = new Map(reports.map((r) => [r.id, r.turn]));

  // Round -> report number -> turn text.
  const turnByNumber = new Map<number, Map<number, string>>();
  for (const [subsessionId, rows] of orderByRound) {
    const turns = new Map<number, string>();
    for (const row of rows ?? []) {
      if (row.number === null || row.number === undefined) continue;
      const label = turnLabel(turnById.get(row.report_id));
      if (label) turns.set(row.number, label);
    }
    turnByNumber.set(subsessionId, turns);
  }

  const out = new Map<string, string>();
  for (const p of penalties) {
    const n = parseIncidentNumber(p.incidentNumber);
    const label = n === null ? undefined : turnByNumber.get(p.subsessionId)?.get(n);
    if (label) out.set(p.id, label);
  }
  return out;
}
