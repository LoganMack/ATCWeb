/**
 * Site logo without the Beta tag (pace-numbers-awards FR1.1, BR1.1).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const NAV = readFileSync(resolve(__dirname, '../../src/components/Nav.astro'), 'utf8').replace(/\r\n/g, '\n');

// The logo block is the first link in the header: from its opening tag to its closing </a>.
function logoBlock(): string {
  const start = NAV.indexOf('transition:name="site-logo"');
  expect(start).toBeGreaterThan(-1);
  const open = NAV.lastIndexOf('<a', start);
  const close = NAV.indexOf('</a>', start);
  return NAV.slice(open, close + '</a>'.length);
}

describe('nav logo (FR1.1)', () => {
  it('shows no Beta tag beside the logo', () => {
    expect(logoBlock()).not.toMatch(/beta/i);
  });

  it('still links home and shows the logo image', () => {
    const block = logoBlock();
    expect(block).toMatch(/<a href="\/"/);
    expect(block).toContain('<SeasonLogo');
    expect(block).toContain('alt="Alpha Touring Challenge"');
  });
});
