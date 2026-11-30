/**
 * Poll voting data access (20261130120000_poll_voting.sql). The vote tables have no policies or grants, so
 * every read and write is one SECURITY DEFINER function, called as the signed-in user (their token) or, logged
 * out, with the anon key plus the browser's voter token. Their stable error codes are mapped here to the text
 * the pages show.
 */
import type { SupabaseEnv } from './client';
import type { DriverChoice, MyPollResponse, PollCard, PollResults, VoteAnswer } from '../polls/types';

/** A refused or failed poll-vote call, with the database's code and the message to show. */
export class PollVoteError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PollVoteError';
    this.code = code;
  }
}

export const POLL_VOTE_ERROR_MESSAGES: Record<string, string> = {
  poll_not_open: 'This poll is not open for voting.',
  poll_closed: 'Voting on this poll has closed.',
  voter_token_required: 'Your browser did not keep its voting cookie. Allow cookies for this site and try again.',
  driver_required: 'Pick which driver you are.',
  driver_invalid: 'That driver cannot be chosen. Pick another one.',
  driver_already_voted: 'That driver has already voted in this poll.',
  vote_conflict: 'Your vote clashed with another one. Try again.',
  answers_too_large: 'Your answers are too long to send. Shorten them and try again.',
  'invalid:answers:format': 'This poll has changed since you opened it. Reload the page and vote again.',
  'invalid:answers:section': 'This poll has changed since you opened it. Reload the page and vote again.',
  not_allowed: 'Only a full admin can see poll results.',
  not_found: 'That poll no longer exists.',
};

export const POLL_VOTE_UNKNOWN_ERROR = 'Something went wrong. Your vote was not recorded.';

/** The text for a code such as `driver_required` or `missing:section.2`. */
export function pollVoteErrorMessage(code: string): string {
  if (POLL_VOTE_ERROR_MESSAGES[code]) return POLL_VOTE_ERROR_MESSAGES[code];
  const section = /^(missing|invalid):section\.(\d+)$/.exec(code);
  if (section) {
    return section[1] === 'missing'
      ? `Question ${section[2]}: answer this question to submit.`
      : `Question ${section[2]}: this answer is not valid.`;
  }
  return POLL_VOTE_UNKNOWN_ERROR;
}

/** The 1-based question a code points at (`missing:section.2` is 2), or null. */
export function pollVoteErrorSection(code: string): number | null {
  const match = /^(?:missing|invalid):section\.(\d+)$/.exec(code);
  return match ? Number(match[1]) : null;
}

async function errorCode(res: Response): Promise<{ code: string; text: string }> {
  const text = await res.text().catch(() => '');
  try {
    return { code: String((JSON.parse(text) as { message?: unknown }).message ?? ''), text };
  } catch {
    return { code: '', text };
  }
}

/**
 * Calls one voting function as `accessToken`'s user, or with the anon key when there is none. A refusal
 * becomes a PollVoteError with its mapped message; an unknown failure is logged without the body's secrets.
 */
async function callVoteRpc<T>(
  env: SupabaseEnv,
  accessToken: string | null | undefined,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  if (!env.url || !env.anonKey) throw new PollVoteError('not_configured', POLL_VOTE_UNKNOWN_ERROR);
  const res = await fetch(`${env.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${accessToken || env.anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    const { code, text } = await errorCode(res);
    const message = pollVoteErrorMessage(code);
    if (message === POLL_VOTE_UNKNOWN_ERROR) {
      console.error(`Poll function ${name} failed (${res.status}):`, text.slice(0, 300));
    }
    throw new PollVoteError(code || `http_${res.status}`, message);
  }
  const body = await res.text();
  return (body ? JSON.parse(body) : null) as T;
}

export interface CastPollVoteInput {
  pollId: string;
  answers: Record<string, VoteAnswer>;
  /** The "Which driver are you?" pick, sent only when the poll asks for one. */
  driverId?: string | null;
  /** The logged-out browser's token; never sent for a signed-in caller. */
  voterToken?: string | null;
}

/** Records or replaces the caller's response (BR3.1-BR4.5) and returns its id. */
export async function castPollVote(
  env: SupabaseEnv,
  accessToken: string | null | undefined,
  input: CastPollVoteInput,
): Promise<string> {
  const result = await callVoteRpc<{ response_id?: string } | null>(env, accessToken, 'cast_poll_vote', {
    p_poll_id: input.pollId,
    p_answers: input.answers,
    p_driver_id: input.driverId || null,
    p_voter_token: accessToken ? null : input.voterToken || null,
  });
  if (!result?.response_id) throw new PollVoteError('no_response', POLL_VOTE_UNKNOWN_ERROR);
  return result.response_id;
}

/** The caller's own response to a posted poll, or null (BR5.3). */
export function getMyPollResponse(
  env: SupabaseEnv,
  accessToken: string | null | undefined,
  pollId: string,
  voterToken?: string | null,
): Promise<MyPollResponse | null> {
  if (!accessToken && !voterToken) return Promise.resolve(null);
  return callVoteRpc<MyPollResponse | null>(env, accessToken, 'my_poll_response', {
    p_poll_id: pollId,
    p_voter_token: accessToken ? null : voterToken,
  });
}

/** A Driver Select list (`select`) or the "Which driver are you?" list (`verify`); empty unless open (BR5.4). */
export async function getPollDriverChoices(
  env: SupabaseEnv,
  pollId: string,
  purpose: 'select' | 'verify',
): Promise<DriverChoice[]> {
  const rows = await callVoteRpc<DriverChoice[] | null>(env, null, 'poll_driver_choices', {
    p_poll_id: pollId,
    p_purpose: purpose,
  });
  return Array.isArray(rows) ? rows : [];
}

/** The homepage card for this caller, or null when every open poll has their vote (BR7.2). */
export function getPollCard(
  env: SupabaseEnv,
  accessToken: string | null | undefined,
  voterToken?: string | null,
): Promise<PollCard | null> {
  return callVoteRpc<PollCard | null>(env, accessToken, 'poll_card', {
    p_voter_token: accessToken ? null : voterToken || null,
  });
}

/** Responses shown per page on the admin results (BR5.5). */
export const POLL_RESULTS_PAGE_SIZE = 25;

/** Totals and one page of responses, newest first, for a full admin (BR5.2, BR5.5). */
export function getPollResults(
  env: SupabaseEnv,
  accessToken: string,
  pollId: string,
  offset = 0,
  limit = POLL_RESULTS_PAGE_SIZE,
): Promise<PollResults> {
  return callVoteRpc<PollResults>(env, accessToken, 'poll_results', {
    p_poll_id: pollId,
    p_offset: Math.max(0, Math.floor(offset)),
    p_limit: limit,
  });
}
