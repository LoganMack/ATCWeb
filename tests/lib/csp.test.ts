/**
 * The Content-Security-Policy stays as it is for incident clips (BR5.5): it sets no frame, media, child or
 * default source, so the YouTube embed and direct video files already play, and adding one would block them
 * (or, for default-src, much more). Its tight directives stay in place.
 */
import { describe, expect, it } from 'vitest';
import { TURNSTILE_ORIGIN, contentSecurityPolicy, isBotCheckPath, newCspNonce } from '../../src/lib/csp';

const directives = (policy: string) => policy.split(';').map((d) => d.trim().split(/\s+/)[0]);

describe('contentSecurityPolicy and clips', () => {
  it('sets no frame-src, child-src, media-src or default-src', () => {
    const names = directives(contentSecurityPolicy(newCspNonce()));
    for (const name of ['frame-src', 'child-src', 'media-src', 'default-src']) {
      expect(names).not.toContain(name);
    }
  });

  it("keeps object-src 'none' and frame-ancestors 'self'", () => {
    const policy = contentSecurityPolicy('abc');
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
  });

  it('keeps the script allow-list without unsafe-inline or unsafe-eval', () => {
    const policy = contentSecurityPolicy('abc');
    expect(policy).toMatch(/script-src 'self' /);
    expect(policy).toContain("'nonce-abc'");
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  // The custom logo plate is an inline style (logoBgAttrs, circuit-editor BR1.10): a style source would block it.
  it('sets no style-src, style-src-attr or default-src (circuit-editor NFR3.4)', () => {
    const names = directives(contentSecurityPolicy(newCspNonce()));
    for (const name of ['style-src', 'style-src-attr', 'default-src']) {
      expect(names).not.toContain(name);
    }
  });

  it('leaves Streamable embeds allowed: no directive names a frame source (incident-email-badges FR1.4)', () => {
    const policy = contentSecurityPolicy('abc');
    expect(policy).not.toMatch(/(?:^|;)\s*(?:frame-src|child-src|default-src)\b/);
    expect(policy).not.toContain('streamable');
  });
});

describe('the Turnstile origin (sign-up abuse BR1.6)', () => {
  const scriptSrc = (policy: string) =>
    policy.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';

  it('adds the Turnstile origin to script-src only when asked, and nothing else', () => {
    expect(contentSecurityPolicy('abc')).not.toContain(TURNSTILE_ORIGIN);
    expect(contentSecurityPolicy('abc', { turnstile: false })).not.toContain(TURNSTILE_ORIGIN);
    const withTurnstile = contentSecurityPolicy('abc', { turnstile: true });
    expect(scriptSrc(withTurnstile)).toContain(TURNSTILE_ORIGIN);
    expect(withTurnstile.split(TURNSTILE_ORIGIN)).toHaveLength(2);
    expect(directives(withTurnstile)).toEqual(directives(contentSecurityPolicy('abc')));
  });

  it('marks the sign-up, sign-in, reset, profile and Broadcaster pages as bot-check pages', () => {
    for (const path of [
      '/signup',
      '/login',
      '/forgot-password',
      '/broadcaster',
      '/drivers/abc-123',
      '/Signup/',
      '//login',
    ]) {
      expect(isBotCheckPath(path), path).toBe(true);
    }
  });

  it('leaves every other page without it', () => {
    for (const path of [
      '/',
      '/standings',
      '/drivers',
      '/drivers/abc/fragment',
      '/admin',
      '/signup/extra',
      '/reset-password',
    ]) {
      expect(isBotCheckPath(path), path).toBe(false);
    }
  });
});
