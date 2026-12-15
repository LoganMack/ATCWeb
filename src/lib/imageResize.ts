/**
 * Cloudflare image resizing URLs for Supabase Storage images. Dependency-free so browser scripts (the news
 * editor's preview) can use it without pulling in the database client; src/lib/db/drivers.ts re-exports it.
 */

/**
 * A Supabase Storage image through Cloudflare Image Transformations (`/cdn-cgi/image/...`, `format=auto`),
 * resized at the edge. Needs Transformations enabled and the Storage host allow-listed (dashboard, once).
 * Root-relative, so it works on any deployment but 404s under `astro dev`; other URLs, or no size, pass
 * through.
 */
export function resizedImageUrl(
  url: string | null | undefined,
  options: { width?: number; height?: number },
): string | null {
  if (!url) return null;
  if (!url.includes('.supabase.co/storage/v1/object/public/')) return url;
  if (!options.width && !options.height) return url;

  const params = ['format=auto', 'fit=scale-down'];
  if (options.width) params.push(`width=${options.width}`);
  if (options.height) params.push(`height=${options.height}`);
  return `/cdn-cgi/image/${params.join(',')}/${url}`;
}

/**
 * A `srcset` of resizedImageUrl at each width, so the browser fetches the one that fits the displayed size.
 * Null when resizedImageUrl would pass the URL through, so callers fall back to a plain `src`.
 */
export function resizedImageSrcset(url: string | null | undefined, widths: number[]): string | null {
  if (!url || resizedImageUrl(url, { width: 1 }) === url) return null;
  return widths.map((w) => `${resizedImageUrl(url, { width: w })} ${w}w`).join(', ');
}
