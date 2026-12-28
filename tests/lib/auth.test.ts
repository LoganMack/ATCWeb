import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthError,
  AuthRequestError,
  botCheckSiteKey,
  isCaptchaFailure,
  readBotCheckToken,
  requestPasswordReset,
  requireAdmin,
  requireAdminSession,
  requireFullAdmin,
  setBroadcaster,
  signInWithPassword,
} from '../../src/lib/auth';

type Locals = App.Locals;

const adminSession = {
  user: { id: 'u-admin', email: 'admin@example.test' },
  profile: {
    id: 'u-admin',
    role: 'admin' as const,
    display_name: 'Admin',
    driver_id: null,
    iracing_cust_id: null,
    iracing_name: null,
    is_broadcaster: false,
    driver_name: null,
  },
  accessToken: 'token-admin',
};

const driverSession = {
  user: { id: 'u-driver', email: 'driver@example.test' },
  profile: { ...adminSession.profile, id: 'u-driver', role: 'driver' as const },
  accessToken: 'token-driver',
};

const staffSession = {
  user: { id: 'u-staff', email: 'staff@example.test' },
  profile: { ...adminSession.profile, id: 'u-staff', role: 'staff' as const },
  accessToken: 'token-staff',
};

const noProfileSession = {
  user: { id: 'u-none', email: null },
  profile: null,
  accessToken: 'token-none',
};

/** Only the fields the helpers read; the rest of App.Locals is irrelevant here. */
function localsWith(session: Locals['session']): Locals {
  return { session, viewAsVisitor: false } as unknown as Locals;
}

/** A fake Astro context whose redirect records its arguments. */
function ctxFor(session: Locals['session'], pathname = '/admin/drivers') {
  const calls: { path: string; status?: number }[] = [];
  const ctx = {
    locals: localsWith(session),
    url: new URL(`https://example.test${pathname}`),
    redirect: (path: string, status?: 301 | 302 | 303 | 307 | 308) => {
      calls.push({ path, status });
      return new Response(null, { status: status ?? 302, headers: { Location: path } });
    },
  };
  return { ctx, calls };
}

describe('requireAdmin', () => {
  it('returns the admin session itself', () => {
    const { ctx, calls } = ctxFor(adminSession);
    expect(requireAdmin(ctx)).toBe(adminSession);
    expect(calls).toEqual([]);
  });

  it('redirects to the login page with a 302 when there is no session', () => {
    const { ctx, calls } = ctxFor(null);
    const result = requireAdmin(ctx);
    expect(result).toBeInstanceOf(Response);
    expect(calls).toEqual([{ path: '/login?next=%2Fadmin%2Fdrivers', status: 302 }]);
  });

  it('redirects a signed-in non-admin', () => {
    const { ctx, calls } = ctxFor(driverSession);
    expect(requireAdmin(ctx)).toBeInstanceOf(Response);
    expect(calls).toEqual([{ path: '/login?next=%2Fadmin%2Fdrivers', status: 302 }]);
  });

  it('redirects a session whose profile is null', () => {
    const { ctx, calls } = ctxFor(noProfileSession);
    expect(requireAdmin(ctx)).toBeInstanceOf(Response);
    expect(calls).toHaveLength(1);
    expect(calls[0].status).toBe(302);
  });

  it('encodes special characters in the path', () => {
    const { ctx, calls } = ctxFor(null, '/admin/news/a%20b&c');
    requireAdmin(ctx);
    expect(calls[0].path).toBe('/login?next=' + encodeURIComponent('/admin/news/a%20b&c'));
    expect(calls[0].path).toBe('/login?next=%2Fadmin%2Fnews%2Fa%2520b%26c');
  });
});

describe('requireAdmin for Staff', () => {
  it('lets Staff through, since they have panel access', () => {
    const { ctx, calls } = ctxFor(staffSession);
    expect(requireAdmin(ctx)).toBe(staffSession);
    expect(calls).toEqual([]);
  });
});

describe('requireFullAdmin', () => {
  it('returns the full Admin session itself', () => {
    const { ctx, calls } = ctxFor(adminSession, '/admin/seasons');
    expect(requireFullAdmin(ctx)).toBe(adminSession);
    expect(calls).toEqual([]);
  });

  it('sends Staff back to the dashboard', () => {
    const { ctx, calls } = ctxFor(staffSession, '/admin/seasons');
    expect(requireFullAdmin(ctx)).toBeInstanceOf(Response);
    expect(calls).toEqual([{ path: '/admin', status: 302 }]);
  });

  it('sends a driver or a visitor to the login page', () => {
    for (const session of [driverSession, null]) {
      const { ctx, calls } = ctxFor(session, '/admin/seasons');
      expect(requireFullAdmin(ctx)).toBeInstanceOf(Response);
      expect(calls).toEqual([{ path: '/login?next=%2Fadmin%2Fseasons', status: 302 }]);
    }
  });
});

describe('setBroadcaster', () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = { url: 'https://project.example.test', anonKey: 'anon-key' };

  it('posts the account id, or null to remove the Broadcaster, to admin_set_broadcaster', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await setBroadcaster(env, 'token-admin', 'u-1');
    await setBroadcaster(env, 'token-admin', null);
    expect(fetchMock.mock.calls[0][0]).toBe('https://project.example.test/rest/v1/rpc/admin_set_broadcaster');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer token-admin');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ p_profile_id: 'u-1' });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ p_profile_id: null });
  });

  it("throws with the database's message", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: "ACCOUNT_LINKED: Remove this account's driver link first" }), {
          status: 400,
        }),
      ),
    );
    await expect(setBroadcaster(env, 'token-admin', 'u-1')).rejects.toThrow(/^ACCOUNT_LINKED:/);
  });
});

