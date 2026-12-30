/**
 * Driver sign-up requests (0098, docs/signup-integration.md): from Discord, and from the website's linking page
 * (20261027120000_driver_linking.sql; website requests are sent through src/lib/driverAccount.ts).
 * - The bot API (src/pages/api/bot/) checks BOT_API_TOKEN, then calls service-role-only functions with
 *   SUPABASE_SERVICE_ROLE_KEY. Both are Cloudflare secrets, never in `vars` or the repo.
 * - Admin > Sign-ups uses the admin's own token; RLS and is_admin() gate it.
 */

import { resolveSupabaseEnv, restGetAll, restGetAuthed, type SupabaseEnv } from './db/client';
import type { CarNumber } from './carNumber';

// --- Bot API side ------------------------------------------------------------

export interface BotApiEnv {
  url: string | undefined;
  serviceKey: string | undefined;
  botToken: string | undefined;
}

export function resolveBotApiEnv(locals: App.Locals): BotApiEnv {
  const runtimeEnv = (locals as { runtime?: { env?: Record<string, string | undefined> } } | undefined)
    ?.runtime?.env;
  return {
    url: resolveSupabaseEnv(locals).url,
    serviceKey: runtimeEnv?.SUPABASE_SERVICE_ROLE_KEY || import.meta.env.SUPABASE_SERVICE_ROLE_KEY,
    botToken: runtimeEnv?.BOT_API_TOKEN || import.meta.env.BOT_API_TOKEN,
  };
}

/**
 * True when the request carries `Authorization: Bearer <BOT_API_TOKEN>`.
 * Compares SHA-256 digests in constant time so response timing can't leak
 * how much of a guessed token was right. Always false when no token is
 * configured, so a missing secret fails closed.
 */
export async function isAuthorizedBot(request: Request, expectedToken: string | undefined): Promise<boolean> {
  if (!expectedToken) return false;
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(match[1]), digest(expectedToken)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** A database error the caller caused (bad input) rather than a server fault. */
export class SignupInputError extends Error {}

/** PostgREST error bodies are JSON with a `message`; fall back to the raw text. */
async function readDbError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    return (JSON.parse(text) as { message?: string }).message ?? text;
  } catch {
    return text;
  }
}

/**
 * Calls a service-role-only database function. Messages starting with
 * "invalid:" (raised by submit_signup_request's validation) become a
 * SignupInputError so the endpoint can answer 400 instead of 500.
 */
export async function serviceRpc<T>(env: BotApiEnv, fn: string, args: Record<string, unknown>): Promise<T> {
  if (!env.url || !env.serviceKey) {
    throw new Error('Supabase URL or SUPABASE_SERVICE_ROLE_KEY is not configured');
  }
  const res = await fetch(`${env.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: env.serviceKey,
      Authorization: `Bearer ${env.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    const message = await readDbError(res);
    if (message.startsWith('invalid:')) throw new SignupInputError(message.slice('invalid:'.length).trim());
    throw new Error(`Supabase rpc error ${res.status} on ${fn}: ${message}`);
  }
  return (await res.json()) as T;
}

/** A number someone else holds; `number_text` is the form this sign-up asked for. */
export interface TakenNumber {
  number: number;
  number_text?: string;
  holder: string;
}

export type SubmitSignupResult =
  | {
      status: 'pending';
      request_id: string;
      assigned_number: number;
      assigned_number_text?: string;
      taken: TakenNumber[];
      replaced_previous: boolean;
    }
  | { status: 'all_taken'; taken: TakenNumber[] };

/**
 * One entry of the bot's `numbers`: digits in quotes keep their zeroes, a JSON number is plain. Null when it isn't a
 * whole number or is padded past 3 digits; a number above 999 is left for the database to refuse.
 */
export function readBotNumber(raw: unknown): CarNumber | null {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) ? { number: raw, text: String(raw) } : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!/^\d{1,15}$/.test(text)) return null;
  return text.length > 3 && Number(text) <= 999 ? null : { number: Number(text), text };
}

export interface PendingRejection {
  request_id: string;
  discord_user_id: string;
  name: string;
  reason: string;
}

/** JSON response with no caching — these endpoints must never hit the edge cache. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// --- Admin side --------------------------------------------------------------

/**
 * One row of the sign-up queue: a Discord /atcsignup request, or a website request from an account's linking
 * page (U2 driver-linking). Website rows have no Discord fields; their requester is a profile, whose display
 * name is joined in for the admin page (null once the account is deleted).
 */
export interface SignupRequest {
  id: string;
  source: 'discord' | 'website';
  discord_user_id: string | null;
  discord_username: string | null;
  requester_profile_id: string | null;
  requester_display_name: string | null;
  name: string;
  iracing_cust_id: number | null;
  requested_numbers: number[];
  /** `requested_numbers` as typed, in the same order. */
  requested_number_texts?: string[] | null;
  /** `cancelled` only for website rows: the requester linked an existing driver or deleted the account. */
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reason: string | null;
  driver_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  notified_at: string | null;
  created_at: string;
}

type SignupRequestRow = Omit<SignupRequest, 'requester_display_name' | 'source'> & {
  source?: SignupRequest['source'];
  requester?: { display_name: string | null } | null;
};

const SIGNUP_SELECT = encodeURIComponent('*,requester:profiles!requester_profile_id(display_name)');

