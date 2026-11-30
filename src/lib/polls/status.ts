import type { PollDisplayStatus, PollStatus } from './types';

export const POLL_STATUS_LABELS: Record<PollDisplayStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  posted: 'Posted',
  closed: 'Closed',
};

function reached(at: string | null | undefined, now: Date): boolean {
  if (!at) return false;
  const time = new Date(at).getTime();
  return Number.isFinite(time) && time <= now.getTime();
}

/**
 * Draft; Scheduled for a posted poll before its Voting Open Time (BR7.1); Closed once its closing time has been
 * reached (BR3.4); otherwise Posted, which is open for votes. A posted poll with no open time (only a draft
 * saved before poll voting could be) is treated as open, as before.
 */
export function pollDisplayStatus(
  poll: { status: PollStatus; opens_at?: string | null; closes_at: string | null },
  now: Date,
): PollDisplayStatus {
  if (poll.status !== 'posted') return 'draft';
  if (reached(poll.closes_at, now)) return 'closed';
  const opens = poll.opens_at ? new Date(poll.opens_at).getTime() : NaN;
  if (Number.isFinite(opens) && opens > now.getTime()) return 'scheduled';
  return 'posted';
}

/** True while the poll takes votes (FR2.5): posted, open time reached, closing time not yet. */
export function pollIsOpen(
  poll: { status: PollStatus; opens_at?: string | null; closes_at: string | null },
  now: Date,
): boolean {
  return pollDisplayStatus(poll, now) === 'posted';
}

/** The public page's note under the title when it shows no vote form (BR3.3). */
export function pollPublicNote(status: PollDisplayStatus): string {
  if (status === 'closed') return 'This poll has closed';
  if (status === 'posted') return 'Voting is open';
  return 'Voting opens soon';
}
