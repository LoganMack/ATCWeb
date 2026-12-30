/**
 * The sign-up, sign-in and forgot-password decisions (intent 261207-signup-abuse; WF1-WF3, BR1.2, BR2.5,
 * BR2.7, BR2.8, BR3.1, BR3.2): the honeypot, the missing token, the limit refusals and their messages, the
 * neutral answer whether or not the address has an account, release on a failed bot check, the attempt kept
 * on other failures, and failing open. GoTrue and PostgREST are stubbed through fetch; example.test addresses
 * and documentation IP ranges only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_CHECK_MESSAGE } from '../../src/lib/auth';
import {
  IP_LIMIT_MESSAGE,
  LOGIN_FAILED_MESSAGE,
  RESET_FAILED_MESSAGE,
  SIGNUP_FAILED_MESSAGE,
  SITE_LIMIT_MESSAGE,
  readSignupForm,
  runForgotPassword,
  runLogin,
  runSignup,
  type AuthFormDeps,
  type SignupForm,
} from '../../src/lib/authForms';
import { requestedCars } from '../../src/lib/signups';
import { POST } from '../../src/pages/api/bot/signups/index';

const EMAIL = 'new.driver@example.test';
const PASSWORD = 'correct-horse-battery';
const REDIRECT = 'https://site.example.test/login';

const deps = (overrides: Partial<AuthFormDeps> = {}): AuthFormDeps => ({
  supabase: { url: 'https://project.example.test', anonKey: 'anon-key' },
  attempts: { url: 'https://project.example.test', serviceKey: 'service-key-for-tests' },
  request: new Request('https://site.example.test/signup', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': '192.0.2.10' },
  }),
  siteKey: 'site-key',
  ...overrides,
});

const form = (overrides: Partial<SignupForm> = {}): SignupForm => ({
  email: EMAIL,
  password: PASSWORD,
  confirmPassword: PASSWORD,
  displayName: 'New Driver',
  honeypot: '',
  token: 'turnstile-token',
  ...overrides,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const allowed = (id = 7) => json({ allowed: true, reason: 'ok', attempt_id: id });

interface Call {
  url: string;
  body: string;
}

/** Routes fetch by path; an unrouted path fails the test. */
function stubFetch(routes: Record<string, () => Response | Promise<Response>>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({ url, body: String(init.body ?? '') });
      const key = Object.keys(routes).find((path) => new URL(url).pathname.endsWith(path));
      if (!key) throw new Error(`unexpected fetch ${url}`);
      return routes[key]();
    }),
  );
  return calls;
}

const called = (calls: Call[], path: string) => calls.filter((c) => new URL(c.url).pathname.endsWith(path));

let logs: () => string;

