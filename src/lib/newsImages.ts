/**
 * Inline news images: the upload rules shared by the editor and the upload endpoint, the storage path, and
 * the `![Caption|W](url)` syntax the body uses (W is a width in percent of the article column). Pure and
 * dependency-free, so the browser editor and the server use the same rules.
 */

export const NEWS_IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const NEWS_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export const NEWS_IMAGE_MIN_WIDTH = 10;
export const NEWS_IMAGE_MAX_WIDTH = 100;
export const NEWS_IMAGE_WIDTH_STEP = 5;

export type NewsImageCheck =
  { ok: true; ext: string } | { ok: false; code: 'missing' | 'type' | 'size'; message: string };

/** Whether a file may be uploaded as a news image, with a plain-English reason when it may not. */
export function checkNewsImage(file: { type: string; size: number } | null | undefined): NewsImageCheck {
  if (!file || file.size <= 0)
    return { ok: false, code: 'missing', message: 'Choose an image file to upload.' };
  const ext = NEWS_IMAGE_TYPES[file.type];
  if (!ext) return { ok: false, code: 'type', message: 'Images must be PNG, JPEG, WebP or GIF files.' };
  if (file.size > NEWS_IMAGE_MAX_BYTES) {
    return { ok: false, code: 'size', message: 'Images must be 5 MB or smaller.' };
  }
  return { ok: true, ext };
}

function randomHex(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * `news-body-<timestamp>-<8 hex>.<ext>` in the photos bucket. The random part keeps two uploads in the same
 * millisecond apart; `random` is a parameter so tests can pin it.
 */
export function newsImagePath(ext: string, now: number = Date.now(), random: string = randomHex()): string {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const hex = (random.toLowerCase().replace(/[^0-9a-f]/g, '') + '00000000').slice(0, 8);
  return `news-body-${Math.max(0, Math.trunc(now))}-${hex}.${safeExt}`;
}

/** A width snapped to the nearest 5 and kept within 10..100; anything unreadable is 100. */
export function clampImageWidth(width: number): number {
  if (!Number.isFinite(width)) return NEWS_IMAGE_MAX_WIDTH;
  const snapped = Math.round(width / NEWS_IMAGE_WIDTH_STEP) * NEWS_IMAGE_WIDTH_STEP;
  return Math.min(NEWS_IMAGE_MAX_WIDTH, Math.max(NEWS_IMAGE_MIN_WIDTH, snapped));
}

const WIDTH_SUFFIX = /\|\s*(\d{1,6})\s*$/;

/** Splits an image's alt text `Caption|W` into its caption and width; no `|W` means full width. */
export function parseImageAlt(alt: string): { caption: string; width: number } {
  const match = WIDTH_SUFFIX.exec(alt);
  if (!match) return { caption: alt.trim(), width: NEWS_IMAGE_MAX_WIDTH };
  return { caption: alt.slice(0, match.index).trim(), width: clampImageWidth(Number(match[1])) };
}

/** Brackets and line breaks would end the image syntax early, so captions drop them. */
function cleanCaption(caption: string): string {
  return caption.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
}

/** The body text for one image: `![Caption|W](url)`. */
export function formatImageMarkdown(caption: string, width: number, url: string): string {
  // Spaces and parentheses would end the URL part early, so they are percent-encoded.
  const safeUrl = url.replace(
    /[\s()]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
  return `![${cleanCaption(caption)}|${clampImageWidth(width)}](${safeUrl})`;
}

export interface BodyImage {
  caption: string;
  width: number;
  url: string;
  /** Index of the `!` in the body. */
  start: number;
  /** Index just after the closing `)`. */
  end: number;
}

const IMAGE_PATTERN = /!\[([^\]\n]*)\]\(([^()\s]+)\)/g;

/** Every image in a body in order, with the text range of its Markdown, for the editor's image list. */
export function findBodyImages(body: string): BodyImage[] {
  const images: BodyImage[] = [];
  for (const match of body.matchAll(IMAGE_PATTERN)) {
    const start = match.index ?? 0;
    images.push({ ...parseImageAlt(match[1]), url: match[2], start, end: start + match[0].length });
  }
  return images;
}
