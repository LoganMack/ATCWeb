/**
 * Service-role RPC client for the scheduled notifications run. SUPABASE_SERVICE_ROLE_KEY is read only here,
 * in src/lib/signups.ts (the bot API) and in src/lib/authAttempts.ts (the sign-up and reset limits); page
 * requests never use this client.
 */

/** The Worker env the run reads: wrangler.jsonc vars plus the two Cloudflare secrets. */
export interface NotificationEnv {
  PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_DAILY_CAP?: string;
  EMAIL_BATCH_SIZE?: string;
  SITE_URL?: string;
}

/** The database functions the run may call; each is executable by service_role only. */
export type NotificationRpc =
  | 'notifications_enqueue_reminders'
  | 'notifications_drop_expired'
  | 'notifications_take_stale_batch'
  | 'notifications_claim_batch'
  | 'notifications_store_rendered'
  | 'notifications_mark_batch'
  | 'notifications_record_run';

/** The Series iRating catch-up the same cron runs (src/lib/rating/serviceRun.ts); service_role only too. */
export type RatingRpc = 'rating_process_pending';

/** The poll-open notification catch-up the same cron runs (src/lib/polls/notifyRun.ts); service_role only. */
export type PollRpc = 'notify_open_polls';

/** The unconfirmed-account cleanup the same cron runs (src/lib/authHygiene.ts); service_role only. */
export type AuthHygieneRpc = 'run_auth_hygiene';

/** Every database function the service client may call. */
export type ServiceRpc = NotificationRpc | RatingRpc | PollRpc | AuthHygieneRpc;

/** The table reads the run may make (a PostgREST path with its query string). */
export type NotificationSelect = 'email_templates?select=kind,subject,lead,link_text';

export interface ServiceDb {
  rpc<T>(fn: ServiceRpc, args?: Record<string, unknown>): Promise<T>;
  select<T>(path: NotificationSelect): Promise<T>;
}

/** PostgREST error bodies are JSON with a `message`; kept short so a log line stays one line. */
async function readDbError(res: Response): Promise<string> {
  const text = await res.text();
  let message = text;
  try {
    message = (JSON.parse(text) as { message?: string }).message ?? text;
  } catch {
    // Not JSON: keep the raw text.
  }
  return message.replace(/\s+/g, ' ').slice(0, 200);
}

/** Missing configuration fails each call rather than the run, so every step still logs its own failure. */
export function createServiceDb(env: NotificationEnv): ServiceDb {
  const url = env.PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return {
    async rpc<T>(fn: ServiceRpc, args: Record<string, unknown> = {}): Promise<T> {
      if (!url || !key) throw new Error('PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured');
      const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (!res.ok) throw new Error(`Supabase rpc error ${res.status} on ${fn}: ${await readDbError(res)}`);
      const text = await res.text();
      return (text ? JSON.parse(text) : null) as T;
    },
    async select<T>(path: NotificationSelect): Promise<T> {
      if (!url || !key) throw new Error('PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured');
      const res = await fetch(`${url}/rest/v1/${path}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      const table = path.split('?')[0];
      if (!res.ok)
        throw new Error(`Supabase read error ${res.status} on ${table}: ${await readDbError(res)}`);
      return (await res.json()) as T;
    },
  };
}
