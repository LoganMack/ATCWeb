/**
 * Media > Graphics rules (src/lib/mediaGraphics.ts; FR3.2, FR3.3, FR4.1-FR4.3, FR5.2, FR6.2-FR6.4): the
 * categories and their default, download names and links, upload validation and the old Posters redirect.
 */
import { describe, expect, it } from 'vitest';
import {
  GRAPHIC_CATEGORIES,
  graphicCategoryLabel,
  graphicDownloadName,
  graphicDownloadUrl,
  graphicFileExtension,
  isPreviewableImage,
  mediaTabRedirect,
  parseGraphicCategory,
  validateGraphicUpload,
} from '../../src/lib/mediaGraphics';
import { cacheKeyUrl } from '../../src/lib/edgeCache';

const STORAGE = 'https://project.supabase.co/storage/v1/object/public/photos';

function file(name: string, type: string, bytes = 'x'): File {
  return new File([bytes], name, { type });
}

describe('graphic categories', () => {
  it('lists Paint Decals, Logos, Posters and Misc in that order', () => {
    expect(GRAPHIC_CATEGORIES.map((c) => c.slug)).toEqual(['paint-decals', 'logos', 'posters', 'misc']);
    expect(GRAPHIC_CATEGORIES.map((c) => c.label)).toEqual(['Paint Decals', 'Logos', 'Posters', 'Misc']);
    expect(graphicCategoryLabel('paint-decals')).toBe('Paint Decals');
  });

  it('keeps a known category and falls back to Paint Decals for missing or unknown ones', () => {
    expect(parseGraphicCategory('logos')).toBe('logos');
    expect(parseGraphicCategory('posters')).toBe('posters');
    for (const value of [null, undefined, '', 'Logos', 'wallpapers', 'paint decals']) {
      expect(parseGraphicCategory(value)).toBe('paint-decals');
    }
  });
});

describe('graphicDownloadName', () => {
  it('uses the title and keeps the file extension', () => {
    expect(graphicDownloadName('ATC19 Round 1 Poster', `${STORAGE}/media-graphic-1.png`)).toBe(
      'ATC19 Round 1 Poster.png',
    );
    expect(graphicDownloadName('Car Decals', `${STORAGE}/media-graphic-2.ZIP`)).toBe('Car Decals.zip');
  });

  it('removes characters file names cannot hold', () => {
    expect(graphicDownloadName('A/B\\C:D*E?F"G<H>I|J', `${STORAGE}/x.tga`)).toBe('ABCDEFGHIJ.tga');
    expect(graphicDownloadName('  Two\tlines\nhere  ', `${STORAGE}/x.pdf`)).toBe('Two lines here.pdf');
  });

  it('falls back to "graphic" for an empty title and adds no extension when the file has none', () => {
    expect(graphicDownloadName('', `${STORAGE}/x.png`)).toBe('graphic.png');
    expect(graphicDownloadName('???', `${STORAGE}/x.png`)).toBe('graphic.png');
    expect(graphicDownloadName('Logo', `${STORAGE}/noextension`)).toBe('Logo');
  });
});

describe('graphicDownloadUrl', () => {
  it('downloads the original image when there is no separate file, never the resized preview', () => {
    const url = graphicDownloadUrl({
      title: 'Round 1 Poster',
      image_url: `${STORAGE}/p.png`,
      file_url: null,
    });
    expect(url).toBe(`${STORAGE}/p.png?download=Round%201%20Poster.png`);
    expect(url).not.toContain('/cdn-cgi/image/');
  });

  it('prefers the separate file over the preview image', () => {
    const url = graphicDownloadUrl({
      title: 'Decal Pack',
      image_url: `${STORAGE}/p.png`,
      file_url: `${STORAGE}/f.zip`,
    });
    expect(url).toBe(`${STORAGE}/f.zip?download=Decal%20Pack.zip`);
  });

  it('encodes the name and appends to an existing query', () => {
    const url = graphicDownloadUrl({ title: 'A & B #1', image_url: `${STORAGE}/p.png?v=2`, file_url: null });
    expect(url).toBe(`${STORAGE}/p.png?v=2&download=${encodeURIComponent('A & B #1.png')}`);
  });
});

