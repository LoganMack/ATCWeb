/**
 * Corner number detection loads its OCR reader from the site itself (map pin numbers FR4, NFR1): the site's
 * security policy only allows same-origin scripts, so a remote import would be blocked again, and the fix must
 * not have loosened that policy.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../../src/lib/csp';

const SOURCE = readFileSync(new URL('../../src/scripts/cornerDetect.ts', import.meta.url), 'utf8');

describe('corner detection loading', () => {
  it('imports nothing from an http(s) URL', () => {
    expect(SOURCE).not.toMatch(/import\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?['"`]https?:/);
    expect(SOURCE).not.toMatch(/from\s*['"`]https?:/);
    expect(SOURCE).not.toMatch(/@vite-ignore/);
    expect(SOURCE).not.toContain('cdn.jsdelivr.net');
  });

  it('leaves the security policy without a CDN, blob:, wasm or unsafe sources', () => {
    const policy = contentSecurityPolicy('n');
    for (const loosened of [
      'cdn.jsdelivr.net',
      'blob:',
      "'wasm-unsafe-eval'",
      "'unsafe-eval'",
      "'unsafe-inline'",
    ]) {
      expect(policy).not.toContain(loosened);
    }
  });
});
