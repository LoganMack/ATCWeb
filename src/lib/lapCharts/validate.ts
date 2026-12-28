/**
 * The save checks of BR1.3, in their fixed order, stopping at the first failure. The API runs them as a
 * fast refusal; public.save_session_lap_chart runs the same checks again in SQL and is the real guard.
 * Check (5), that the round exists, is left to the database.
 */
import { LAP_CHART_LIMITS, LAP_CHART_SESSIONS, type DriverLapSummary, type DriverLaps, type LapChartSession } from './types';

export interface LapChartSaveInput {
  subsession_id: number;
  session: LapChartSession;
  race_number: number;
  source_subsession_id: number;
  record: DriverLaps[];
  summaries: DriverLapSummary[];
}

export type ValidationResult = { ok: true; value: LapChartSaveInput } | { ok: false; error: string };

const fail = (error: string): ValidationResult => ({ ok: false, error });

/**
 * A JSON integer, as the SQL checks require before any cast: a number, never a numeric string such as "1",
 * and never a fraction. JSON.parse already turns 1.0 into 1 and JSON.stringify sends it on as 1, so the
 * site never passes the database a 1.0; the SQL function refuses one from any other caller.
 */
const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Checks a save request. `bodyBytes` is the size of the request body as received (check 1).
 */
export function validateLapChartSave(body: unknown, bodyBytes: number): ValidationResult {
  // (1) Body size.
  if (bodyBytes > LAP_CHART_LIMITS.bodyBytes) return fail('The file is too large to save (max 2 MB)');
  if (!isObject(body)) return fail('The request is not a lap chart');

  // (2) Session and race number.
  const session = body.session;
  if (typeof session !== 'string' || !LAP_CHART_SESSIONS.includes(session as LapChartSession)) {
    return fail('Unknown session');
  }
  const raceNumber = body.race_number;
  if (!isWhole(raceNumber)) return fail('The race number does not fit the session');
  if (session === 'race' ? raceNumber < 1 || raceNumber > 99 : raceNumber !== 0) {
    return fail('The race number does not fit the session');
  }
  if (!isWhole(body.subsession_id) || body.subsession_id === 0) return fail('Unknown round');
  const source = isWhole(body.source_subsession_id) ? body.source_subsession_id : body.subsession_id;

  // (3) 1..80 drivers with unique positive whole cust_ids.
  const record = body.record;
  if (!Array.isArray(record) || record.length === 0) return fail('No drivers');
  if (record.length > LAP_CHART_LIMITS.maxDrivers) {
    return fail(`Too many drivers (${record.length}, max ${LAP_CHART_LIMITS.maxDrivers})`);
  }
  const seen = new Set<number>();
  for (const driver of record) {
    if (!isObject(driver) || !isWhole(driver.cust_id) || driver.cust_id < 1) {
      return fail('Every driver needs a positive whole cust_id');
    }
    if (seen.has(driver.cust_id)) return fail('A driver appears more than once');
    seen.add(driver.cust_id);
  }

  // (4) Laps: at most 300, matching lengths, whole numbers, times in range, crossings never back.
  let lapCount = 0;
  for (const raw of record as Record<string, unknown>[]) {
    const { lap_times: times, flags, crossings } = raw;
    if (!Array.isArray(times) || !Array.isArray(flags) || !Array.isArray(crossings)) {
      return fail('A driver is missing lap times, flags or crossings');
    }
    if (times.length > LAP_CHART_LIMITS.maxLaps) {
      return fail(`Too many laps (${times.length}, max ${LAP_CHART_LIMITS.maxLaps})`);
    }
    if (flags.length !== times.length || crossings.length !== times.length + 1) {
      return fail('Lap times, flags and crossings do not line up');
    }
    for (const t of times) {
      if (!isWhole(t) || (t !== -1 && (t < LAP_CHART_LIMITS.minLapTime || t > LAP_CHART_LIMITS.maxLapTime))) {
        return fail('A lap time is out of range');
      }
    }
    for (const f of flags) if (!isWhole(f) || f < 0 || f > 2147483647) return fail('A lap flag is not a whole number');
    for (let i = 0; i < crossings.length; i++) {
      const c = crossings[i];
      if (!isWhole(c) || c < 0) return fail('A crossing time is not a whole number');
      if (i > 0 && c < (crossings[i - 1] as number)) return fail('Crossing times go backwards');
    }
    if (raw.car_number !== undefined && raw.car_number !== null && typeof raw.car_number !== 'string') {
      return fail('A car number is not text');
    }
    lapCount = Math.max(lapCount, times.length);
  }
  if (lapCount < 1) return fail('The file has no laps');

  const summaries = body.summaries;
  if (!Array.isArray(summaries) || summaries.length !== record.length) return fail('One summary per driver is needed');
  for (const s of summaries) {
    if (
      !isObject(s) ||
      !isWhole(s.cust_id) ||
      !seen.has(s.cust_id) ||
      !isWhole(s.pit_stops) ||
      !isWhole(s.laps) ||
      s.pit_stops < 0 ||
      s.pit_stops > LAP_CHART_LIMITS.maxLaps ||
      s.laps < 0 ||
      s.laps > LAP_CHART_LIMITS.maxLaps
    ) {
      return fail('A driver summary does not match the drivers');
    }
  }

  // Only the known fields go on to the database.
  const cleanRecord: DriverLaps[] = (record as Record<string, unknown>[]).map((d) => ({
    cust_id: d.cust_id as number,
    car_number: typeof d.car_number === 'string' ? d.car_number : null,
    lap_times: d.lap_times as number[],
    crossings: d.crossings as number[],
    flags: d.flags as number[],
  }));
  const cleanSummaries: DriverLapSummary[] = (summaries as Record<string, unknown>[]).map((s) => ({
    cust_id: s.cust_id as number,
    pit_stops: s.pit_stops as number,
    laps: s.laps as number,
  }));
  return {
    ok: true,
    value: {
      subsession_id: body.subsession_id,
      session: session as LapChartSession,
      race_number: raceNumber,
      source_subsession_id: source,
      record: cleanRecord,
      summaries: cleanSummaries,
    },
  };
}