describe('upload checks', () => {
  it('recognises PNG, JPEG and WebP by type or extension', () => {
    expect(isPreviewableImage(file('a.png', 'image/png'))).toBe(true);
    expect(isPreviewableImage(file('a.JPG', ''))).toBe(true);
    expect(isPreviewableImage(file('a.webp', 'image/webp'))).toBe(true);
    expect(isPreviewableImage(file('a.tga', 'image/x-tga'))).toBe(false);
    expect(isPreviewableImage(file('a.zip', 'application/zip'))).toBe(false);
  });

  it('picks a safe storage extension', () => {
    expect(graphicFileExtension(file('Decal.TGA', ''))).toBe('tga');
    expect(graphicFileExtension(file('noext', 'image/jpeg'))).toBe('jpg');
    expect(graphicFileExtension(file('noext', ''))).toBe('bin');
  });

  it('accepts an image alone and a non-image file with an image preview', () => {
    expect(
      validateGraphicUpload({
        title: 'Poster',
        category: 'posters',
        file: file('p.png', 'image/png'),
        preview: null,
      }),
    ).toBeNull();
    expect(
      validateGraphicUpload({
        title: 'Decals',
        category: 'paint-decals',
        file: file('d.zip', 'application/zip'),
        preview: file('d.png', 'image/png'),
      }),
    ).toBeNull();
  });

  it('says what is missing', () => {
    const message = validateGraphicUpload({ title: ' ', category: 'wallpapers', file: null, preview: null });
    expect(message).toContain('a title');
    expect(message).toContain('a category');
    expect(message).toContain('a file');
    expect(
      validateGraphicUpload({
        title: 'Empty',
        category: 'logos',
        file: file('e.png', 'image/png', ''),
        preview: null,
      }),
    ).toContain('a file');
  });

  it('refuses a non-image file without a preview, and a preview that is not an image', () => {
    expect(
      validateGraphicUpload({
        title: 'Decal',
        category: 'paint-decals',
        file: file('d.tga', ''),
        preview: null,
      }),
    ).toMatch(/needs a preview image/);
    expect(
      validateGraphicUpload({
        title: 'Decal',
        category: 'paint-decals',
        file: file('d.tga', ''),
        preview: file('d.pdf', 'application/pdf'),
      }),
    ).toMatch(/preview must be a PNG, JPEG or WebP/);
  });
});

describe('edge cache key for the Graphics tab', () => {
  it('keeps a known category so each category gets its own copy, and drops an unknown one', () => {
    const key = (query: string) => cacheKeyUrl(new URL(`https://atc.example/media/fragment?${query}`));
    expect(key('tab=graphics&category=logos')).toBe(
      'https://atc.example/media/fragment?category=logos&tab=graphics',
    );
    expect(key('tab=graphics&category=wallpapers')).toBe('https://atc.example/media/fragment?tab=graphics');
    expect(cacheKeyUrl(new URL('https://atc.example/media?tab=graphics&category=posters'))).toBe(
      'https://atc.example/media?category=posters&tab=graphics',
    );
  });
});

describe('mediaTabRedirect', () => {
  it('sends the old Posters tab to Graphics > Posters', () => {
    expect(mediaTabRedirect(new URLSearchParams('tab=posters'))).toBe('/media?tab=graphics&category=posters');
  });

  it('leaves every other address alone', () => {
    for (const query of ['', 'tab=videos', 'tab=graphics&category=logos', 'tab=race-photos']) {
      expect(mediaTabRedirect(new URLSearchParams(query))).toBeNull();
    }
  });
});