beforeEach(() => {
  const spies = (['error', 'warn', 'info', 'log'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  logs = () => spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join(' ');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('readSignupForm', () => {
  it('reads the fields, the honeypot and the bot-check token', () => {
    const data = new FormData();
    data.set('email', `  ${EMAIL} `);
    data.set('password', PASSWORD);
    data.set('confirm_password', PASSWORD);
    data.set('display_name', 'Name\u0007 Here');
    data.set('website', 'http://spam.example.test');
    data.set('cf-turnstile-response', ' token ');
    expect(readSignupForm(data)).toEqual({
      email: EMAIL,
      password: PASSWORD,
      confirmPassword: PASSWORD,
      displayName: 'Name Here',
      honeypot: 'http://spam.example.test',
      token: 'token',
    });
  });
});

describe('runSignup (WF1)', () => {
  it('answers a filled honeypot with the neutral screen and calls nothing', async () => {
    const calls = stubFetch({});
    expect(await runSignup(form({ honeypot: 'x' }), deps(), REDIRECT)).toEqual({ kind: 'check-email' });
    expect(calls).toHaveLength(0);
  });

  it('refuses a missing token before the limit or Supabase when a site key is set', async () => {
    const calls = stubFetch({});
    expect(await runSignup(form({ token: '' }), deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: BOT_CHECK_MESSAGE,
    });
    expect(calls).toHaveLength(0);
  });

  it('checks the fields before anything else', async () => {
    const calls = stubFetch({});
    const outcome = await runSignup(form({ confirmPassword: 'something-else' }), deps(), REDIRECT);
    expect(outcome).toEqual({ kind: 'error', message: "Passwords don't match." });
    expect(calls).toHaveLength(0);
  });

  it('shows the per-IP and site-wide limit messages without calling Supabase Auth', async () => {
    for (const [reason, message] of [
      ['ip_limit', IP_LIMIT_MESSAGE],
      ['site_limit', SITE_LIMIT_MESSAGE],
    ] as const) {
      const calls = stubFetch({ '/rpc/claim_auth_attempt': () => json({ allowed: false, reason }) });
      expect(await runSignup(form(), deps(), REDIRECT)).toEqual({ kind: 'error', message });
      expect(called(calls, '/auth/v1/signup')).toHaveLength(0);
    }
  });

  it('gives the same neutral answer for a new address and one already in use (BR3.1)', async () => {
    for (const body of [
      { id: 'u-new', email: EMAIL, identities: [{ identity_id: 'i-1' }] },
      { id: 'u-fake', email: EMAIL, identities: [] },
    ]) {
      const calls = stubFetch({
        '/rpc/claim_auth_attempt': () => allowed(),
        '/auth/v1/signup': () => json(body),
      });
      expect(await runSignup(form(), deps(), REDIRECT)).toEqual({ kind: 'check-email' });
      const sent = JSON.parse(called(calls, '/auth/v1/signup')[0].body);
      expect(sent.gotrue_meta_security).toEqual({ captcha_token: 'turnstile-token' });
    }
    stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/signup': () =>
        json({ error_code: 'user_already_exists', msg: 'User already registered' }, 422),
    });
    expect(await runSignup(form(), deps(), REDIRECT)).toEqual({ kind: 'check-email' });
  });

  it('passes a session through unchanged', async () => {
    stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/signup': () =>
        json({
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3600,
          user: { id: 'u-1', email: EMAIL },
        }),
    });
    const outcome = await runSignup(form(), deps(), REDIRECT);
    expect(outcome.kind).toBe('session');
  });

  it('releases the attempt when Supabase refuses the bot check (BR2.5)', async () => {
    const calls = stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(42),
      '/auth/v1/signup': () => json({ error_code: 'captcha_failed', msg: 'captcha protection: failed' }, 400),
      '/rpc/release_auth_attempt': () => json(true),
    });
    expect(await runSignup(form(), deps(), REDIRECT)).toEqual({ kind: 'error', message: BOT_CHECK_MESSAGE });
    const release = called(calls, '/rpc/release_auth_attempt');
    expect(release).toHaveLength(1);
    expect(JSON.parse(release[0].body)).toEqual({ p_attempt_id: 42 });
  });

  it('keeps the attempt counted on any other failure and logs no address', async () => {
    const calls = stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/signup': () => json({ msg: `Unexpected failure for ${EMAIL}` }, 500),
    });
    expect(await runSignup(form(), deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: SIGNUP_FAILED_MESSAGE,
    });
    expect(called(calls, '/rpc/release_auth_attempt')).toHaveLength(0);
  });

  it('fails open when the limit check cannot run (BR2.7)', async () => {
    const calls = stubFetch({
      '/rpc/claim_auth_attempt': () => json({ message: 'down' }, 503),
      '/auth/v1/signup': () => json({ id: 'u-new', email: EMAIL, identities: [{ identity_id: 'i-1' }] }),
    });
    expect(await runSignup(form(), deps(), REDIRECT)).toEqual({ kind: 'check-email' });
    expect(called(calls, '/auth/v1/signup')).toHaveLength(1);
    expect(logs()).toContain('auth limit check failed: signup');
    expect(logs()).not.toContain('192.0.2.10');
  });

  it('needs no token when no site key is configured (BR1.3)', async () => {
    const calls = stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/signup': () => json({ id: 'u-new', email: EMAIL, identities: [{ identity_id: 'i-1' }] }),
    });
    expect(await runSignup(form({ token: '' }), deps({ siteKey: '' }), REDIRECT)).toEqual({
      kind: 'check-email',
    });
    expect(JSON.parse(called(calls, '/auth/v1/signup')[0].body).gotrue_meta_security).toBeUndefined();
  });
});

describe('runLogin (WF2)', () => {
  it('refuses a missing token and sends the token with the sign-in', async () => {
    const calls = stubFetch({
      '/auth/v1/token': () =>
        json({
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3600,
          user: { id: 'u-1', email: EMAIL },
        }),
    });
    const supabase = deps().supabase;
    expect(
      await runLogin({ email: EMAIL, password: PASSWORD, token: '' }, { supabase, siteKey: 'k' }),
    ).toEqual({
      kind: 'error',
      message: BOT_CHECK_MESSAGE,
    });
    expect(calls).toHaveLength(0);
    const outcome = await runLogin(
      { email: EMAIL, password: PASSWORD, token: 't' },
      { supabase, siteKey: 'k' },
    );
    expect(outcome.kind).toBe('session');
    expect(JSON.parse(calls[0].body).gotrue_meta_security).toEqual({ captcha_token: 't' });
  });

  it('says the check failed on a CAPTCHA refusal and keeps one message for everything else', async () => {
    const supabase = deps().supabase;
    stubFetch({ '/auth/v1/token': () => json({ error_code: 'captcha_failed', msg: 'captcha' }, 400) });
    expect(
      await runLogin({ email: EMAIL, password: PASSWORD, token: 't' }, { supabase, siteKey: 'k' }),
    ).toEqual({
      kind: 'error',
      message: BOT_CHECK_MESSAGE,
    });
    stubFetch({ '/auth/v1/token': () => json({ error_code: 'invalid_credentials', msg: 'Invalid' }, 400) });
    expect(
      await runLogin({ email: EMAIL, password: PASSWORD, token: 't' }, { supabase, siteKey: 'k' }),
    ).toEqual({
      kind: 'error',
      message: LOGIN_FAILED_MESSAGE,
    });
  });
});

