/**
 * Repository rules for the sign-up abuse hardening (intent 261207-signup-abuse; BR1.1, BR1.3, BR1.6, BR3.1,
 * FR6, WF4): the four forms render the bot check and their pages import its script, which the site-wide
 * layout never does; the sign-up page no longer says an address already has an account; both profile reset
 * pages pass the reset guard; the Worker config lists the site key; and the admin home reads the sign-up
 * counts in its page-level Promise.all.
 */
import { describe, expect, it } from 'vitest';

const raw = (files: Record<string, unknown>) => files as Record<string, string>;
const SRC = raw(import.meta.glob('/src/**/*.{astro,ts}', { query: '?raw', import: 'default', eager: true }));
const CONFIG = raw(import.meta.glob(['/wrangler.jsonc'], { query: '?raw', import: 'default', eager: true }));

const BOT_CHECK_PAGES: Record<string, string> = {
  '/src/pages/signup.astro': 'signup',
  '/src/pages/login.astro': 'login',
  '/src/pages/forgot-password.astro': 'reset',
  '/src/pages/broadcaster.astro': 'reset',
  // The profile's Reset Password popup is in ProfileAccountPanel; the page imports the script.
  '/src/pages/drivers/[id].astro': '',
};

const importsBotCheckScript = (source: string) =>
  /import\s+['"](?:\.\.\/)+scripts\/botCheck['"]/.test(source);

describe('the bot check placement (BR1.1, BR1.3)', () => {
  it('the protected pages import the bot-check script and render the widget', () => {
    for (const [path, action] of Object.entries(BOT_CHECK_PAGES)) {
      const page = SRC[path];
      expect(page, path).toBeDefined();
      expect(importsBotCheckScript(page), path).toBe(true);
      if (action) expect(page, path).toContain(`<BotCheck siteKey={siteKey} action="${action}" />`);
    }
    expect(SRC['/src/components/driverProfile/ProfileAccountPanel.astro']).toContain(
      '<BotCheck siteKey={botCheckSiteKey} action="reset" lazy />',
    );
  });

  it('the site-wide layout never imports it, so other pages never load Turnstile', () => {
    for (const [path, source] of Object.entries(SRC)) {
      if (!path.startsWith('/src/layouts/')) continue;
      expect(source, path).not.toMatch(/scripts\/botCheck/);
      expect(source, path).not.toContain('challenges.cloudflare.com');
    }
  });

  it('only the bot-check script loads Turnstile, and BotCheck renders nothing without a site key', () => {
    const loaders = Object.entries(SRC)
      .filter(([, source]) => source.includes('challenges.cloudflare.com/turnstile'))
      .map(([path]) => path);
    expect(loaders).toEqual(['/src/scripts/botCheck.ts']);
    expect(SRC['/src/components/BotCheck.astro']).toMatch(/\{siteKey && \(/);
  });
});

describe('the neutral sign-up answer (BR3.1)', () => {
  it('no longer tells anyone an address already has an account', () => {
    const page = SRC['/src/pages/signup.astro'];
    expect(page).not.toMatch(/already exists/i);
    expect(page).not.toContain('signup-email-in-use');
    expect(page).toContain('data-testid="signup-check-email"');
  });
});

describe('the profile reset guard (WF4)', () => {
  it('both reset pages pass the bot-check token and the limit env to the reset', () => {
    const profile = SRC['/src/pages/drivers/[id].astro'];
    expect(profile).toMatch(/resetGuard:\s*\{/);
    expect(profile).toContain('resolveAuthAttemptEnv(Astro.locals)');
    const broadcaster = SRC['/src/pages/broadcaster.astro'];
    expect(broadcaster).toContain('token: readBotCheckToken(form)');
    expect(broadcaster).toContain('attempts: resolveAuthAttemptEnv(Astro.locals)');
  });
});

describe('configuration and the admin banner (BR1.3, FR6)', () => {
  it('lists PUBLIC_TURNSTILE_SITE_KEY in the wrangler.jsonc vars', () => {
    expect(CONFIG['/wrangler.jsonc']).toMatch(/"PUBLIC_TURNSTILE_SITE_KEY":\s*"[^"]*"/);
  });

  it("reads the sign-up counts in the admin home's page-level Promise.all", () => {
    const page = SRC['/src/pages/admin/fragment.astro'];
    const start = page.indexOf('\nawait Promise.all([');
    const parallel = page.slice(start, page.indexOf(']);', start));
    expect(parallel).toContain('getSignupActivity(supabaseEnv, accessToken)');
    expect(page).toContain('data-testid="signup-spike-banner"');
  });
});
