import { restDelete, restGet, writeHeaders, type SupabaseEnv } from './client';
import { memoized } from '../requestMemo';
import {
  BANNER_OPACITY_DEFAULT,
  BANNER_OPACITY_KEY,
  parseBannerOpacity,
  siteSettingValue,
} from '../siteSettings';

// --- Car logos (see 0009_car_logos.sql) -------------------------------

export interface CarLogo {
  car_name: string;
  logo_url: string;
}

/** Every configured car logo, keyed by the car's exact name (matches `curated_race_results.car_name`). */
export function getCarLogos(env: SupabaseEnv) {
  return memoized(env, 'getCarLogos', [], () =>
    restGet<CarLogo[]>(env, 'car_logos?select=car_name,logo_url&order=car_name.asc'),
  );
}

/** Upserts one car's logo (by car_name). */
export async function upsertCarLogo(env: SupabaseEnv, accessToken: string, data: CarLogo) {
  const res = await fetch(`${env.url}/rest/v1/car_logos?on_conflict=car_name`, {
    method: 'POST',
    headers: writeHeaders(env, accessToken, { Prefer: 'return=representation,resolution=merge-duplicates' }),
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Supabase upsert error ${res.status} on car_logos: ${await res.text()}`);
  const rows = (await res.json()) as CarLogo[];
  return rows[0];
}

export function deleteCarLogo(env: SupabaseEnv, accessToken: string, carName: string) {
  return restDelete(env, accessToken, `car_logos?car_name=eq.${encodeURIComponent(carName)}`);
}

/** Distinct car names currently in use — each driver's current `car` field, deduped. A pragmatic stand-in for "every car found in the data": querying curated_race_results (an external, potentially huge, pipeline table) for truly distinct historical car names isn't practical over plain PostgREST. Cars that only ever appeared in past seasons and aren't any current driver's car can still be configured by typing the name directly in the admin form. */
export async function getDistinctDriverCarNames(env: SupabaseEnv): Promise<string[]> {
  const drivers = await restGet<{ car: string | null }[]>(env, 'drivers?select=car');
  const names = new Set<string>();
  for (const d of drivers) {
    if (d.car && d.car.trim()) names.add(d.car.trim());
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

// --- Page banners (0024_season_logos_and_page_banners.sql) ---
// One optional background image per public page, keyed by the app's own `page_key` (src/lib/pageBanners.ts).
// No row means no banner.

export interface PageBannerRow {
  page_key: string;
  image_url: string;
}

/** Every configured page banner. Small table — callers just filter/`.find()` this in memory rather than querying per page_key. */
export function getPageBanners(env: SupabaseEnv) {
  return restGet<PageBannerRow[]>(env, 'page_banners?select=page_key,image_url');
}

/** Upserts one page's banner image (by page_key). */
export async function upsertPageBanner(env: SupabaseEnv, accessToken: string, data: PageBannerRow) {
  const res = await fetch(`${env.url}/rest/v1/page_banners?on_conflict=page_key`, {
    method: 'POST',
    headers: writeHeaders(env, accessToken, { Prefer: 'return=representation,resolution=merge-duplicates' }),
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Supabase upsert error ${res.status} on page_banners: ${await res.text()}`);
  const rows = (await res.json()) as PageBannerRow[];
  return rows[0];
}

export function deletePageBanner(env: SupabaseEnv, accessToken: string, pageKey: string) {
  return restDelete(env, accessToken, `page_banners?page_key=eq.${encodeURIComponent(pageKey)}`);
}

// --- Site settings (0026_site_settings.sql) ---
// Key/value table for one-off site-wide values; today the driver probation/inactivity thresholds (keys in
// src/lib/siteSettings.ts).

export interface SiteSettingRow {
  setting_key: string;
  value: string | null;
}

/** Every configured site setting. Small table — callers just `.find()` this in memory rather than querying per key. */
export function getSiteSettings(env: SupabaseEnv) {
  return restGet<SiteSettingRow[]>(env, 'site_settings?select=setting_key,value');
}

/** The banner photos' opacity in percent. A missing, bad or unreadable setting is 100, so a banner always shows. */
export async function loadBannerOpacity(env: SupabaseEnv): Promise<number> {
  try {
    const rows = await restGet<SiteSettingRow[]>(
      env,
      `site_settings?select=setting_key,value&setting_key=eq.${BANNER_OPACITY_KEY}`,
    );
    return parseBannerOpacity(siteSettingValue(rows, BANNER_OPACITY_KEY)) ?? BANNER_OPACITY_DEFAULT;
  } catch (err) {
    console.error('Failed to load the banner opacity:', err);
    return BANNER_OPACITY_DEFAULT;
  }
}

/** Upserts one setting (by setting_key). Pass value: null to clear it back to "unset" without deleting the row. */
export async function upsertSiteSetting(env: SupabaseEnv, accessToken: string, data: SiteSettingRow) {
  const res = await fetch(`${env.url}/rest/v1/site_settings?on_conflict=setting_key`, {
    method: 'POST',
    headers: writeHeaders(env, accessToken, { Prefer: 'return=representation,resolution=merge-duplicates' }),
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Supabase upsert error ${res.status} on site_settings: ${await res.text()}`);
  const rows = (await res.json()) as SiteSettingRow[];
  return rows[0];
}

// --- Storage (team logos, driver photos, page banners, import spreadsheets) -

/**
 * Uploads to a public Storage bucket and returns the public URL; `x-upsert` overwrites in place. The
 * 'imports' bucket (0051) keeps each bulk import's spreadsheet for its activity log download link.
 */
export async function uploadToStorage(
  env: SupabaseEnv,
  accessToken: string,
  bucket: 'logos' | 'photos' | 'banners' | 'imports' | 'poll-images',
  path: string,
  file: File,
): Promise<string> {
  const res = await fetch(`${env.url}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': file.type || 'application/octet-stream',
      'x-upsert': 'true',
    },
    body: file,
  });
  if (!res.ok) {
    throw new Error(`Storage upload failed (${res.status}): ${await res.text()}`);
  }
  return `${env.url}/storage/v1/object/public/${bucket}/${path}`;
}

/**
 * Storage's bulk delete, as the token's account. True when Storage accepted the request (objects already
 * gone count as deleted); false on any failure, which callers log, since file cleanup is best effort.
 */
export async function deleteFromStorage(
  env: SupabaseEnv,
  accessToken: string,
  bucket: 'poll-images',
  paths: readonly string[],
): Promise<boolean> {
  if (paths.length === 0) return true;
  try {
    const res = await fetch(`${env.url}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers: writeHeaders(env, accessToken),
      body: JSON.stringify({ prefixes: paths }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The file paths directly in one folder of a bucket (up to 1000), as `<folder>/<name>`. Throws on failure. */
export async function listStorageFolder(
  env: SupabaseEnv,
  accessToken: string,
  bucket: 'poll-images',
  folder: string,
): Promise<string[]> {
  const res = await fetch(`${env.url}/storage/v1/object/list/${bucket}`, {
    method: 'POST',
    headers: writeHeaders(env, accessToken),
    body: JSON.stringify({ prefix: folder, limit: 1000, offset: 0 }),
  });
  if (!res.ok) throw new Error(`Storage list failed (${res.status}): ${await res.text()}`);
  const items = (await res.json()) as { name?: unknown; id?: unknown }[];
  // Sub-folders come back with a null id; only files are returned.
  return items
    .filter(
      (item) => typeof item.name === 'string' && item.id !== null && item.name !== '.emptyFolderPlaceholder',
    )
    .map((item) => `${folder}/${item.name as string}`);
}
