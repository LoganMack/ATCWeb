/**
 * Full-admin result edits on the Race Results page: incident counts (US9.1) and finishing positions. Edit
 * Results saves both through set_race_results (migration 20261215120000), which checks the caller, saves the
 * counts through set_race_incidents (migration 20261119120000) and the positions as pins, and re-scores the
 * round, all in one transaction.
 */
import type { SupabaseEnv } from './client';

/** Most rows one save may change per kind; the database refuses more. */
export const MAX_INCIDENT_CHANGES = 200;
export const MAX_INCIDENTS = 999;
/** Highest position the database accepts; it also refuses one above the race's entrant count. */
export const MAX_POSITION = 999;

export interface IncidentChange {
  cust_id: number;
  incidents: number;
}

export interface PositionChange {
  cust_id: number;
  position: number;
}

export type SaveIncidentsCode =
  'not_full_admin' | 'invalid_count' | 'not_in_race' | 'season_locked' | 'save_failed';

export type SaveIncidentsResult =
  | { ok: true; changed: number; scoringIssue: string | null }
  | { ok: false; code: SaveIncidentsCode; custId: number | null };

export type SaveResultsCode = SaveIncidentsCode | 'invalid_position' | 'position_taken';

export type SaveResultsResult =
  | { ok: true; incidentsChanged: number; positionsChanged: number; scoringIssue: string | null }
  | { ok: false; code: SaveResultsCode; custId: number | null };

const INCIDENT_FIELD = /^incidents\[(\d{1,16})\]$/;
const POSITION_FIELD = /^positions\[(\d{1,16})\]$/;
const WHOLE = /^\d{1,3}$/;

interface FieldValue {
  custId: number;
  value: number;
}

/**
 * Reads every `<prefix>[<cust_id>]` field as a whole number from `min` to `max`. Null when any field is
 * malformed (a blank, a decimal, a sign, out of range, a bad or repeated key) or there are more than one save
 * allows; an empty list when there are none.
 */
function readFields(
  form: FormData,
  prefix: string,
  field: RegExp,
  min: number,
  max: number,
): FieldValue[] | null {
  const fields: FieldValue[] = [];
  const seen = new Set<number>();
  for (const [key, raw] of form.entries()) {
    if (!key.startsWith(prefix)) continue;
    const match = field.exec(key);
    if (!match || typeof raw !== 'string') return null;
    const custId = Number(match[1]);
    const text = raw.trim();
    if (!Number.isSafeInteger(custId) || custId <= 0 || seen.has(custId)) return null;
    if (!WHOLE.test(text)) return null;
    const value = Number(text);
    if (value < min || value > max) return null;
    seen.add(custId);
    fields.push({ custId, value });
  }
  if (fields.length > MAX_INCIDENT_CHANGES) return null;
  return fields;
}

/**
 * Reads the `incidents[<cust_id>]` fields: whole numbers from 0 to 999. An empty list when there are none;
 * null when any is malformed or there are more than one save allows. The database checks all of it again.
 */
export function readIncidentChanges(form: FormData): IncidentChange[] | null {
  const fields = readFields(form, 'incidents[', INCIDENT_FIELD, 0, MAX_INCIDENTS);
  return fields && fields.map((f) => ({ cust_id: f.custId, incidents: f.value }));
}

/** As readIncidentChanges, but a form with no incident fields is malformed too. */
export function parseIncidentChanges(form: FormData): IncidentChange[] | null {
  const changes = readIncidentChanges(form);
  return changes && changes.length > 0 ? changes : null;
}

/**
 * Reads the `positions[<cust_id>]` fields: whole numbers from 1 to 999. An empty list when there are none;
 * null when any is malformed. The database also refuses a position above the race's entrant count.
 */
export function parsePositionChanges(form: FormData): PositionChange[] | null {
  const fields = readFields(form, 'positions[', POSITION_FIELD, 1, MAX_POSITION);
  return fields && fields.map((f) => ({ cust_id: f.custId, position: f.value }));
}

interface RpcError {
  code?: unknown;
  details?: unknown;
  hint?: unknown;
}

function codeFor(error: RpcError | null): SaveResultsCode {
  switch (error?.code) {
    case '42501':
      return 'not_full_admin';
    case '22023':
      // set_race_results marks a refused position with this hint; everything else is an incident count.
      return error.hint === 'position' ? 'invalid_position' : 'invalid_count';
    case '23505':
      return 'position_taken';
    case 'P0002':
      return 'not_in_race';
    case 'SC001':
      return 'season_locked';
    default:
      return 'save_failed';
  }
}

function custIdFrom(details: unknown): number | null {
  if (typeof details !== 'string' || !/^\d{1,16}$/.test(details)) return null;
  const id = Number(details);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

type RpcReply =
  | { ok: true; body: Record<string, unknown> | null }
  | { ok: false; code: SaveResultsCode; custId: number | null };

/** Posts one RPC as the signed-in admin and reads the reply or the refusal. Never throws. */
async function callRpc(
  env: SupabaseEnv,
  accessToken: string,
  fn: string,
  args: Record<string, unknown>,
): Promise<RpcReply> {
  let res: Response;
  try {
    res = await fetch(`${env.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: env.anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
  } catch {
    return { ok: false, code: 'save_failed', custId: null };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const record = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  if (!res.ok) return { ok: false, code: codeFor(record), custId: custIdFrom(record?.details) };
  return { ok: true, body: record };
}

function countFrom(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

function scoringIssueFrom(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Saves one race's changed counts as the signed-in admin. Never throws. */
export async function saveRaceIncidents(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
  raceNumber: number,
  changes: IncidentChange[],
): Promise<SaveIncidentsResult> {
  const reply = await callRpc(env, accessToken, 'set_race_incidents', {
    p_subsession_id: subsessionId,
    p_race_number: raceNumber,
    p_changes: changes,
  });
  if (!reply.ok) {
    // set_race_incidents never raises the position refusals.
    const code =
      reply.code === 'invalid_position' || reply.code === 'position_taken' ? 'save_failed' : reply.code;
    return { ok: false, code, custId: reply.custId };
  }
  return {
    ok: true,
    changed: countFrom(reply.body?.changed),
    scoringIssue: scoringIssueFrom(reply.body?.scoring_issue),
  };
}

/** Saves one race's changed counts and positions in one call, as the signed-in admin. Never throws. */
export async function saveRaceResults(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
  raceNumber: number,
  incidents: IncidentChange[],
  positions: PositionChange[],
): Promise<SaveResultsResult> {
  const reply = await callRpc(env, accessToken, 'set_race_results', {
    p_subsession_id: subsessionId,
    p_race_number: raceNumber,
    p_incidents: incidents,
    p_positions: positions,
  });
  if (!reply.ok) return reply;
  return {
    ok: true,
    incidentsChanged: countFrom(reply.body?.incidents_changed),
    positionsChanged: countFrom(reply.body?.positions_changed),
    scoringIssue: scoringIssueFrom(reply.body?.scoring_issue),
  };
}
