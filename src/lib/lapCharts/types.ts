/**
 * Shapes shared by the lap-chart parser, matcher, validator and chart model, the data access in
 * src/lib/db/lapCharts.ts, the two routes and the client scripts. Times are iRacing's ten-thousandths of a
 * second throughout; -1 means "no time".
 */

export type LapChartSession = 'practice' | 'qualifying' | 'race';

export const LAP_CHART_SESSIONS: readonly LapChartSession[] = ['practice', 'qualifying', 'race'];

/** One stored session: practice and qualifying use race number 0, races 1..n. */
export interface LapChartKey {
  session: LapChartSession;
  raceNumber: number;
}

/** One driver's laps, as stored in session_lap_charts.drivers. */
export interface DriverLaps {
  cust_id: number;
  car_number: string | null;
  /** Lap 1..n times; -1 for a lap without a time. */
  lap_times: number[];
  /** Session time at the line for lap 0..n, so one longer than lap_times. */
  crossings: number[];
  /** Lap 1..n flags, masked to KNOWN_LAP_FLAGS. */
  flags: number[];
}

/** One driver's totals, as stored in session_lap_charts.summaries. */
export interface DriverLapSummary {
  cust_id: number;
  pit_stops: number;
  laps: number;
}

/** What the matcher needs from a file, per driver. Positions are 1-based. */
export interface MatchDriver {
  cust_id: number;
  finish: number | null;
  laps: number | null;
  best: number | null;
}

export interface ParsedLapChart {
  subsessionId: number;
  lapCount: number;
  drivers: DriverLaps[];
  summaries: DriverLapSummary[];
  match: MatchDriver[];
}

/** The stored results of one session, as read for matching. */
export interface MatchTarget {
  subsessionId: number;
  session: LapChartSession;
  raceNumber: number;
  hasChart: boolean;
  rows: MatchDriver[];
}

export interface MatchCandidate {
  subsession_id: number;
  session: LapChartSession;
  race_number: number;
  score: number;
  has_chart: boolean;
}

export type MatchReason = 'no-results' | 'no-round' | 'no-clear-match';

export interface MatchResult {
  candidates: MatchCandidate[];
  best?: MatchCandidate;
  reason?: MatchReason;
}

/** The lap-data response of /results/[id]/laps.json. */
export interface LapChartPayload {
  session: LapChartSession;
  race_number: number;
  version: number;
  lap_count: number;
  drivers: DriverLaps[];
}

/** One row of the fragment's lap-chart index (no drivers). */
export interface LapChartIndexEntry {
  session: LapChartSession;
  raceNumber: number;
  version: number;
  uploadedAt: string;
  summaries: DriverLapSummary[];
}

/** iRacing lap flags kept in the record (bit values from the lap-chart export). */
export const LAP_FLAG = {
  invalid: 1,
  pitted: 2,
  offTrack: 4,
  blackFlag: 8,
  contact: 32,
  carContact: 64,
  lostControl: 128,
  discontinuity: 256,
  tow: 2048,
} as const;

export const KNOWN_LAP_FLAGS = Object.values(LAP_FLAG).reduce((mask, bit) => mask | bit, 0);

/** Limits shared by the browser, the API and the SQL function (BR1.2, BR1.3). */
export const LAP_CHART_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  bodyBytes: 2 * 1024 * 1024,
  originalBytes: 5 * 1024 * 1024,
  maxDrivers: 80,
  maxLaps: 300,
  minLapTime: 10_000,
  maxLapTime: 36_000_000,
} as const;

/** The session key used in URLs: practice, qualifying or race-<n>. */
export function sessionParam(key: LapChartKey): string {
  return key.session === 'race' ? `race-${key.raceNumber}` : key.session;
}

/** Reads a URL session key; null when it is not one. */
export function parseSessionParam(value: string | null | undefined): LapChartKey | null {
  if (value === 'practice' || value === 'qualifying') return { session: value, raceNumber: 0 };
  const race = /^race-([1-9]\d?)$/.exec(value ?? '');
  return race ? { session: 'race', raceNumber: Number(race[1]) } : null;
}
