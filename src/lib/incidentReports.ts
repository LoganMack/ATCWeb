/**
 * Driver-submitted incident reports (0090): the reporting window and shared DB helpers.
 * Reports stay open 24 hours after the race is over (Logan): 1.5 hours after Race 1's start for lap-limited
 * races, 30 minutes after the final race's time expires for time-limited ones.
 * events has no race-minutes column, so a final race with no lap count is assumed to run
 * TIME_LIMITED_RACE_ASSUMED_MINUTES; only `raceEndUtc` changes once one exists.
 */

import {
  restGet,
  restGetAll,
  restGetAuthed,
  restPatch,
  restRpc,
  withAccessToken,
  type SupabaseEnv,
} from './db/client';
import type { TurnReport } from './incidentReportNumbers';
import { clipWriteFailure, type ClipWriteResult } from './clipLink';
import { getSiteSettings } from './db/assets';
import { siteSettingInt, INCIDENT_REPORT_PERIOD_HOURS_KEY } from './siteSettings';
import { zonedTimeToUtc, LEAGUE_TIME_ZONE } from './timezone';

export const LAP_LIMITED_RACE_OVER_MINUTES = 90;
export const TIME_LIMITED_POST_RACE_MINUTES = 30;
export const TIME_LIMITED_RACE_ASSUMED_MINUTES = 60;
/** Default reporting-period length — the live value is the `incident_report_period_hours` site setting (admin > Site Properties); see getReportingPeriodHours. */
export const REPORTING_WINDOW_HOURS = 24;

export interface WindowEvent {
  event_date: string;
  race1_start_time: string | null;
  race1_laps: number | null;
  race2_start_time: string | null;
  race2_laps: number | null;
  race3_start_time: string | null;
  race3_laps: number | null;
}

export const EVENT_WINDOW_SELECT =
  'event_date,race1_start_time,race1_laps,race2_start_time,race2_laps,race3_start_time,race3_laps';

export interface ReportingWindow {
  /** When the race is considered over (UTC). */
  raceOverUtc: Date;
  /** When reporting closes (UTC) — raceOverUtc + 24h. */
  closesUtc: Date;
}

/** Pure — computes the window from an event (or, with no usable event, the round's own start time). */
export function computeReportingWindow(
  event: WindowEvent | null,
  roundStartTimeIso: string | null,
  periodHours: number = REPORTING_WINDOW_HOURS,
): ReportingWindow | null {
  let raceOver: Date | null = null;

  if (event) {
    const races = [
      { start: event.race1_start_time, laps: event.race1_laps },
      { start: event.race2_start_time, laps: event.race2_laps },
      { start: event.race3_start_time, laps: event.race3_laps },
    ]
      .map((r) => ({
        startUtc: r.start ? zonedTimeToUtc(event.event_date, r.start, LEAGUE_TIME_ZONE) : null,
        laps: r.laps,
      }))
      .filter((r): r is { startUtc: Date; laps: number | null } => r.startUtc !== null);

    if (races.length > 0) {
      const first = races[0];
      const last = races[races.length - 1];
      if (first.laps !== null || last.laps !== null) {
        // Lap-limited: 1.5h from Race 1's start.
        raceOver = new Date(first.startUtc.getTime() + LAP_LIMITED_RACE_OVER_MINUTES * 60_000);
      } else {
        // Time-limited: final race's expiry (assumed length, see header) + 30 min.
        raceOver = new Date(
          last.startUtc.getTime() +
            (TIME_LIMITED_RACE_ASSUMED_MINUTES + TIME_LIMITED_POST_RACE_MINUTES) * 60_000,
        );
      }
    }
  }

  if (!raceOver && roundStartTimeIso) {
    const start = new Date(roundStartTimeIso);
    if (!Number.isNaN(start.getTime())) {
      raceOver = new Date(start.getTime() + LAP_LIMITED_RACE_OVER_MINUTES * 60_000);
    }
  }
  if (!raceOver) return null;
  return { raceOverUtc: raceOver, closesUtc: new Date(raceOver.getTime() + periodHours * 3_600_000) };
}

