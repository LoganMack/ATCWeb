/**
 * The sign-up and reset limits (intent 261207-signup-abuse; BR2.1-BR2.7, BR2.9): IP grouping, the keyed
 * hash, what the check sends to claim_auth_attempt, how answers map to decisions, failing open with one
 * warning that carries no IP or email, and release. fetch is stubbed; documentation IP ranges only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_LIMITS,
  claimAuthAttempt,
  hashIpGroup,
  ipGroup,
  parseDecision,
  releaseAuthAttempt,
} from '../../src/lib/authAttempts';

const env = { url: 'https://project.example.test', serviceKey: 'service-key-for-tests' };
const IP = '192.0.2.44';

function requestFrom(ip: string | null): Request {
  const headers = new Headers();
  if (ip !== null) headers.set('CF-Connecting-IP', ip);
  return new Request('https://site.example.test/signup', { method: 'POST', headers });
}

function answer(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ipGroup (BR2.6)', () => {
  it('keeps an IPv4 address whole', () => {
    expect(ipGroup('192.0.2.44')).toBe('192.0.2.44');
    expect(ipGroup(' 198.51.100.7 ')).toBe('198.51.100.7');
  });

  it('takes the first 64 bits of IPv6, compressed or full, in lower case without leading zeros', () => {
    expect(ipGroup('2001:db8::1')).toBe('2001:db8:0:0');
    expect(ipGroup('2001:db8:0:1::abcd')).toBe('2001:db8:0:1');
    expect(ipGroup('2001:0db8:0000:0001:0000:0000:0000:0001')).toBe('2001:db8:0:1');
    expect(ipGroup('2001:DB8:0:1:FFFF:1:2:3')).toBe('2001:db8:0:1');
    expect(ipGroup('2001:db8:0:1:aaaa:bbbb:cccc:dddd')).toBe(ipGroup('2001:db8:0:1:1:2:3:4'));
  });

  it('turns an IPv4-mapped IPv6 address into its IPv4 address', () => {
    expect(ipGroup('::ffff:192.0.2.44')).toBe('192.0.2.44');
    expect(ipGroup('::FFFF:c000:22c')).toBe('192.0.2.44');
  });

  it('groups anything unparseable or missing as unknown', () => {
    for (const value of [
      null,
      undefined,
      '',
      'not-an-ip',
      '256.1.1.1',
      '1.2.3',
      '2001:db8::1::2',
      'gggg::1',
      '1:2:3',
    ]) {
      expect(ipGroup(value)).toBe('unknown');
    }
  });
});

describe('hashIpGroup', () => {
  it('is stable, keyed by the service key and never contains the address', async () => {
    const first = await hashIpGroup(IP, 'key-a');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashIpGroup(IP, 'key-a')).toBe(first);
    expect(await hashIpGroup(IP, 'key-b')).not.toBe(first);
    expect(await hashIpGroup('192.0.2.45', 'key-a')).not.toBe(first);
    expect(first).not.toContain('192');
  });

  it('stays well inside the Worker CPU budget (NFR2)', async () => {
    const start = performance.now();
    for (let i = 0; i < 20; i++) await hashIpGroup(ipGroup(`2001:db8:${i}::1`), 'key-a');
    // Twenty group-and-hash runs; one request does one. Generous bound so a slow CI box never flakes.
    expect((performance.now() - start) / 20).toBeLessThan(5);
  });
});

describe('claimAuthAttempt (BR2.1-BR2.3, BR2.9)', () => {
  it('sends the sign-up limits and the hash with the service key', async () => {
    const fetchMock = answer({ allowed: true, reason: 'ok', attempt_id: 41 });
    vi.stubGlobal('fetch', fetchMock);

    const decision = await claimAuthAttempt(env, requestFrom(IP), 'signup');

    expect(decision).toEqual({ allowed: true, reason: 'ok', attemptId: 41 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://project.example.test/rest/v1/rpc/claim_auth_attempt');
    expect(init.headers).toMatchObject({ apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}` });
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      p_kind: 'signup',
      p_ip_hash: await hashIpGroup(IP, env.serviceKey),
      p_ip_limit: AUTH_LIMITS.signupPerIpPerHour,
      p_site_limit: AUTH_LIMITS.signupSitePerHour,
    });
    expect(String(init.body)).not.toContain(IP);
  });

  it('sends the reset limit and no site limit for a reset', async () => {
    const fetchMock = answer({ allowed: true, reason: 'ok', attempt_id: 7 });
    vi.stubGlobal('fetch', fetchMock);
    await claimAuthAttempt(env, requestFrom(IP), 'reset');
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ p_kind: 'reset', p_ip_limit: 5, p_site_limit: null });
    expect(AUTH_LIMITS).toMatchObject({ signupPerIpPerHour: 3, signupSitePerHour: 20, resetPerIpPerHour: 5 });
  });

  it('maps the two refusals', async () => {
    vi.stubGlobal('fetch', answer({ allowed: false, reason: 'ip_limit', attempt_id: null }));
    expect(await claimAuthAttempt(env, requestFrom(IP), 'signup')).toEqual({
      allowed: false,
      reason: 'ip_limit',
    });
    vi.stubGlobal('fetch', answer({ allowed: false, reason: 'site_limit', attempt_id: null }));
    expect(await claimAuthAttempt(env, requestFrom(IP), 'signup')).toEqual({
      allowed: false,
      reason: 'site_limit',
    });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('claimAuthAttempt fails open (BR2.7)', () => {
  const cases: [string, () => void, typeof env][] = [
    ['an RPC error', () => vi.stubGlobal('fetch', answer({ message: 'boom' }, 500)), env],
    [
      'a network failure',
      () =>
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => Promise.reject(new Error('down'))),
        ),
      env,
    ],
    ['a missing service key', () => vi.stubGlobal('fetch', answer({})), { ...env, serviceKey: '' }],
    ['a malformed answer', () => vi.stubGlobal('fetch', answer({ allowed: 'yes' })), env],
  ];

  for (const [label, setup, caseEnv] of cases) {
    it(`allows the request after ${label}, with one warning naming only the kind`, async () => {
      setup();
      const request = requestFrom(IP);
      expect(await claimAuthAttempt(caseEnv, request, 'reset')).toEqual({ allowed: true, reason: 'ok' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]).toEqual(['auth limit check failed: reset']);
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/192\.0\.2|@/);
    });
  }

  it('never calls the database without a service key', async () => {
    const fetchMock = answer({});
    vi.stubGlobal('fetch', fetchMock);
    await claimAuthAttempt({ ...env, serviceKey: undefined }, requestFrom(IP), 'signup');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('parseDecision', () => {
  it('accepts only the shapes claim_auth_attempt returns', () => {
    expect(parseDecision({ allowed: true, reason: 'ok', attempt_id: 3 })).toEqual({
      allowed: true,
      reason: 'ok',
      attemptId: 3,
    });
    expect(parseDecision({ allowed: true, reason: 'ok', attempt_id: null })).toBeNull();
    expect(parseDecision({ allowed: true, reason: 'ip_limit', attempt_id: 3 })).toBeNull();
    expect(parseDecision({ allowed: false, reason: 'other' })).toBeNull();
    expect(parseDecision([])).toBeNull();
    expect(parseDecision(null)).toBeNull();
  });
});

describe('releaseAuthAttempt (BR2.5)', () => {
  it('deletes the attempt by id with the service key', async () => {
    const fetchMock = answer(true);
    vi.stubGlobal('fetch', fetchMock);
    await releaseAuthAttempt(env, 41);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://project.example.test/rest/v1/rpc/release_auth_attempt');
    expect(JSON.parse(String(init.body))).toEqual({ p_attempt_id: 41 });
  });

  it('does nothing without an id', async () => {
    const fetchMock = answer(true);
    vi.stubGlobal('fetch', fetchMock);
    await releaseAuthAttempt(env, undefined);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs and ignores a failed release', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', answer({ message: 'nope' }, 500));
    await expect(releaseAuthAttempt(env, 41)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
