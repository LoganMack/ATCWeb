/**
 * The scheduled account hygiene run (intent 261207-signup-abuse, BR3): the Worker's 15-minute cron calls
 * public.run_auth_hygiene() with the service role. The database removes up to 50 sign-ups never confirmed
 * within 7 days (unlinked drivers only, never the Broadcaster) and purges limit attempts older than a day.
 * This calls it and logs counts only, never an address or IP (NFR1). It never throws, so a failure is logged
 * and the other cron runs carry on.
 */
import { createServiceDb, type NotificationEnv, type ServiceDb } from './notifications/db';

/**
 * Accounts removed per run; equal to AUTH_LIMITS.cleanupBatchMax (a test holds them together). Not imported
 * from authAttempts.ts, which reads Astro's locals and env and so stays out of the Worker entry's type check.
 */
export const HYGIENE_BATCH_MAX = 50;

export interface AuthHygieneResult {
  status: 'ok' | 'failed';
  /** Unconfirmed accounts removed by this run. */
  deletedUnconfirmed?: number;
  /** Limit attempts older than 24 hours removed by this run. */
  purgedAttempts?: number;
  error?: string;
}

function count(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export async function runAuthHygiene(
  env: NotificationEnv,
  db?: Pick<ServiceDb, 'rpc'>,
): Promise<AuthHygieneResult> {
  try {
    // Made inside the try: a missing service key is logged like any other failure, never thrown.
    const service = db ?? createServiceDb(env);
    const data = await service.rpc<{ deleted_unconfirmed?: unknown; purged_attempts?: unknown } | null>(
      'run_auth_hygiene',
      { p_max: HYGIENE_BATCH_MAX },
    );
    const deletedUnconfirmed = count(data?.deleted_unconfirmed);
    const purgedAttempts = count(data?.purged_attempts);
    if (deletedUnconfirmed > 0 || purgedAttempts > 0) {
      console.log(
        `auth hygiene: removed ${deletedUnconfirmed} unconfirmed accounts and ${purgedAttempts} old attempts`,
      );
    }
    return { status: 'ok', deletedUnconfirmed, purgedAttempts };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`auth hygiene: the scheduled run failed: ${message}`);
    return { status: 'failed', error: message };
  }
}
