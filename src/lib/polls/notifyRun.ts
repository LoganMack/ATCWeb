/**
 * The scheduled poll-open notification catch-up (BR6.1, NFR5): the Worker's 15-minute cron calls
 * public.notify_open_polls() with the service role, which adds the missing kind 7 rows for every open poll.
 * The database does the work; this calls it and logs the outcome. It never throws, so a failure is logged and
 * the email run carries on. It runs beside runNotifications, not inside it, so that run's budget of at most
 * 8 RPCs is unchanged.
 */
import { createServiceDb, type NotificationEnv, type ServiceDb } from '../notifications/db';

export interface PollNotifyResult {
  status: 'ok' | 'failed';
  /** Kind 7 rows created by this run. */
  created?: number;
  error?: string;
}

export async function runOpenPollNotifications(
  env: NotificationEnv,
  db?: Pick<ServiceDb, 'rpc'>,
): Promise<PollNotifyResult> {
  try {
    // Made inside the try: a missing service key is logged like any other failure, never thrown.
    const service = db ?? createServiceDb(env);
    const created = Number((await service.rpc<number | null>('notify_open_polls')) ?? 0);
    if (created > 0) console.log(`poll notifications: created ${created} poll-open notifications`);
    return { status: 'ok', created };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 300);
    console.error(`poll notifications: the scheduled run failed: ${message}`);
    return { status: 'failed', error: message };
  }
}