/** Flattens the embedded requester; rows from before the website source default to Discord. */
export function toSignupRequest({ requester, ...row }: SignupRequestRow): SignupRequest {
  return {
    ...row,
    source: row.source ?? 'discord',
    requester_display_name: requester?.display_name ?? null,
  };
}

/** Pending requests (oldest first) plus the most recent decided ones. */
export async function getSignupRequests(
  env: SupabaseEnv,
  accessToken: string,
  recentDecidedLimit = 25,
): Promise<{ pending: SignupRequest[]; decided: SignupRequest[] }> {
  const [pending, decided] = await Promise.all([
    restGetAuthed<SignupRequestRow[]>(
      env,
      accessToken,
      `signup_requests?select=${SIGNUP_SELECT}&status=eq.pending&order=created_at.asc`,
    ),
    restGetAuthed<SignupRequestRow[]>(
      env,
      accessToken,
      `signup_requests?select=${SIGNUP_SELECT}&status=neq.pending&order=decided_at.desc&limit=${recentDecidedLimit}`,
    ),
  ]);
  return { pending: pending.map(toSignupRequest), decided: decided.map(toSignupRequest) };
}

/** A request's number choices in order, each as typed (the plain number when the text is missing). */
export function requestedCars(
  r: Pick<SignupRequest, 'requested_numbers' | 'requested_number_texts'>,
): CarNumber[] {
  return r.requested_numbers.map((number, i) => ({
    number,
    text: r.requested_number_texts?.[i] ?? String(number),
  }));
}

/** How Admin > Sign-ups names a request's origin: "Website" or the Discord username (or id). */
export function signupSourceLabel(
  r: Pick<SignupRequest, 'source' | 'discord_username' | 'discord_user_id'>,
): string {
  return r.source === 'website' ? 'Website' : (r.discord_username ?? r.discord_user_id ?? 'Discord');
}

async function adminRpc<T>(
  env: SupabaseEnv,
  accessToken: string,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`${env.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  // The database's own messages ("None of the requested numbers is free any
  // more — reject this sign-up instead") are written to be shown to the admin.
  if (!res.ok) throw new Error(await readDbError(res));
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export function approveSignupRequest(
  env: SupabaseEnv,
  accessToken: string,
  input: {
    request_id: string;
    name: string;
    iracing_cust_id: number | null;
    class_id: number;
    driver_id: string | null;
  },
): Promise<{ driver_id: string; driver_name: string; car_number: number; car_number_text?: string }> {
  return adminRpc(env, accessToken, 'approve_signup_request', {
    p_request_id: input.request_id,
    p_name: input.name,
    p_iracing_cust_id: input.iracing_cust_id,
    p_class_id: input.class_id,
    p_driver_id: input.driver_id,
  });
}

export function rejectSignupRequest(
  env: SupabaseEnv,
  accessToken: string,
  requestId: string,
  reason: string,
): Promise<void> {
  return adminRpc(env, accessToken, 'reject_signup_request', { p_request_id: requestId, p_reason: reason });
}

/** The roster fields Admin > Sign-ups needs for returning-driver matching and number checks. */
export interface SignupRosterDriver {
  id: string;
  name: string;
  car_number: number | null;
  car_number_text?: string | null;
  iracing_cust_id: number | null;
  class_id: number;
  driver_statuses: { name: string } | null;
}

export function getSignupRoster(env: SupabaseEnv): Promise<SignupRosterDriver[]> {
  const select = 'id,name,car_number,car_number_text,iracing_cust_id,class_id,driver_statuses(name)';
  // restGetAll pages past PostgREST's 1000-row cap, so a big roster can't
  // silently hide a number holder or a returning driver.
  return restGetAll<SignupRosterDriver>(
    env,
    `drivers?select=${encodeURIComponent(select)}&is_ai=eq.false&order=id.asc`,
  );
}

/**
 * Who blocks `number` for someone else — mirrors the database's
 * car_number_holder() (0098): any driver holding it whose status isn't
 * Inactive, other than `excludeDriverId`. Only a preview for the admin page;
 * approval re-checks in the database.
 */
export function numberHolder(
  roster: SignupRosterDriver[],
  number: number,
  excludeDriverId: string | null = null,
) {
  return (
    roster.find(
      (d) => d.car_number === number && d.driver_statuses?.name !== 'Inactive' && d.id !== excludeDriverId,
    ) ?? null
  );
}

/**
 * Likely existing roster entries for a sign-up: same iRacing ID, or the same
 * name (ignoring case) when either side has no iRacing ID. Two different IDs
 * mean two different people, even with the same name. Mirrors the "same
 * person" test in submit_signup_request() (0098).
 */
export function returningCandidates(
  roster: SignupRosterDriver[],
  request: Pick<SignupRequest, 'name' | 'iracing_cust_id'>,
) {
  const name = request.name.trim().toLowerCase();
  return roster.filter(
    (d) =>
      (request.iracing_cust_id !== null && d.iracing_cust_id === request.iracing_cust_id) ||
      (d.name.trim().toLowerCase() === name &&
        (request.iracing_cust_id === null || d.iracing_cust_id === null)),
  );
}

/** Preset rejection reasons offered on Admin > Sign-ups (a custom one can be typed instead). */
export const SIGNUP_REJECTION_REASONS = [
  'Your number choices are no longer available. Please sign up again with different numbers.',
  'Duplicate sign-up — you already have a sign-up being processed.',
  'We could not verify your iRacing account. Please contact an admin.',
];