/** Reports open once the race is over is NOT required — a driver can report from practice onward; only the closing edge is enforced. */
export function isReportingOpen(window: ReportingWindow | null, now: Date = new Date()): boolean {
  if (!window) return false;
  return now.getTime() < window.closesUtc.getTime();
}

/** Resolves a round's attached event (curated_rounds.event_id, else events.subsession_id) and computes its window. */
export async function getReportingWindowForRound(
  env: SupabaseEnv,
  subsessionId: number,
  roundStartTimeIso: string | null,
  periodHours: number = REPORTING_WINDOW_HOURS,
): Promise<ReportingWindow | null> {
  let event: WindowEvent | null = null;
  try {
    const rounds = await restGet<{ event_id: string | null }[]>(
      env,
      `curated_rounds?select=event_id&subsession_id=eq.${subsessionId}`,
    );
    const eventId = rounds[0]?.event_id ?? null;
    const path = eventId
      ? `events?select=${EVENT_WINDOW_SELECT}&id=eq.${eventId}`
      : `events?select=${EVENT_WINDOW_SELECT}&subsession_id=eq.${subsessionId}`;
    event = (await restGet<WindowEvent[]>(env, path))[0] ?? null;
  } catch (err) {
    console.error('Failed to look up the attached event for the reporting window:', err);
  }
  return computeReportingWindow(event, roundStartTimeIso, periodHours);
}

/** The configured reporting-period length in hours (site setting, default 24). Never throws — a failed settings read just means the default. */
export async function getReportingPeriodHours(env: SupabaseEnv): Promise<number> {
  try {
    return siteSettingInt(await getSiteSettings(env), INCIDENT_REPORT_PERIOD_HOURS_KEY);
  } catch (err) {
    console.error('Failed to read the incident reporting period setting:', err);
    return REPORTING_WINDOW_HOURS;
  }
}

// --- Posted flag (0092_incident_posting.sql) -----------------------------------

/** Whether stewards have posted this round's incident report (making its page public). No row = not posted. */
export async function isRoundPosted(env: SupabaseEnv, subsessionId: number): Promise<boolean> {
  try {
    const rows = await restGet<{ posted: boolean }[]>(
      env,
      `round_incident_status?select=posted&subsession_id=eq.${subsessionId}`,
    );
    return rows[0]?.posted === true;
  } catch (err) {
    console.error('Failed to read the round incident posted flag:', err);
    return false;
  }
}

