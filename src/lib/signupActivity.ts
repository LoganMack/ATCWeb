/**
 * The admin home's sign-up spike banner (intent 261207-signup-abuse, FR6). Reads public.signup_activity()
 * with the admin's own token; the function checks is_admin() itself and returns counts only, never an
 * address. Never throws: on any error it logs and answers null, and the page shows no banner.
 */
import { AUTH_LIMITS } from './authAttempts';
import { restRpc, withAccessToken, type SupabaseEnv } from './db/client';

export interface SignupActivity {
  /** Accounts created in the last hour. */
  accountsLastHour: number;
  /** Sign-up attempts counted by the hourly limit in the last hour. */
  signupAttemptsLastHour: number;
}

export interface SignupSpikeBanner {
  accountsLastHour: number;
  /** The site-wide hourly sign-up limit has been reached, so new sign-ups are refused for now. */
  paused: boolean;
}

function count(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
}

/** The function's jsonb result, or null when it isn't the expected shape. */
export function parseSignupActivity(raw: unknown): SignupActivity | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const accountsLastHour = count(r.accounts_last_hour);
  const signupAttemptsLastHour = count(r.signup_attempts_last_hour);
  if (accountsLastHour === null || signupAttemptsLastHour === null) return null;
  return { accountsLastHour, signupAttemptsLastHour };
}

/** The banner to show, or null: only when more accounts than the threshold were created in the last hour. */
export function signupSpikeBanner(activity: SignupActivity | null): SignupSpikeBanner | null {
  if (!activity || activity.accountsLastHour <= AUTH_LIMITS.spikeBannerThreshold) return null;
  return {
    accountsLastHour: activity.accountsLastHour,
    paused: activity.signupAttemptsLastHour >= AUTH_LIMITS.signupSitePerHour,
  };
}

export async function getSignupActivity(
  env: SupabaseEnv,
  accessToken: string,
): Promise<SignupActivity | null> {
  try {
    const raw = await restRpc<unknown>(withAccessToken(env, accessToken), 'signup_activity', {});
    const activity = parseSignupActivity(raw);
    if (!activity) console.error('Sign-up activity: unexpected result shape');
    return activity;
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`Failed to load sign-up activity: ${message}`);
    return null;
  }
}
