/**
 * The hourly sign-up and reset limits (intent 261207-signup-abuse; FR2, BR2.1-BR2.9). Before a page asks
 * Supabase Auth to send an email, it claims an attempt from public.claim_auth_attempt(), which counts and
 * records in one step. The visitor's IP is grouped (IPv6 by /64) and hashed with a key derived from the
 * service-role secret before it leaves the Worker, so the database never sees an address.
 */

// The one page-side reader of SUPABASE_SERVICE_ROLE_KEY for this; the functions it calls are service_role
// only. A check that cannot run lets the request through with one warning naming only the kind (BR2.7):
// the bot check still protects the form, and locking out real members during a database problem is worse.

import { resolveSupabaseEnv } from './db/client';

/** Every limit in one place (FR2.6); the database range-checks them (1..1000). */
export const AUTH_LIMITS = {
  signupPerIpPerHour: 3,
  signupSitePerHour: 20,
  resetPerIpPerHour: 5,
  /** The admin home banner shows when more accounts than this were created in the last hour (FR6.1). */
  spikeBannerThreshold: 10,
  /** Kept in step with public.run_auth_hygiene(), which deletes accounts unconfirmed after this long. */
  unconfirmedMaxAgeDays: 7,
  cleanupBatchMax: 50,
} as const;

export type AttemptKind = 'signup' | 'reset';
export type AttemptReason = 'ok' | 'ip_limit' | 'site_limit';

export interface AttemptDecision {
  allowed: boolean;
  reason: AttemptReason;
  /** Set when the attempt was recorded; passed to releaseAuthAttempt when Supabase refuses the bot check. */
  attemptId?: number;
}

export interface AuthAttemptEnv {
  url: string | undefined;
  serviceKey: string | undefined;
}

