/**
 * Media > Graphics: categories, download links and upload rules. Pure (no database import), so the public
 * fragment, the admin page and tests share it. The category keys match media_graphics_category_check.
 */

export const GRAPHIC_CATEGORIES = [
  { slug: 'paint-decals', label: 'Paint Decals' },
  { slug: 'logos', label: 'Logos' },
  { slug: 'posters', label: 'Posters' },
  { slug: 'misc', label: 'Misc' },
] as const;

export type GraphicCategory = (typeof GRAPHIC_CATEGORIES)[number]['slug'];

export const DEFAULT_GRAPHIC_CATEGORY: GraphicCategory = 'paint-decals';

export function isGraphicCategory(value: unknown): value is GraphicCategory {
  return GRAPHIC_CATEGORIES.some((c) => c.slug === value);
}

/** The category a `?category=` value names; Paint Decals when it is missing or unknown. */
export function parseGraphicCategory(param: string | null | undefined): GraphicCategory {
  return isGraphicCategory(param) ? param : DEFAULT_GRAPHIC_CATEGORY;
}

export function graphicCategoryLabel(slug: string): string {
  return GRAPHIC_CATEGORIES.find((c) => c.slug === slug)?.label ?? slug;
}

/** The Graphics tab's address for one category. */
export function graphicCategoryHref(slug: GraphicCategory): string {
  return `/media?tab=graphics&category=${slug}`;
}

/** Where an old `/media?tab=posters` link now goes, or null when the address needs no redirect. */
export function mediaTabRedirect(searchParams: URLSearchParams): string | null {
  return searchParams.get('tab') === 'posters' ? graphicCategoryHref('posters') : null;
}

/** The lower-case extension of a URL's last path segment, or '' when it has none. */
function urlExtension(url: string): string {
  const path = url.split(/[?#]/)[0];
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  if (dot <= 0) return '';
  const ext = last.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}

// Characters Windows and macOS refuse in file names; control characters are dropped separately.
const ILLEGAL_FILE_NAME_CHARS = /[\\/:*?"<>|]/g;

function isControlChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code < 32 || code === 127;
}

/** The saved file's name: the title without characters file names cannot hold, plus the file's extension. */
export function graphicDownloadName(title: string, fileUrl: string): string {
  const cleaned = [...title.replace(ILLEGAL_FILE_NAME_CHARS, '')]
    .map((ch) => (isControlChar(ch) ? ' ' : ch))
    .join('');
  const base = cleaned
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '');
  const ext = urlExtension(fileUrl);
  const name = base || 'graphic';
  return ext ? `${name}.${ext}` : name;
}

/**
 * The original file's address with Supabase Storage's `download=<name>` option, which makes the browser save
 * it under that name. The file sits on another host, so a plain `download` attribute alone would be ignored.
 */
export function graphicDownloadUrl(graphic: {
  title: string;
  image_url: string;
  file_url: string | null;
}): string {
  const fileUrl = graphic.file_url || graphic.image_url;
  const separator = fileUrl.includes('?') ? '&' : '?';
  return `${fileUrl}${separator}download=${encodeURIComponent(graphicDownloadName(graphic.title, fileUrl))}`;
}

const PREVIEW_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const PREVIEW_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];

/** A PNG, JPEG or WebP image, which can be the item's own preview. */
export function isPreviewableImage(file: { name: string; type: string }): boolean {
  if (PREVIEW_TYPES.includes(file.type.toLowerCase())) return true;
  return PREVIEW_EXTENSIONS.includes(urlExtension(file.name));
}

/** A safe storage extension for an uploaded file: its own, else one from its type, else `bin`. */
export function graphicFileExtension(file: { name: string; type: string }): string {
  const own = urlExtension(file.name);
  if (own) return own;
  const byType: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  return byType[file.type.toLowerCase()] ?? 'bin';
}

function hasContent(file: unknown): file is File {
  return file instanceof File && file.size > 0;
}

/** Why an Add Graphic form cannot be saved, or null when it can. */
export function validateGraphicUpload(input: {
  title: string;
  category: string;
  file: unknown;
  preview: unknown;
}): string | null {
  const missing: string[] = [];
  if (!input.title.trim()) missing.push('a title');
  if (!isGraphicCategory(input.category)) missing.push('a category');
  if (!hasContent(input.file)) missing.push('a file');
  if (missing.length > 0)
    return `Please add ${missing.join(', ')}. A title, a category and a file are required.`;

  const file = input.file as File;
  if (hasContent(input.preview)) {
    if (!isPreviewableImage(input.preview)) return 'The preview must be a PNG, JPEG or WebP image.';
  } else if (!isPreviewableImage(file)) {
    return 'This file is not a PNG, JPEG or WebP image, so it needs a preview image too.';
  }
  return null;
}
