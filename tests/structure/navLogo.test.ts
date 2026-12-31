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

describe('nav logo fit (logo-graphics-page FR1.1-FR1.3)', () => {
  it('never lets a tight header row shrink the logo (homepage-liveries-banner BR8.1)', () => {
    expect(logoBlock()).toMatch(/<a href="\/" class="[^"]*\bflex-none\b[^"]*"/);
  });

  it('shows the whole logo at one height', () => {
    const logoClass = /<SeasonLogo[\s\S]*?class="([^"]+)"/.exec(logoBlock())?.[1] ?? '';
    const classes = logoClass.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['h-9', 'w-auto', 'max-w-none', 'object-contain']));
  });

  it('uses one class for both themed logos and the fallback, so every variant fits the same way', () => {
    const component = readFileSync(resolve(__dirname, '../../src/components/SeasonLogo.astro'), 'utf8');
    const imgTags = [...component.matchAll(/<img\s[^>]*>/g)].map((m) => m[0]);
    expect(imgTags).toHaveLength(3);
    for (const tag of imgTags) expect(tag).toMatch(/class=\{(?:className|`\$\{className\}[^`]*`)\}/);
  });
});
