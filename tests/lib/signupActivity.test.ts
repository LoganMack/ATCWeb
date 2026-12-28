/**
 * The admin home's sign-up spike banner (intent 261207-signup-abuse; FR6, BR6.1, BR6.2): when it shows, when
 * it adds the "paused" line, and that a failed read means no banner. PostgREST is stubbed through fetch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSignupActivity, parseSignupActivity, signupSpikeBanner } from '../../src/lib/signupActivity';

const env = { url: 'https://project.example.test', anonKey: 'anon-key' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('signupSpikeBanner', () => {
  it('shows only above 10 accounts in the last hour', () => {
    expect(signupSpikeBanner({ accountsLastHour: 10, signupAttemptsLastHour: 25 })).toBeNull();
    expect(signupSpikeBanner({ accountsLastHour: 11, signupAttemptsLastHour: 5 })).toEqual({
      accountsLastHour: 11,
      paused: false,
    });
    expect(signupSpikeBanner(null)).toBeNull();
  });

  it('says sign-ups are paused once the site-wide hourly limit of 20 is reached', () => {
    expect(signupSpikeBanner({ accountsLastHour: 15, signupAttemptsLastHour: 19 })?.paused).toBe(false);
    expect(signupSpikeBanner({ accountsLastHour: 15, signupAttemptsLastHour: 20 })?.paused).toBe(true);
  });
});

describe('getSignupActivity', () => {
  it("reads signup_activity with the admin's token", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ accounts_last_hour: 12, signup_attempts_last_hour: 20 })),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await getSignupActivity(env, 'admin-token')).toEqual({
      accountsLastHour: 12,
      signupAttemptsLastHour: 20,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://project.example.test/rest/v1/rpc/signup_activity');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer admin-token');
  });

  it('answers null, so no banner, on an error or a malformed answer, and logs it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"message":"NOT_ADMIN"}', { status: 403 })),
    );
    expect(await getSignupActivity(env, 'token')).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ accounts_last_hour: 'many' }))),
    );
    expect(await getSignupActivity(env, 'token')).toBeNull();
    expect(error).toHaveBeenCalledTimes(2);
    expect(parseSignupActivity([1, 2])).toBeNull();
  });
});