describe('requireAdminSession', () => {
  it('returns null when there is no session', () => {
    expect(requireAdminSession(localsWith(null))).toBeNull();
  });

  it('returns the session for Staff', () => {
    expect(requireAdminSession(localsWith(staffSession))).toBe(staffSession);
  });

  it('returns null for a non-admin role', () => {
    expect(requireAdminSession(localsWith(driverSession))).toBeNull();
  });

  it('returns null for a null profile', () => {
    expect(requireAdminSession(localsWith(noProfileSession))).toBeNull();
  });
});

// --- The bot check (intent 261207-signup-abuse; BR1.1, BR1.4, FR1.3) -----------------------------------

describe('bot-check token on the Auth calls', () => {
  const env = { url: 'https://project.example.test', anonKey: 'anon-key' };
  const tokenBody = {
    access_token: 'at',
    refresh_token: 'rt',
    expires_in: 3600,
    user: { id: 'u-1', email: 'member@example.test' },
  };
  afterEach(() => vi.unstubAllGlobals());

  function sentBody(fetchMock: ReturnType<typeof vi.fn>) {
    return JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  }

  it('sends the token on sign-in as gotrue_meta_security.captcha_token, and nothing without one', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(tokenBody), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await signInWithPassword(env, 'member@example.test', 'pw-123456', 'token-abc');
    expect(sentBody(fetchMock).gotrue_meta_security).toEqual({ captcha_token: 'token-abc' });

    fetchMock.mockClear();
    await signInWithPassword(env, 'member@example.test', 'pw-123456');
    expect(sentBody(fetchMock)).toEqual({ email: 'member@example.test', password: 'pw-123456' });
  });

  it('sends the token on a password reset, and nothing without one', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await requestPasswordReset(env, 'member@example.test', 'https://site.test/reset-password', 'token-r');
    expect(sentBody(fetchMock)).toEqual({
      email: 'member@example.test',
      gotrue_meta_security: { captcha_token: 'token-r' },
    });
    fetchMock.mockClear();
    await requestPasswordReset(env, 'member@example.test', 'https://site.test/reset-password', '');
    expect(sentBody(fetchMock)).toEqual({ email: 'member@example.test' });
  });

  it('throws an AuthError with the status and GoTrue error code', async () => {
    const refusal = { error_code: 'captcha_failed', msg: 'captcha protection: request disallowed' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(refusal), { status: 400 })),
    );
    const err = await signInWithPassword(env, 'member@example.test', 'pw', 'bad').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(err).toBeInstanceOf(AuthRequestError);
    expect(err).toMatchObject({ status: 400, errorCode: 'captcha_failed' });
    expect(isCaptchaFailure(err)).toBe(true);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error_code":"over_email_send_rate_limit"}', { status: 429 })),
    );
    const limited = await requestPasswordReset(env, 'member@example.test', 'https://site.test/r').catch(
      (e: unknown) => e,
    );
    expect(limited).toMatchObject({ status: 429, errorCode: 'over_email_send_rate_limit' });
    expect(isCaptchaFailure(limited)).toBe(false);
  });
});

describe('isCaptchaFailure', () => {
  it('is true for the captcha_failed code and, without a code, for a message naming the captcha', () => {
    expect(isCaptchaFailure(new AuthError(400, 'whatever', 'captcha_failed'))).toBe(true);
    expect(isCaptchaFailure(new AuthError(400, 'CAPTCHA protection: request disallowed'))).toBe(true);
  });

  it('is false for other Auth errors and for anything that is not an AuthError', () => {
    expect(isCaptchaFailure(new AuthError(400, 'Invalid login credentials', 'invalid_credentials'))).toBe(
      false,
    );
    expect(isCaptchaFailure(new Error('captcha'))).toBe(false);
    expect(isCaptchaFailure('captcha')).toBe(false);
    expect(isCaptchaFailure(null)).toBe(false);
  });
});

describe('readBotCheckToken and botCheckSiteKey', () => {
  it('reads the Turnstile field trimmed, and treats a missing or over-long token as empty', () => {
    const form = new FormData();
    expect(readBotCheckToken(form)).toBe('');
    form.set('cf-turnstile-response', '  tok  ');
    expect(readBotCheckToken(form)).toBe('tok');
    form.set('cf-turnstile-response', 'x'.repeat(2048));
    expect(readBotCheckToken(form)).toHaveLength(2048);
    form.set('cf-turnstile-response', 'x'.repeat(2049));
    expect(readBotCheckToken(form)).toBe('');
  });

  it('reads the site key from the runtime vars, empty when unset', () => {
    const withKey = {
      runtime: { env: { PUBLIC_TURNSTILE_SITE_KEY: ' 0x4AAA-test ' } },
    } as unknown as App.Locals;
    expect(botCheckSiteKey(withKey)).toBe('0x4AAA-test');
    expect(
      botCheckSiteKey({ runtime: { env: { PUBLIC_TURNSTILE_SITE_KEY: '' } } } as unknown as App.Locals),
    ).toBe('');
    expect(botCheckSiteKey(undefined)).toBe('');
  });
});