/** When stewards posted this round's incident report, or null if it isn't posted (or was posted before appeals existed, in which case there's no timestamp and its appeal window counts as closed). */
export async function getRoundPostedAt(env: SupabaseEnv, subsessionId: number): Promise<Date | null> {
  try {
    const rows = await restGet<{ posted: boolean; posted_at: string | null }[]>(
      env,
      `round_incident_status?select=posted,posted_at&subsession_id=eq.${subsessionId}`,
    );
    const row = rows[0];
    if (!row || row.posted !== true || !row.posted_at) return null;
    const d = new Date(row.posted_at);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch (err) {
    console.error('Failed to read the round incident posted time:', err);
    return null;
  }
}

/** Every posted round's subsession id. */
export async function getPostedSubsessionIds(env: SupabaseEnv): Promise<Set<number>> {
  const rows = await restGet<{ subsession_id: number }[]>(
    env,
    'round_incident_status?select=subsession_id&posted=eq.true',
  );
  return new Set(rows.map((r) => r.subsession_id));
}

/** One round's posting state for the Incident Reporting table. `posted_at` counts only while `posted`. */
export interface RoundPostingStatus {
  posted: boolean;
  posted_at: string | null;
  first_posted_at: string | null;
}

/** Every round's posting state, by subsession id, in one read. Rounds with no row have never been posted. */
export async function getRoundPostingStatuses(env: SupabaseEnv): Promise<Map<number, RoundPostingStatus>> {
  const rows = await restGet<(RoundPostingStatus & { subsession_id: number })[]>(
    env,
    'round_incident_status?select=subsession_id,posted,posted_at,first_posted_at',
  );
  return new Map(rows.map(({ subsession_id, ...s }) => [subsession_id, s]));
}

/** On a re-post, whether the post date (the appeal window's start) is reset to now or the previous one kept. */
export type PostChoice = 'reset' | 'keep';

export interface SetRoundPostedResult {
  posted: boolean;
  /** A new post date was set (a first post, or a re-post with Reset). */
  reset: boolean;
  /** The round had never been posted before. */
  firstPost: boolean;
}

/**
 * Admin or Staff: posts or unposts a round's incident report through set_round_incident_posted, which checks
 * the caller and picks the date. Unposting keeps the date; first_posted_at and the posted email stay with the
 * database's own trigger. Throws on any failure.
 */
export async function setRoundPosted(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
  { posted, resetDate }: { posted: boolean; resetDate: boolean },
): Promise<SetRoundPostedResult> {
  const body = await restRpc<{ posted?: unknown; reset?: unknown; first_post?: unknown } | null>(
    withAccessToken(env, accessToken),
    'set_round_incident_posted',
    { p_subsession_id: subsessionId, p_posted: posted, p_reset_date: resetDate },
  );
  return { posted, reset: body?.reset === true, firstPost: body?.first_post === true };
}

/** The date choice a posting form sent. With no script (no popup) nothing is sent, which counts as Reset (BR1.12). */
export function parsePostChoice(form: { get(name: string): unknown }): PostChoice {
  return form.get('date') === 'keep' ? 'keep' : 'reset';
}

/** The activity-log line for a post or unpost (BR1.9). */
export function postingLogLabel(
  posted: boolean,
  wasPostedBefore: boolean,
  choice: PostChoice,
  trackName: string,
): string {
  const action = !posted
    ? 'Unposted incident report'
    : !wasPostedBefore
      ? 'Posted incident report'
      : choice === 'keep'
        ? 'Re-posted incident report (original post date kept)'
        : 'Re-posted incident report (new post date)';
  return trackName ? `${action} — ${trackName}` : action;
}

/**
 * The Post Date cell (BR1.10): the post date while posted; the last (or first) post date, muted, once
 * unposted; nothing for a round never posted. The caller formats `date`.
 */
export function postDateCell(
  status: RoundPostingStatus | undefined,
): { date: string; muted: boolean } | null {
  if (!status) return null;
  if (status.posted && status.posted_at) return { date: status.posted_at, muted: false };
  const last = status.posted_at ?? status.first_posted_at;
  if (!last) return null;
  return { date: last, muted: !status.posted };
}

/**
 * "Incident reporting period ends in X hours." for the Report Incident button, in minutes from 2 hours left.
 * IncidentButton.astro recomputes it client-side, so cached pages stay right.
 */
export function reportingCountdownText(closesUtc: Date, now: Date = new Date()): string {
  const ms = closesUtc.getTime() - now.getTime();
  if (ms <= 0) return 'The incident reporting period has ended.';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 120)
    return `Incident reporting period ends in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  const hours = Math.floor(ms / 3_600_000);
  return `Incident reporting period ends in ${hours} hours.`;
}

// --- DB helpers ------------------------------------------------------------

export interface IncidentReport {
  id: string;
  subsession_id: number;
  session: string;
  lap: number;
  turn: string;
  description: string | null;
  /** Null for a report from a signed-out visitor. */
  reporter_id: string | null;
  reporter_name: string | null;
  status: 'open' | 'logged' | 'dismissed';
  created_at: string;
  /** When steward voting closed — stamped the first time the report is logged, never cleared, even by a Reopen (0096). */
  reviews_closed_at: string | null;
  /** Why a steward dismissed it (0111) — null for reports dismissed before that, and for anything not dismissed. */
  dismissal_reason: string | null;
  /** Clip of the incident, set by admins and staff (20261111120000). Absent before that migration. */
  video_url?: string | null;
  driver_ids: string[];
}

export interface NewIncidentReport {
  subsession_id: number;
  session: string;
  lap: number;
  turn: string;
  description: string | null;
  driver_ids: string[];
}

/**
 * Open to signed-out visitors: goes through the submit_incident_report
 * SECURITY DEFINER function (0091), which validates the input and derives
 * the reporter from the caller's JWT (null when `accessToken` is omitted —
 * the anon key is used instead). Throws on any failure.
 */
export async function createIncidentReport(
  env: SupabaseEnv,
  accessToken: string | null,
  input: NewIncidentReport,
): Promise<void> {
  const res = await fetch(`${env.url}/rest/v1/rpc/submit_incident_report`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${accessToken ?? env.anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_subsession_id: input.subsession_id,
      p_session: input.session,
      p_lap: input.lap,
      p_turn: input.turn,
      p_description: input.description,
      p_driver_ids: input.driver_ids,
    }),
  });
  if (!res.ok)
    throw new Error(`Supabase rpc error ${res.status} on submit_incident_report: ${await res.text()}`);
}

// --- Edit Submission (20261109120002_incident_report_edit.sql; BR4.1-BR4.5) ------

export interface EditSubmissionInput {
  report_id: string;
  session: string;
  lap: number;
  turn: string;
  driver_ids: string[];
}

export type EditSubmissionField = 'session' | 'lap' | 'turn' | 'driver_ids';
export type EditSubmissionErrorCode = 'REPORT_NOT_OPEN' | 'REPORT_NOT_FOUND' | 'INVALID' | 'UNKNOWN';

export type EditSubmissionResult =
  | { ok: true; changed: boolean }
  | { ok: false; code: EditSubmissionErrorCode; field: EditSubmissionField | null; message: string };

const EDIT_FIELDS: readonly EditSubmissionField[] = ['session', 'lap', 'turn', 'driver_ids'];

export const EDIT_SUBMISSION_MESSAGES = {
  REPORT_NOT_OPEN: "This report is no longer open, so it can't be edited.",
  REPORT_NOT_FOUND: 'That incident report no longer exists.',
  UNKNOWN: "Couldn't save the changes. Try again.",
  session: 'Pick the race the incident happened in.',
  lap: 'Enter a lap from 0 to 1000.',
  turn: 'Enter the turns (up to 80 characters).',
  driver_ids: 'Pick between 1 and 100 cars.',
} as const;

/** Maps the edit function's '<CODE>: ...' error (a PostgREST body's message) to a result the page can show. */
export function mapEditSubmissionError(message: string): Extract<EditSubmissionResult, { ok: false }> {
  const match = /^([A-Z_]+):\s*(?:([a-z_]+):)?/.exec(message.trim());
  const code = match?.[1];
  if (code === 'REPORT_NOT_OPEN' || code === 'REPORT_NOT_FOUND') {
    return { ok: false, code, field: null, message: EDIT_SUBMISSION_MESSAGES[code] };
  }
  const field = match?.[2] as EditSubmissionField | undefined;
  if (code === 'INVALID' && field && EDIT_FIELDS.includes(field)) {
    return { ok: false, code: 'INVALID', field, message: EDIT_SUBMISSION_MESSAGES[field] };
  }
  return { ok: false, code: 'UNKNOWN', field: null, message: EDIT_SUBMISSION_MESSAGES.UNKNOWN };
}

/**
 * Admin or Staff: corrects an open report's race, lap, turns and cars through
 * edit_incident_report_submission, which checks everything again under a row lock and logs the change in the
 * same transaction. Never throws; failures are logged by code only.
 */
export async function editIncidentReportSubmission(
  env: SupabaseEnv,
  accessToken: string,
  input: EditSubmissionInput,
): Promise<EditSubmissionResult> {
  let res: Response;
  try {
    res = await fetch(`${env.url}/rest/v1/rpc/edit_incident_report_submission`, {
      method: 'POST',
      headers: {
        apikey: env.anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_report_id: input.report_id,
        p_session: input.session,
        p_lap: input.lap,
        p_turn: input.turn,
        p_driver_ids: input.driver_ids,
      }),
    });
  } catch {
    console.error('edit_incident_report_submission failed', 'UNKNOWN');
    return { ok: false, code: 'UNKNOWN', field: null, message: EDIT_SUBMISSION_MESSAGES.UNKNOWN };
  }
  if (!res.ok) {
    const text = await res.text();
    let message = text;
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? text;
    } catch {
      // keep raw text
    }
    const mapped = mapEditSubmissionError(message);
    console.error('edit_incident_report_submission failed', mapped.code);
    return mapped;
  }
  const body = (await res.json().catch(() => null)) as { changed?: unknown } | null;
  return { ok: true, changed: body?.changed === true };
}

/** Admin (or own-reporter) read — RLS filters to whatever the token may see. */
export async function getIncidentReportsForSubsession(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
): Promise<IncidentReport[]> {
  const rows = await restGetAuthed<
    (Omit<IncidentReport, 'driver_ids'> & { incident_report_drivers: { driver_id: string }[] })[]
  >(
    env,
    accessToken,
    `incident_reports?select=*,incident_report_drivers(driver_id)&subsession_id=eq.${subsessionId}&order=created_at.asc`,
  );
  return rows.map(({ incident_report_drivers, ...r }) => ({
    ...r,
    driver_ids: incident_report_drivers.map((d) => d.driver_id),
  }));
}

/**
 * Every report's turn in the given rounds, for the layout map's pin editor (FR2): one paged read with the
 * admin's own token, so RLS decides what comes back (NFR2). Returns [] on failure so the editor still loads,
 * just without turns (NFR3).
 */
export async function getIncidentReportTurnRows(
  env: SupabaseEnv,
  accessToken: string,
  subsessionIds: readonly number[],
): Promise<TurnReport[]> {
  const ids = subsessionIds.filter((id) => Number.isInteger(id));
  if (ids.length === 0) return [];
  try {
    return await restGetAll<TurnReport>(
      withAccessToken(env, accessToken),
      `incident_reports?select=id,subsession_id,turn&subsession_id=in.(${ids.join(',')})&order=id.asc`,
    );
  } catch (err) {
    console.error('Failed to load incident report turns:', err instanceof Error ? err.message : err);
    return [];
  }
}

/**
 * Admin or Staff: sets (or, with an empty value, clears) a report's clip through set_incident_report_video,
 * which checks the caller and the link again. Never throws; failures come back as a message to show.
 */
export async function setIncidentReportVideo(
  env: SupabaseEnv,
  accessToken: string,
  reportId: string,
  url: string,
): Promise<ClipWriteResult> {
  try {
    await restRpc(withAccessToken(env, accessToken), 'set_incident_report_video', {
      p_report_id: reportId,
      p_url: url,
    });
    return { ok: true };
  } catch (err) {
    return clipWriteFailure('set_incident_report_video', err);
  }
}

export async function setIncidentReportStatus(
  env: SupabaseEnv,
  accessToken: string,
  reportId: string,
  status: 'open' | 'logged' | 'dismissed',
  /** Required when dismissing (0111); the database clears it again once the report leaves 'dismissed'. */
  dismissalReason?: string,
): Promise<void> {
  await restPatch(env, accessToken, `incident_reports?id=eq.${encodeURIComponent(reportId)}`, {
    status,
    ...(status === 'dismissed' ? { dismissal_reason: dismissalReason ?? null } : {}),
  });
}

// --- Steward reviews (0096_incident_report_reviews.sql, 0100) --------------

/** 'none' | 'warning' | '1'..'7' — the Log incident dialog's PP choices. */
export type ReviewPenalty = 'none' | 'warning' | '1' | '2' | '3' | '4' | '5' | '6' | '7';
export const REVIEW_PENALTIES: ReviewPenalty[] = ['none', 'warning', '1', '2', '3', '4', '5', '6', '7'];

/** One car a review blames, with the penalty that steward suggests for it (0100). */
export interface ReviewFault {
  driver_id: string;
  penalty: ReviewPenalty;
}

export interface IncidentReportReview {
  id: string;
  report_id: string;
  reviewer_id: string;
  reviewer_name: string | null;
  /** Every car this steward holds at fault, sorted by driver id. Empty = Racing Incident. */
  faults: ReviewFault[];
  explanation: string;
  created_at: string;
  /** Set once the review has been changed after it was first submitted. */
  edited_at: string | null;
}

export function reviewPenaltyLabel(penalty: ReviewPenalty): string {
  if (penalty === 'none') return 'No penalty';
  if (penalty === 'warning') return 'Warning';
  return `${penalty} PP`;
}

/**
 * Reviews of one round's reports that this admin may see. RLS does the
 * blind-voting filter: the caller's own review always comes back, everyone
 * else's only for reports the caller has already reviewed, or was involved
 * in and so can't review (0099).
 */
export async function getVisibleReviewsForSubsession(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
): Promise<IncidentReportReview[]> {
  const rows = await restGetAuthed<
    (Omit<IncidentReportReview, 'faults'> & {
      incident_reports: unknown;
      incident_report_review_drivers: ReviewFault[];
    })[]
  >(
    env,
    accessToken,
    `incident_report_reviews?select=*,incident_reports!inner(subsession_id),incident_report_review_drivers(driver_id,penalty)&incident_reports.subsession_id=eq.${subsessionId}&order=created_at.asc`,
  );
  return rows.map(({ incident_reports: _, incident_report_review_drivers, ...r }) => ({
    ...r,
    faults: [...incident_report_review_drivers].sort((a, b) => a.driver_id.localeCompare(b.driver_id)),
  }));
}

/** report_id -> total number of reviews, including ones the caller can't read yet. */
export async function getReviewCountsForSubsession(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
): Promise<Map<string, number>> {
  const res = await fetch(`${env.url}/rest/v1/rpc/incident_report_review_counts`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_subsession_id: subsessionId }),
  });
  if (!res.ok)
    throw new Error(`Supabase rpc error ${res.status} on incident_report_review_counts: ${await res.text()}`);
  const rows = (await res.json()) as { report_id: string; review_count: number }[];
  return new Map(rows.map((r) => [r.report_id, r.review_count]));
}

/**
 * Creates or replaces the caller's own review. The database (0096, 0099, 0100)
 * enforces admin-only, one per admin, the logged lock and no reviewing your
 * own incident. An empty `faults` is a Racing Incident.
 */
export async function saveIncidentReportReview(
  env: SupabaseEnv,
  accessToken: string,
  input: { report_id: string; faults: ReviewFault[]; explanation: string },
): Promise<void> {
  const res = await fetch(`${env.url}/rest/v1/rpc/save_incident_report_review`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_report_id: input.report_id,
      p_faults: input.faults,
      p_explanation: input.explanation,
    }),
  });
  if (!res.ok)
    throw new Error(`Supabase rpc error ${res.status} on save_incident_report_review: ${await res.text()}`);
}

/** Minimum number of reviews before a report gets an agreement colour. */
export const REVIEW_AGREEMENT_MIN = 3;

/**
 * How much the reviews of one report agree, once at least
 * REVIEW_AGREEMENT_MIN are in: 'all' (same cars at fault, each with the same
 * penalty), 'driver' (same cars, different penalties) or 'split' (different
 * cars, or fault vs. Racing Incident). Null below the minimum.
 */
export function reviewAgreement(
  reviews: Pick<IncidentReportReview, 'faults'>[],
): 'all' | 'driver' | 'split' | null {
  if (reviews.length < REVIEW_AGREEMENT_MIN) return null;
  // `faults` is sorted by driver id, so these keys compare as sets.
  const drivers = new Set(
    reviews.map((r) => r.faults.map((f) => f.driver_id).join(',') || 'racing_incident'),
  );
  if (drivers.size > 1) return 'split';
  const penalties = new Set(reviews.map((r) => r.faults.map((f) => `${f.driver_id}:${f.penalty}`).join(',')));
  return penalties.size === 1 ? 'all' : 'driver';
}
