// @vitest-environment happy-dom
/** The downloaded graph: its file name, the picture around the graph, and the styles written into it. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FONT_FILES,
  IMAGE_HEIGHT,
  IMAGE_WIDTH,
  imageFileName,
  inlineStyles,
  wrapChart,
} from '../../src/scripts/chartImage';

describe('imageFileName', () => {
  it('makes a plain file name from the title', () => {
    expect(imageFileName('ATC18 · Round 3 · Autódromo José · Lap Chart')).toBe(
      'atc18-round-3-autodromo-jose-lap-chart.png',
    );
    expect(imageFileName(' · ')).toBe('chart.png');
  });
});

describe('wrapChart', () => {
  const theme = { background: 'rgb(11, 11, 14)', text: 'white', fonts: '' };
  const size = { width: IMAGE_WIDTH, height: IMAGE_HEIGHT };

  it('is at least 2560 pixels wide and has room for the title', () => {
    const page = wrapChart('<g/>', size, 'T', theme);
    expect(page.width).toBeGreaterThanOrEqual(2560);
    expect(page.height).toBeGreaterThan(IMAGE_HEIGHT * 2);
  });

  it('keeps a title with markup in it as text', () => {
    const { svg } = wrapChart('<g/>', size, 'A & <b>"', theme);
    expect(svg).toContain('>A &amp; &lt;b&gt;&quot;</text>');
  });
});

describe('inlineStyles', () => {
  it('writes the colours in, and drops classes and hidden parts', () => {
    document.body.innerHTML =
      '<style>.red{color:rgb(255, 0, 0)}</style><svg><text class="red">A</text><g class="hidden"></g></svg>';
    const svg = document.querySelector('svg')!;
    inlineStyles(svg);
    const text = svg.querySelector('text')!;
    expect(text.getAttribute('style')).toMatch(/color:\s*rgb\(255, 0, 0\)/);
    expect(svg.querySelector('[class]')).toBeNull();
    expect(svg.querySelector('g')).toBeNull();
  });
});

it('embeds font files the site serves', () => {
  const css = readFileSync('src/styles/global.css', 'utf8');
  for (const { file } of FONT_FILES) {
    expect(existsSync(`public${file}`), file).toBe(true);
    expect(css).toContain(file);
  }
});
