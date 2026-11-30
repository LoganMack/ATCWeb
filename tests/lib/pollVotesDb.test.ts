/**
 * Poll voting data access (src/lib/db/pollVotes.ts, src/lib/polls/notifyRun.ts; poll voting BR3-BR7): the
 * RPC names and argument shapes, the caller's token or the anon key, the voter token sent only when logged
 * out, every refusal mapped to its message, null results, and the scheduled notification run never throwing.
 * PostgREST is stubbed through fetch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POLL_VOTE_UNKNOWN_ERROR,
  PollVoteError,
  castPollVote,
  getMyPollResponse,
  getPollCard,
  getPollDriverChoices,
  getPollResults,
  pollVoteErrorMessage,
  pollVoteErrorSection,
} from '../../src/lib/db/pollVotes';
import { runOpenPollNotifications } from '../../src/lib/polls/notifyRun';

const env = { url: 'https://project.supabase.co', anonKey: 'anon-key' };
const TOKEN = 'user-token';
const VOTER = 'A'.repeat(43);
const POLL_ID = '11111111-2222-4333-8444-555555555555';

const respond = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const raised = (message: string) => respond({ code: 'P0001', message, details: null, hint: null }, 400);

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const r of responses) fetchMock.mockResolvedValueOnce(r);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const call = (fetchMock: ReturnType<typeof vi.fn>, i = 0) => {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit];
  return {
    path: new URL(url).pathname,
    auth: (init.headers as Record<string, string>).Authorization,
    body: JSON.parse(String(init.body)) as Record<string, unknown>,
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('castPollVote', () => {
  it('votes as the signed-in user and never sends a voter token for them', async () => {
    const fetchMock = stubFetch(respond({ response_id: 'r-1' }));
    const id = await castPollVote(env, TOKEN, { pollId: POLL_ID, answers: { s: 'o' }, voterToken: VOTER });
    expect(id).toBe('r-1');
    expect(call(fetchMock)).toEqual({
      path: '/rest/v1/rpc/cast_poll_vote',
      auth: `Bearer ${TOKEN}`,
      body: { p_poll_id: POLL_ID, p_answers: { s: 'o' }, p_driver_id: null, p_voter_token: null },
    });
  });

  it('votes logged out with the anon key, the voter token and the driver pick', async () => {
    const fetchMock = stubFetch(respond({ response_id: 'r-2' }));
    await castPollVote(env, null, { pollId: POLL_ID, answers: {}, driverId: 'd-1', voterToken: VOTER });
    const { auth, body } = call(fetchMock);
    expect(auth).toBe('Bearer anon-key');
    expect(body.p_voter_token).toBe(VOTER);
    expect(body.p_driver_id).toBe('d-1');
  });

  it('maps every refusal to its message and keeps the code', async () => {
    const cases: [string, string][] = [
      ['poll_not_open', 'This poll is not open for voting.'],
      ['poll_closed', 'Voting on this poll has closed.'],
      ['driver_required', 'Pick which driver you are.'],
      ['driver_invalid', 'That driver cannot be chosen. Pick another one.'],
      ['driver_already_voted', 'That driver has already voted in this poll.'],
      ['vote_conflict', 'Your vote clashed with another one. Try again.'],
      ['answers_too_large', 'Your answers are too long to send. Shorten them and try again.'],
      ['voter_token_required', 'Your browser did not keep its voting cookie. Allow cookies for this site and try again.'],
      ['missing:section.2', 'Question 2: answer this question to submit.'],
      ['invalid:section.4', 'Question 4: this answer is not valid.'],
      ['invalid:answers:section', 'This poll has changed since you opened it. Reload the page and vote again.'],
    ];
    for (const [code, message] of cases) {
      stubFetch(raised(code));
      const err = (await castPollVote(env, TOKEN, { pollId: POLL_ID, answers: {} }).catch((e: unknown) => e)) as PollVoteError;
      expect(err).toBeInstanceOf(PollVoteError);
      expect([err.code, err.message]).toEqual([code, message]);
    }
  });

  it('logs an unknown failure, without throwing anything but a PollVoteError', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(respond('gateway down', 502));
    const err = (await castPollVote(env, TOKEN, { pollId: POLL_ID, answers: {} }).catch((e: unknown) => e)) as PollVoteError;
    expect([err.code, err.message]).toEqual(['http_502', POLL_VOTE_UNKNOWN_ERROR]);
    expect(log).toHaveBeenCalled();
  });

  it('treats a missing response id as a failure', async () => {
    stubFetch(respond('null'));
    await expect(castPollVote(env, TOKEN, { pollId: POLL_ID, answers: {} })).rejects.toBeInstanceOf(PollVoteError);
  });
});

describe('the reads', () => {
  it('reads the own response by token when logged out, and skips the call with neither token', async () => {
    const fetchMock = stubFetch(respond('null'));
    expect(await getMyPollResponse(env, null, POLL_ID, VOTER)).toBeNull();
    expect(call(fetchMock).body).toEqual({ p_poll_id: POLL_ID, p_voter_token: VOTER });
    expect(await getMyPollResponse(env, null, POLL_ID, null)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the driver lists by purpose and turns null into an empty list', async () => {
    const fetchMock = stubFetch(respond([{ id: 'd', number: 7, name: 'Ann' }]), respond('null'));
    expect(await getPollDriverChoices(env, POLL_ID, 'verify')).toEqual([{ id: 'd', number: 7, name: 'Ann' }]);
    expect(call(fetchMock).body).toEqual({ p_poll_id: POLL_ID, p_purpose: 'verify' });
    expect(await getPollDriverChoices(env, POLL_ID, 'select')).toEqual([]);
  });

  it('asks for the card with the voter token only when logged out', async () => {
    const fetchMock = stubFetch(respond('null'), respond({ id: POLL_ID, title: 'T', description: null, closes_at: null }));
    expect(await getPollCard(env, null, VOTER)).toBeNull();
    expect(call(fetchMock, 0).body).toEqual({ p_voter_token: VOTER });
    expect((await getPollCard(env, TOKEN, VOTER))?.id).toBe(POLL_ID);
    expect(call(fetchMock, 1)).toMatchObject({ path: '/rest/v1/rpc/poll_card', auth: `Bearer ${TOKEN}`, body: { p_voter_token: null } });
  });

  it('pages the results with the admin token and maps a refusal', async () => {
    const fetchMock = stubFetch(respond({ total: 0, sections: [], responses: [] }), raised('not_allowed'));
    await getPollResults(env, TOKEN, POLL_ID, 50);
    expect(call(fetchMock).body).toEqual({ p_poll_id: POLL_ID, p_offset: 50, p_limit: 25 });
    await expect(getPollResults(env, TOKEN, POLL_ID, -3)).rejects.toThrow('Only a full admin can see poll results.');
    expect(call(fetchMock, 1).body.p_offset).toBe(0);
  });
});

describe('error helpers', () => {
  it('points a section code at its question', () => {
    expect(pollVoteErrorSection('missing:section.3')).toBe(3);
    expect(pollVoteErrorSection('driver_required')).toBeNull();
    expect(pollVoteErrorMessage('who-knows')).toBe(POLL_VOTE_UNKNOWN_ERROR);
  });
});

describe('runOpenPollNotifications (BR6.1, NFR5)', () => {
  it('calls notify_open_polls and reports what it created', async () => {
    const rpc = vi.fn(async () => 3);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runOpenPollNotifications({}, { rpc } as never)).toEqual({ status: 'ok', created: 3 });
    expect(rpc).toHaveBeenCalledWith('notify_open_polls');
  });

  it('never throws: a failure is logged and returned', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rpc = vi.fn(async () => {
      throw new Error('Supabase rpc error 500 on notify_open_polls: boom');
    });
    const result = await runOpenPollNotifications({}, { rpc } as never);
    expect(result.status).toBe('failed');
    expect(result.error).toContain('boom');
    expect(log).toHaveBeenCalled();
  });

  it('fails cleanly without the service role key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await runOpenPollNotifications({})).status).toBe('failed');
  });
});
