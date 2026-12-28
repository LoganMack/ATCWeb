import { describe, expect, it } from 'vitest';
import {
  NEWS_IMAGE_MAX_BYTES,
  checkNewsImage,
  findBodyImages,
  formatImageMarkdown,
  newsImagePath,
  parseImageAlt,
} from '../../src/lib/newsImages';

const file = (type: string, size: number) => new File([new Uint8Array(size)], 'x', { type });

describe('checkNewsImage (FR3.3, FR4.2)', () => {
  it('accepts PNG, JPEG, WebP and GIF up to 5 MB', () => {
    expect(checkNewsImage(file('image/png', 10))).toEqual({ ok: true, ext: 'png' });
    expect(checkNewsImage(file('image/jpeg', 10))).toEqual({ ok: true, ext: 'jpg' });
    expect(checkNewsImage(file('image/webp', 10))).toEqual({ ok: true, ext: 'webp' });
    expect(checkNewsImage(file('image/gif', NEWS_IMAGE_MAX_BYTES))).toEqual({ ok: true, ext: 'gif' });
  });

  it('refuses other types, empty or missing files and files over 5 MB, with a message', () => {
    expect(checkNewsImage(file('image/svg+xml', 10))).toMatchObject({ ok: false, code: 'type' });
    expect(checkNewsImage(file('image/png', 0))).toMatchObject({ ok: false, code: 'missing' });
    expect(checkNewsImage(null)).toMatchObject({ ok: false, code: 'missing' });
    const big = checkNewsImage(file('image/png', NEWS_IMAGE_MAX_BYTES + 1));
    expect(big).toMatchObject({ ok: false, code: 'size' });
    expect(big.ok ? '' : big.message).toMatch(/5 MB/);
  });
});

describe('newsImagePath (FR4.2)', () => {
  it('builds news-body-<timestamp>-<8 hex>.<ext>', () => {
    expect(newsImagePath('png', 1765800000000, 'deadBEEF')).toBe('news-body-1765800000000-deadbeef.png');
  });

  it('makes a random 8-hex part by default and cleans odd input', () => {
    expect(newsImagePath('jpg')).toMatch(/^news-body-\d+-[0-9a-f]{8}\.jpg$/);
    expect(newsImagePath('../p ng', 5, 'zz12')).toBe('news-body-5-12000000.png');
  });
});

describe('image syntax (FR2.1, FR3.5)', () => {
  it('parses caption and width, defaulting, clamping and rounding the width', () => {
    expect(parseImageAlt('Start line|60')).toEqual({ caption: 'Start line', width: 60 });
    expect(parseImageAlt('No width')).toEqual({ caption: 'No width', width: 100 });
    expect(parseImageAlt('|7')).toEqual({ caption: '', width: 10 });
    expect(parseImageAlt('a|b|62')).toEqual({ caption: 'a|b', width: 60 });
    expect(parseImageAlt('x|200')).toEqual({ caption: 'x', width: 100 });
  });

  it('formats image Markdown that parses back to the same values', () => {
    const md = formatImageMarkdown('Pit [lane]\nexit', 43, 'https://e.com/a b(1).png');
    expect(md).toBe('![Pit lane exit|45](https://e.com/a%20b%281%29.png)');
    expect(findBodyImages(md)).toEqual([
      {
        caption: 'Pit lane exit',
        width: 45,
        url: 'https://e.com/a%20b%281%29.png',
        start: 0,
        end: md.length,
      },
    ]);
  });

  it('finds every image with its text range, so one can be rewritten in place', () => {
    const body = 'Intro\n\n![A|50](https://e.com/1.png)\n\ntext ![](https://e.com/2.png) end';
    const images = findBodyImages(body);
    expect(images.map((i) => [i.caption, i.width, i.url])).toEqual([
      ['A', 50, 'https://e.com/1.png'],
      ['', 100, 'https://e.com/2.png'],
    ]);
    const second = images[1];
    const updated =
      body.slice(0, second.start) + formatImageMarkdown('B', 30, second.url) + body.slice(second.end);
    expect(updated).toBe('Intro\n\n![A|50](https://e.com/1.png)\n\ntext ![B|30](https://e.com/2.png) end');
    expect(findBodyImages(updated)[1]).toMatchObject({ caption: 'B', width: 30 });
  });
});
