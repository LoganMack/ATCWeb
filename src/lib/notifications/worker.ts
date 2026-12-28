/**
 * The Worker's two handlers (ADR-006, BR10.16), built around the Astro handler so src/worker/entry.ts stays
 * three lines and this stays testable without a build: `fetch` passes the request on to Astro unchanged, and
 * `scheduled` runs the notifications under waitUntil and returns that run, so its failure fails the cron. The
 * same cron runs the poll-open catch-up (poll voting BR6.1), started first, and the Series iRating catch-up
 * (BR2.6) and the unconfirmed-account cleanup (sign-up abuse BR3), each under its own waitUntil, so one
 * failing never stops another.
 */
import { runAuthHygiene } from '../authHygiene';
import { runOpenPollNotifications } from '../polls/notifyRun';
import { runPendingRatings } from '../rating/serviceRun';
import type { NotificationEnv } from './db';
import type { ExecutionContext, ScheduledController } from './workerTypes';

export interface FetchHandler<Env> {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>;
}

export interface WorkerHandlers<Env> {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>;
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<unknown>;
}

/** Starts a side run and catches it here, so neither a throw nor a rejection can reach the notifications run. */
function sideRun<Env>(label: string, run: (env: Env) => Promise<unknown>, env: Env): Promise<unknown> {
  try {
    return Promise.resolve(run(env)).catch((err) =>
      console.error(`${label}: the scheduled run failed:`, err),
    );
  } catch (err) {
    console.error(`${label}: the scheduled run failed:`, err);
    return Promise.resolve();
  }
}

export function createWorker<Env extends NotificationEnv>(
  astro: FetchHandler<Env>,
  runNotifications: (env: Env) => Promise<unknown>,
  runRatings: (env: Env) => Promise<unknown> = runPendingRatings,
  runPollNotifications: (env: Env) => Promise<unknown> = runOpenPollNotifications,
  runHygiene: (env: Env) => Promise<unknown> = runAuthHygiene,
): WorkerHandlers<Env> {
  return {
    fetch(request, env, ctx) {
      return astro.fetch(request, env, ctx);
    },
    scheduled(_controller, env, ctx) {
      const polls = sideRun('poll notifications', runPollNotifications, env);
      const ratings = sideRun('series ratings', runRatings, env);
      const hygiene = sideRun('auth hygiene', runHygiene, env);
      const run = runNotifications(env);
      ctx.waitUntil(run);
      ctx.waitUntil(ratings);
      ctx.waitUntil(polls);
      ctx.waitUntil(hygiene);
      return run;
    },
  };
}