describe('runForgotPassword (WF3)', () => {
  it('refuses a missing token and an exhausted per-IP limit without calling Supabase Auth', async () => {
    let calls = stubFetch({});
    expect(await runForgotPassword({ email: EMAIL, token: '' }, deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: BOT_CHECK_MESSAGE,
    });
    expect(calls).toHaveLength(0);
    calls = stubFetch({ '/rpc/claim_auth_attempt': () => json({ allowed: false, reason: 'ip_limit' }) });
    expect(await runForgotPassword({ email: EMAIL, token: 't' }, deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: IP_LIMIT_MESSAGE,
    });
    expect(JSON.parse(calls[0].body)).toMatchObject({ p_kind: 'reset', p_ip_limit: 5, p_site_limit: null });
    expect(called(calls, '/auth/v1/recover')).toHaveLength(0);
  });

  it('sends the reset with the token and answers "sent"', async () => {
    const calls = stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/recover': () => json({}),
    });
    expect(await runForgotPassword({ email: EMAIL, token: 't' }, deps(), REDIRECT)).toEqual({ kind: 'sent' });
    expect(JSON.parse(called(calls, '/auth/v1/recover')[0].body).gotrue_meta_security).toEqual({
      captcha_token: 't',
    });
  });

  it("releases on a CAPTCHA refusal and never shows Supabase's own text (BR3.2)", async () => {
    let calls = stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(9),
      '/auth/v1/recover': () =>
        json({ error_code: 'captcha_failed', msg: 'captcha protection: failed' }, 400),
      '/rpc/release_auth_attempt': () => json(true),
    });
    expect(await runForgotPassword({ email: EMAIL, token: 't' }, deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: BOT_CHECK_MESSAGE,
    });
    expect(called(calls, '/rpc/release_auth_attempt')).toHaveLength(1);

    calls = stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/recover': () => json({ msg: 'Email rate limit exceeded' }, 429),
    });
    expect(await runForgotPassword({ email: EMAIL, token: 't' }, deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: RESET_FAILED_MESSAGE,
    });
    expect(called(calls, '/rpc/release_auth_attempt')).toHaveLength(0);
    expect(logs()).not.toContain(EMAIL);
  });
});

describe("the Discord bot's sign-ups keep numbers as typed (driver-profile-redesign FR1.3, BR4.2)", () => {
  const post = (numbers: unknown) =>
    POST({
      request: new Request('https://site.example.test/api/bot/signups', {
        method: 'POST',
        headers: { Authorization: 'Bearer bot-token-for-tests', 'Content-Type': 'application/json' },
        body: JSON.stringify({ discord_user_id: '123', name: 'New Driver', numbers }),
      }),
      locals: {
        runtime: {
          env: {
            PUBLIC_SUPABASE_URL: 'https://project.example.test',
            PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-tests',
            BOT_API_TOKEN: 'bot-token-for-tests',
          },
        },
      },
    } as unknown as Parameters<typeof POST>[0]);

  it('sends whole numbers beside their text, reading digits in quotes and plain JSON numbers', async () => {
    const calls = stubFetch({ '/rpc/submit_signup_request': () => json({ status: 'pending' }) });
    expect((await post(['04', 12, ' 7 '])).status).toBe(200);
    expect(JSON.parse(calls[0].body)).toMatchObject({
      p_numbers: [4, 12, 7],
      p_number_texts: ['04', '12', '7'],
    });
  });

  it('refuses a missing list, a value that is no whole number, and padding past 3 digits', async () => {
    const calls = stubFetch({});
    for (const bad of [undefined, [], ['4a'], [null], [true], [1.5], ['04', '0004']])
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('gives an admin each requested number as typed, or plain on a request saved before', () => {
    expect(requestedCars({ requested_numbers: [4, 12], requested_number_texts: ['04', '12'] })).toEqual([
      { number: 4, text: '04' },
      { number: 12, text: '12' },
    ]);
    expect(requestedCars({ requested_numbers: [4] })).toEqual([{ number: 4, text: '4' }]);
  });
});

describe('failure logs (NFR1)', () => {
  const echoed = () =>
    json({ error_code: 'email_address_invalid', msg: `Email address "${EMAIL}" is invalid` }, 400);

  it('logs only the status and code when GoTrue echoes the address on sign-up', async () => {
    stubFetch({ '/rpc/claim_auth_attempt': () => allowed(), '/auth/v1/signup': echoed });
    expect(await runSignup(form(), deps(), REDIRECT)).toEqual({
      kind: 'error',
      message: SIGNUP_FAILED_MESSAGE,
    });
    expect(logs()).not.toContain(EMAIL);
    expect(logs()).toContain('status 400 (email_address_invalid)');
  });

  it('logs no address on a failed sign-in or reset either', async () => {
    stubFetch({
      '/rpc/claim_auth_attempt': () => allowed(),
      '/auth/v1/token': echoed,
      '/auth/v1/recover': echoed,
    });
    await runLogin({ email: EMAIL, password: PASSWORD, token: 't' }, deps());
    await runForgotPassword({ email: EMAIL, token: 't' }, deps(), REDIRECT);
    expect(logs()).not.toContain(EMAIL);
  });
});
