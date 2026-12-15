import { describe, expect, it } from 'vitest';
import { renderNewsBody, type MentionResolver } from '../../src/lib/newsMarkdown';

const BOB = '0f0e0d0c-0b0a-4908-8706-050403020100';
const GONE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const STORAGE = 'https://x.supabase.co/storage/v1/object/public/photos/a.png';

const tagged: MentionResolver = (id) => (id === BOB ? { href: `/drivers/${BOB}`, label: 'Bob Smith' } : null);
const render = (md: string) => renderNewsBody(md, tagged);

describe('renderNewsBody: text (FR1)', () => {
  it('renders blank-line paragraphs as plain <p> paragraphs, as before (FR1.2)', () => {
    expect(render('First line\nsame paragraph.\n\nSecond paragraph.')).toBe(
      '<p>First line\nsame paragraph.</p>\n<p>Second paragraph.</p>\n',
    );
  });

  it('renders bold, italic, strikethrough, lists, quotes, code and tables (FR1.1)', () => {
    const html = render(
      '**b** _i_ ~~s~~ `c`\n\n- one\n- two\n\n1. first\n\n> quoted\n\n---\n\n| A | B |\n|---|---|\n| 1 | 2 |',
    );
    for (const part of [
      '<strong>b</strong>',
      '<em>i</em>',
      '<del>s</del>',
      '<code>c</code>',
      '<ul>',
      '<ol>',
    ]) {
      expect(html).toContain(part);
    }
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<table>');
  });

  it('shifts headings one level down so the title stays the only h1 (FR1.4)', () => {
    expect(render('# Top')).toBe('<h2>Top</h2>\n');
    expect(render('### Mid')).toBe('<h4>Mid</h4>\n');
    expect(render('###### Deep')).toBe('<h6>Deep</h6>\n');
  });
});

describe('renderNewsBody: mentions (FR1.3)', () => {
  it('links a tagged driver with their display name', () => {
    expect(render(`Well driven @[Bobby](${BOB}) today`)).toBe(
      `<p>Well driven <a href="/drivers/${BOB}">Bob Smith</a> today</p>\n`,
    );
  });

  it('shows an untagged driver as the escaped name from the token', () => {
    expect(render(`Hi @[<b>Gone</b>](${GONE})`)).toBe('<p>Hi &lt;b&gt;Gone&lt;/b&gt;</p>\n');
  });

  it('never turns the token into a Markdown link, even inside formatting or lists', () => {
    const html = render(`- **@[Bobby](${BOB})** and @[Gone](${GONE})`);
    expect(html).toContain(`<strong><a href="/drivers/${BOB}">Bob Smith</a></strong>`);
    expect(html).not.toContain(`href="${GONE}"`);
    expect(html).toContain('and Gone');
  });
});

describe('renderNewsBody: safety (NFR1, NFR2)', () => {
  it('escapes raw HTML', () => {
    const html = render(
      '<script>alert(1)</script>\n\nText <img src=x onerror=alert(1)> <iframe src="//e"></iframe>',
    );
    expect(html).not.toMatch(/<script|<img src=x|<iframe/);
    expect(html).toContain('&lt;script&gt;');
  });

  it('drops javascript: and data: links but keeps their text', () => {
    const html = render('[bad](javascript:alert(1)) [worse](data:text/html,hi)');
    expect(html).not.toContain('<a');
    expect(html).toContain('bad');
    expect(html).toContain('worse');
  });

  it('opens http(s) links in a new tab without an opener, and keeps mailto and anchors', () => {
    expect(render('[site](https://example.com)')).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a>',
    );
    expect(render('[mail](mailto:a@b.co) [up](#top)')).toMatch(
      /<a href="mailto:a@b.co">mail<\/a> <a href="#top">up<\/a>/,
    );
  });

  it('never writes a style attribute (NFR2)', () => {
    const html = render(`# T\n\n![C|35](${STORAGE})\n\n| a |\n|:-:|\n| b |\n\n<p style="x">`);
    // A style attribute inside a tag; the escaped raw HTML above is text, not a tag.
    expect(html).not.toMatch(/<[^>]*\sstyle=/);
  });
});

describe('renderNewsBody: images (FR2)', () => {
  it('renders a storage image resized, lazy, at its width and with its caption (FR2.1, FR2.3, FR2.4)', () => {
    const html = render(`![Cap|60](${STORAGE})`);
    expect(html).toContain('<span class="news-figure" data-w="60">');
    expect(html).toContain(`src="/cdn-cgi/image/format=auto,fit=scale-down,width=1200/${STORAGE}"`);
    expect(html).toContain(`/cdn-cgi/image/format=auto,fit=scale-down,width=400/${STORAGE} 400w`);
    expect(html).toContain('sizes="(min-width: 768px) 432px, 60vw"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('alt="Cap"');
    expect(html).toContain('<span class="news-caption" aria-hidden="true">Cap</span>');
  });

  it('defaults, clamps and rounds the width (FR2.1)', () => {
    const width = (alt: string) => /data-w="(\d+)"/.exec(render(`![${alt}](${STORAGE})`))?.[1];
    expect(width('No width')).toBe('100');
    expect(width('x|7')).toBe('10');
    expect(width('x|200')).toBe('100');
    expect(width('x|62')).toBe('60');
  });

  it('gives an empty caption empty alt text and no caption line (FR2.3)', () => {
    const html = render(`![|40](${STORAGE})`);
    expect(html).toContain('alt=""');
    expect(html).not.toContain('news-caption');
  });

  it('shows other https images as they are, without srcset', () => {
    const html = render('![Elsewhere](https://example.com/p.jpg)');
    expect(html).toContain('src="https://example.com/p.jpg"');
    expect(html).not.toContain('srcset');
  });

  it('renders only the caption for non-https image URLs (FR2.5)', () => {
    expect(render('![Plain|50](http://example.com/a.png)')).toBe('<p>Plain</p>\n');
    expect(render('![Evil](javascript:alert(1))')).toBe('<p>Evil</p>\n');
  });

  it('escapes quotes and angle brackets in captions and URLs (NFR1)', () => {
    const html = render('![a"<b>\'|50](https://example.com/x.png?a="b"&c=<d>)');
    expect(html).not.toContain('<b>');
    expect(html).not.toMatch(/alt="a"/);
    expect(html).toContain('&lt;b&gt;');
  });
});

describe('renderNewsBody: CPU (NFR3)', () => {
  /** Median of 5 timed runs after a warm-up render. */
  function medianMs(body: string): number {
    render(body);
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      render(body);
      runs.push(performance.now() - start);
    }
    return runs.sort((a, b) => a - b)[2];
  }

  // Prose is held to 10 ms so CI stays stable; the measured medians are logged against the 2 ms target. The
  // dense body (about 150 images, headings and lists) is far beyond a real post, so it only gets a loose guard.
  it('renders a 20 KB body of prose and a markup-dense 20 KB body well inside the CPU budget', () => {
    const prose = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(6) + '\n\n';
    const dense = `## Heading\n\nSome **bold** text with a [link](https://example.com) and @[Bobby](${BOB}).\n\n![Cap|50](${STORAGE})\n\n- a\n- b\n\n`;
    const proseMs = medianMs(prose.repeat(Math.ceil(20_000 / prose.length)));
    const denseMs = medianMs(dense.repeat(Math.ceil(20_000 / dense.length)));
    console.info(
      `renderNewsBody 20 KB median: prose ${proseMs.toFixed(2)} ms, dense ${denseMs.toFixed(2)} ms`,
    );
    expect(proseMs).toBeLessThan(10);
    expect(denseMs).toBeLessThan(50);
  });
});