export function resolveAuthAttemptEnv(locals: App.Locals): AuthAttemptEnv {
  const runtimeEnv = (locals as { runtime?: { env?: Record<string, string | undefined> } } | undefined)
    ?.runtime?.env;
  return {
    url: resolveSupabaseEnv(locals).url,
    serviceKey: runtimeEnv?.SUPABASE_SERVICE_ROLE_KEY || import.meta.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

// --- IP grouping and hashing (BR2.6) ----------------------------------------------------------------------

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function parseIpv4(text: string): number[] | null {
  const match = IPV4.exec(text);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

/** The eight 16-bit groups of an IPv6 address (an embedded IPv4 tail allowed), or null when it isn't one. */
function parseIpv6(text: string): number[] | null {
  let rest = text;
  const lastColon = rest.lastIndexOf(':');
  // An embedded IPv4 tail (::ffff:192.0.2.1) is rewritten as its two hex groups first.
  if (rest.includes('.', lastColon)) {
    const v4 = parseIpv4(rest.slice(lastColon + 1));
    if (!v4) return null;
    const hex = (hi: number, lo: number) => ((hi << 8) | lo).toString(16);
    rest = `${rest.slice(0, lastColon + 1)}${hex(v4[0], v4[1])}:${hex(v4[2], v4[3])}`;
  }
  const halves = rest.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part: string) => (part === '' ? [] : part.split(':'));
  const head = toGroups(halves[0]);
  const back = halves.length === 2 ? toGroups(halves[1]) : [];
  if (![...head, ...back].every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  const known = head.length + back.length;
  if (halves.length === 1 ? known !== 8 : known > 7) return null;
  const zeros = new Array<number>(8 - known).fill(0);
  return [...head.map((g) => parseInt(g, 16)), ...zeros, ...back.map((g) => parseInt(g, 16))];
}

/**
 * The bucket a visitor counts in: an IPv4 address as given, the IPv4 inside an IPv4-mapped IPv6 address, an
 * IPv6 address's first 64 bits (one home connection usually holds a whole /64), or `unknown` for anything
 * else. Outside Cloudflare (local runs) there is no CF-Connecting-IP, so everyone shares `unknown` there.
 */
export function ipGroup(ip: string | null | undefined): string {
  const text = (ip ?? '').trim().toLowerCase().replace(/%.*$/, '');
  if (!text) return 'unknown';
  const v4 = parseIpv4(text);
  if (v4) return v4.join('.');
  const v6 = text.includes(':') ? parseIpv6(text) : null;
  if (!v6) return 'unknown';
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff) {
    return [v6[6] >> 8, v6[6] & 0xff, v6[7] >> 8, v6[7] & 0xff].join('.');
  }
  return v6
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':');
}

const encoder = new TextEncoder();
const HASH_LABEL = 'auth-attempt-v1';

async function hmac(keyBytes: ArrayBuffer | Uint8Array<ArrayBuffer>, message: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return crypto.subtle.sign('HMAC', key, encoder.encode(message));
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * HMAC-SHA-256 of the group, keyed with HMAC(service key, "auth-attempt-v1"), as 64 hex characters. The
 * derived key means the stored hashes can't be reversed by trying every IPv4 address without the secret.
 */
export async function hashIpGroup(group: string, serviceKey: string): Promise<string> {
  const derived = await hmac(encoder.encode(serviceKey), HASH_LABEL);
  return toHex(await hmac(derived, group));
}

// --- The check and the release (BR2.1-BR2.5, BR2.7) -----------------------------------------------------

function limitsFor(kind: AttemptKind): { p_ip_limit: number; p_site_limit: number | null } {
  return kind === 'signup'
    ? { p_ip_limit: AUTH_LIMITS.signupPerIpPerHour, p_site_limit: AUTH_LIMITS.signupSitePerHour }
    : { p_ip_limit: AUTH_LIMITS.resetPerIpPerHour, p_site_limit: null };
}

function serviceHeaders(serviceKey: string) {
  return { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
}

/** The database's answer as a decision, or null when it isn't the shape claim_auth_attempt returns. */
export function parseDecision(data: unknown): AttemptDecision | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const { allowed, reason, attempt_id: attemptId } = data as Record<string, unknown>;
  if (typeof allowed !== 'boolean') return null;
  if (reason !== 'ok' && reason !== 'ip_limit' && reason !== 'site_limit') return null;
  if (allowed !== (reason === 'ok')) return null;
  if (!allowed) return { allowed, reason };
  if (typeof attemptId !== 'number' || !Number.isSafeInteger(attemptId)) return null;
  return { allowed, reason, attemptId };
}

/**
 * Asks the database whether this visitor may send one more email of this kind, recording the attempt when
 * allowed. Never throws: a missing key, a failed call or a malformed answer allow the request with one
 * warning that names only the kind (BR2.7).
 */
export async function claimAuthAttempt(
  env: AuthAttemptEnv,
  request: Request,
  kind: AttemptKind,
): Promise<AttemptDecision> {
  try {
    if (!env.url || !env.serviceKey) throw new Error('not configured');
    const ipHash = await hashIpGroup(ipGroup(request.headers.get('CF-Connecting-IP')), env.serviceKey);
    const res = await fetch(`${env.url}/rest/v1/rpc/claim_auth_attempt`, {
      method: 'POST',
      headers: serviceHeaders(env.serviceKey),
      body: JSON.stringify({ p_kind: kind, p_ip_hash: ipHash, ...limitsFor(kind) }),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const decision = parseDecision(await res.json());
    if (!decision) throw new Error('malformed answer');
    return decision;
  } catch {
    console.warn(`auth limit check failed: ${kind}`);
    return { allowed: true, reason: 'ok' };
  }
}

/**
 * Removes an attempt Supabase refused because the bot check failed, so it stops counting (BR2.5). Without an
 * id (the check failed open) there is nothing to release. A failure is logged and ignored.
 */
export async function releaseAuthAttempt(env: AuthAttemptEnv, attemptId: number | undefined): Promise<void> {
  if (attemptId === undefined) return;
  try {
    if (!env.url || !env.serviceKey) throw new Error('not configured');
    const res = await fetch(`${env.url}/rest/v1/rpc/release_auth_attempt`, {
      method: 'POST',
      headers: serviceHeaders(env.serviceKey),
      body: JSON.stringify({ p_attempt_id: attemptId }),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
  } catch (err) {
    console.error('auth attempt release failed:', err instanceof Error ? err.message : 'unknown');
  }
}
