import { restDelete, restGet, restPatch, restPost, type SupabaseEnv } from './client';
import { memoized } from '../requestMemo';
import { HIDDEN_DRIVER_NAME } from '../privacy';
import { isStoredLogoColour, type HexColour, type LayoutCategory } from '../circuitCategory';

// ---------------------------------------------------------------------------
// CALENDAR — circuits + events
// ---------------------------------------------------------------------------

// --- Circuits ------------------------------------------------------------

export interface Circuit {
  id: string;
  name: string;
  logo_url: string | null;
  location: string | null;
}

const CIRCUIT_SELECT = 'id,name,logo_url,location';

export function getCircuits(env: SupabaseEnv) {
  return memoized(env, 'getCircuits', [], () =>
    restGet<Circuit[]>(env, `circuits?select=${CIRCUIT_SELECT}&order=name.asc`),
  );
}

/**
 * Circuit coordinates (0098) for the Calendar map, in a separate failure-tolerant query so deploying before
 * the migration can't break CIRCUIT_SELECT's pages. Empty on failure.
 */
export async function getCircuitCoordinates(
  env: SupabaseEnv,
): Promise<{ id: string; latitude: number | null; longitude: number | null }[]> {
  try {
    return await restGet<{ id: string; latitude: number | null; longitude: number | null }[]>(
      env,
      'circuits?select=id,latitude,longitude',
    );
  } catch (err) {
    console.error('Failed to load circuit coordinates (is 0098_circuit_coordinates.sql applied?):', err);
    return [];
  }
}

/** Light, Dark, or a custom lower-case `#rrggbb` plate set on the circuit editor's Logo Background. */
export type LogoBackground = 'light' | 'dark' | HexColour;

/**
 * Per-circuit plate behind the track logo, for logos that vanish in one theme. Keyed by circuit id; separate
 * and failure-tolerant like getCircuitCoordinates. A value of any other shape is skipped, so it draws no plate.
 */
export async function getCircuitLogoBackgrounds(env: SupabaseEnv): Promise<Record<string, LogoBackground>> {
  try {
    const rows = await restGet<{ id: string; logo_background: string | null }[]>(
      env,
      'circuits?select=id,logo_background&logo_background=not.is.null',
    );
    const out: Record<string, LogoBackground> = {};
    for (const r of rows) {
      const bg = r.logo_background;
      if (bg === 'light' || bg === 'dark' || isStoredLogoColour(bg)) out[r.id] = bg;
    }
    return out;
  } catch (err) {
    console.error('Failed to load circuit logo backgrounds:', err);
    return {};
  }
}

/**
 * Attributes to spread onto a track-logo <img>: global.css draws the chosen plate behind it (see
 * `data-logo-bg`). A custom colour goes through `--logo-bg` only after the strict stored-colour check, so
 * nothing else can reach the inline style (it relies on the CSP setting no style-src). Empty when no plate.
 */
export function logoBgAttrs(bg: LogoBackground | null | undefined): Record<string, string> {
  if (bg === 'light' || bg === 'dark') return { 'data-logo-bg': bg };
  if (isStoredLogoColour(bg)) return { 'data-logo-bg': 'custom', style: `--logo-bg:${bg}` };
  return {};
}

export async function getCircuitById(env: SupabaseEnv, id: string) {
  const circuits = await restGet<Circuit[]>(
    env,
    `circuits?select=${CIRCUIT_SELECT}&id=eq.${encodeURIComponent(id)}`,
  );
  return circuits[0] ?? null;
}

export function createCircuit(
  env: SupabaseEnv,
  accessToken: string,
  data: Partial<Circuit> & {
    latitude?: number | null;
    longitude?: number | null;
    logo_background?: LogoBackground | null;
  },
) {
  return restPost<Circuit>(env, accessToken, 'circuits', data);
}

export function updateCircuit(
  env: SupabaseEnv,
  accessToken: string,
  id: string,
  data: Partial<Circuit> & {
    latitude?: number | null;
    longitude?: number | null;
    logo_background?: LogoBackground | null;
  },
) {
  return restPatch<Circuit>(env, accessToken, `circuits?id=eq.${encodeURIComponent(id)}`, data);
}

export function deleteCircuit(env: SupabaseEnv, accessToken: string, id: string) {
  return restDelete(env, accessToken, `circuits?id=eq.${encodeURIComponent(id)}`);
}

// --- Circuit layouts (lap records, see 0010_circuit_layouts.sql) -----------

export interface CircuitLayout {
  id: string;
  circuit_id: string;
  name: string;
  length_km: number | null;
  /** Raw seconds, to the nearest thousandth (e.g. 102.512) — as imported. Use `formatLapTime()` to display it as "01:42.512". */
  lap_record_seconds: number | null;
  lap_record_holder: string | null;
  lap_record_date: string | null; // 'YYYY-MM-DD'
  /** This specific layout's own image (e.g. its track map) — see 0021_circuit_layout_image.sql. Only shown when the parent circuit has no logo_url; use `layoutImageUrl()`. */
  image_url: string | null;
  /**
   * Admin-entered corner count (0022), for corners-per-incident (getSeasonDriverExtendedStats in
   * src/lib/results/extendedStats.ts); null until filled in.
   */
  corners: number | null;
  /** Track type (20261123120000); null until an admin sets it. Labels in src/lib/circuitCategory.ts. */
  category: LayoutCategory | null;
}

const CIRCUIT_LAYOUT_SELECT =
  'id,circuit_id,name,length_km,lap_record_seconds,lap_record_holder,lap_record_date,image_url,corners,category';

/** "1:42.512" from a raw seconds count (e.g. 102.512) — minutes are shown with no leading zero (per site-wide convention: no leading zeroes on lap records/times), while seconds/milliseconds keep their own fixed-width zero-padding since those are always exactly 2 and 3 digits within a minute. */
export function formatLapTime(seconds: number | null): string {
  if (seconds === null) return '—';
  const totalMs = Math.round(seconds * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${minutes}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/**
 * "Full Course" from the "N/A" sentinel some circuit layouts are stored
 * with (used when a circuit only has one configuration and no specific
 * layout name applies) — display-only, doesn't touch the stored value.
 */
export function displayLayoutName(name: string): string {
  return name === 'N/A' ? 'Full Course' : name;
}

/** The parent circuit's primary logo; a layout's own image is only a fallback for circuits that have no logo yet (or null if neither exists). */
export function layoutImageUrl(
  layout: Pick<CircuitLayout, 'image_url'>,
  circuit: Pick<Circuit, 'logo_url'> | null,
): string | null {
  return circuit?.logo_url ?? layout.image_url ?? null;
}

/**
 * Circuit image for an event: the circuit's logo first, the layout's image as fallback. events.layout is
 * plain text, so the layout is found by (circuit_id, name).
 */
export function eventImageUrl(
  event: { circuit_id: string | null; layout: string | null },
  circuit: Pick<Circuit, 'logo_url'> | null,
  layouts: Pick<CircuitLayout, 'circuit_id' | 'name' | 'image_url'>[],
): string | null {
  // HOLIDAY/IRACING events have no circuit_id, so this finds no layout and returns null.
  const matchedLayout = event.layout
    ? layouts.find((l) => l.circuit_id === event.circuit_id && l.name === event.layout)
    : undefined;
  return circuit?.logo_url ?? matchedLayout?.image_url ?? null;
}

/**
 * The 11-character video ID from any YouTube URL shape; videos are expected to be YouTube (Logan). Null
 * otherwise, so callers fall back to a plain link.
 */
export function youtubeVideoId(url: string): string | null {
  // youtube.com/live/ID is the Share link for a livestream, live and archived.
  const match = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  return match ? match[1] : null;
}

/** YouTube's predictable thumbnail URL for a video, or null if the ID couldn't be parsed out of the given URL — see youtubeVideoId. */
export function youtubeThumbnailUrl(url: string): string | null {
  const id = youtubeVideoId(url);
  return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null;
}

/**
 * "Chris Macdonald" from "Chris Macdonald5": iRacing appends a number to duplicate names. Display only; the
 * stored name must stay exactly as iRacing has it.
 */
export function displayDriverName(name: string): string {
  return name.replace(/\d+$/, '');
}

/**
 * "J. Smith" from "John (Michael) Smith": first initial and last token, so middle names can't be mistaken for
 * the surname. For the Standings Matrix's narrow Driver column.
 */
export function shortDriverName(name: string): string {
  // The masked views' stand-in name stays whole, not "H. Driver" (U4).
  if (name === HIDDEN_DRIVER_NAME) return name;
  const parts = displayDriverName(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return `${parts[0].charAt(0)}. ${parts[parts.length - 1]}`;
}

/** Words that belong to the surname after them: "Mike de Almeida" is "Mike" and "de Almeida". */
const SURNAME_PREFIXES = new Set(['da', 'de', 'del', 'den', 'der', 'di', 'du', 'la', 'le', 'van', 'von']);

/** A name on two lines. Middle names and initials stay with the first name; a one-word name has no last name. */
export function splitDriverName(name: string): { first: string; last: string } {
  const parts = displayDriverName(name).trim().split(/\s+/);
  let at = Math.max(1, parts.length - 1);
  while (at > 1 && SURNAME_PREFIXES.has(parts[at - 1].toLowerCase())) at--;
  return { first: parts.slice(0, at).join(' '), last: parts.slice(at).join(' ') };
}

/**
 * "August 5, 2026", the site's one date format. A bare 'YYYY-MM-DD' is read as a local date, because `new
 * Date()` takes it as UTC midnight and can show the previous day.
 */
export function formatDate(dateInput: string | null): string {
  if (!dateInput) return '—';
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput);
  const date = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(dateInput);
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

// One formatter for every call: toLocaleDateString builds a new one each time, which made a page's incident
// popup data cost about 0.05 ms per row (past-results NFR1.7).
const shortDateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Same date-parsing as formatDate, but an abbreviated month for tight columns (the roster's Signed Up column: "Sep 13, 2025" instead of "September 13, 2025"). Kept as its own function rather than a formatDate param so every existing formatDate call site is untouched. */
export function formatDateShort(dateInput: string | null): string {
  if (!dateInput) return '—';
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput);
  const date = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(dateInput);
  // Same text toLocaleDateString gave for a bad date, where format() would throw.
  if (Number.isNaN(date.getTime())) return 'Invalid Date';
  return shortDateFormat.format(date);
}

export function getCircuitLayouts(env: SupabaseEnv, circuitId: string) {
  return restGet<CircuitLayout[]>(
    env,
    `circuit_layouts_shown?select=${CIRCUIT_LAYOUT_SELECT}&circuit_id=eq.${encodeURIComponent(circuitId)}&order=name.asc`,
  );
}

/** Every layout for every circuit in one query — powers the public Circuits page, which needs all of them up front rather than one request per circuit. */
export function getAllCircuitLayouts(env: SupabaseEnv) {
  return memoized(env, 'getAllCircuitLayouts', [], () =>
    restGet<CircuitLayout[]>(
      env,
      `circuit_layouts_shown?select=${CIRCUIT_LAYOUT_SELECT}&order=circuit_id.asc,name.asc`,
    ),
  );
}

/** One layout by id — powers the Circuits page's per-row lazy detail fragment (src/pages/circuits/layout-detail/[layoutId].astro), which only needs the single layout a visitor just expanded rather than every layout on the site. */
export async function getCircuitLayoutById(env: SupabaseEnv, id: string) {
  const rows = await restGet<CircuitLayout[]>(
    env,
    `circuit_layouts_shown?select=${CIRCUIT_LAYOUT_SELECT}&id=eq.${encodeURIComponent(id)}`,
  );
  return rows[0] ?? null;
}

const LAYOUT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Each layout's own image_url by id, in one request (polls FR6.5): not layoutImageUrl, which prefers the
 * circuit logo. Through circuit_layouts_shown, the public read path. Empty on failure, so a poll still shows
 * its option names; the error is logged.
 */
export async function getLayoutImages(
  env: SupabaseEnv,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  const wanted = [...new Set(ids.filter((id) => LAYOUT_ID_PATTERN.test(id)))];
  const out = new Map<string, string | null>();
  if (wanted.length === 0) return out;
  try {
    const rows = await restGet<{ id: string; image_url: string | null }[]>(
      env,
      `circuit_layouts_shown?select=id,image_url&id=in.(${wanted.join(',')})`,
    );
    for (const row of rows) out.set(row.id, row.image_url ?? null);
  } catch (err) {
    console.error('Failed to load the layout images for a poll:', err);
  }
  return out;
}

/** The only columns the app writes on a layout: the lap record columns are never written (circuit-editor BR1.17). */
export type LayoutWrite = Partial<
  Pick<CircuitLayout, 'circuit_id' | 'name' | 'length_km' | 'corners' | 'category' | 'image_url'>
>;

export function createCircuitLayout(
  env: SupabaseEnv,
  accessToken: string,
  data: LayoutWrite & { circuit_id: string },
) {
  return restPost<CircuitLayout>(env, accessToken, 'circuit_layouts', data);
}

/** Resolves to undefined when the PATCH matched no row (the layout was deleted elsewhere). */
export function updateCircuitLayout(
  env: SupabaseEnv,
  accessToken: string,
  id: string,
  data: LayoutWrite,
): Promise<CircuitLayout | undefined> {
  return restPatch<CircuitLayout>(env, accessToken, `circuit_layouts?id=eq.${encodeURIComponent(id)}`, data);
}

export function deleteCircuitLayout(env: SupabaseEnv, accessToken: string, id: string) {
  return restDelete(env, accessToken, `circuit_layouts?id=eq.${encodeURIComponent(id)}`);
}

// --- Track guides (0053_track_guides.sql): any number of guide videos per layout, shown on the Media page
// ---

export interface TrackGuide {
  id: string;
  layout_id: string;
  title: string | null;
  url: string;
  sort_order: number;
}

const TRACK_GUIDE_SELECT = 'id,layout_id,title,url,sort_order';

export function getTrackGuidesForLayout(env: SupabaseEnv, layoutId: string) {
  return restGet<TrackGuide[]>(
    env,
    `track_guides?select=${TRACK_GUIDE_SELECT}&layout_id=eq.${encodeURIComponent(layoutId)}&order=sort_order.asc,created_at.asc`,
  );
}

/** Every track guide for every layout in one query — powers the public Media page's Track Guide filter, which needs all of them up front (grouped by layout in memory) rather than one request per layout. */
export function getAllTrackGuides(env: SupabaseEnv) {
  return restGet<TrackGuide[]>(
    env,
    `track_guides?select=${TRACK_GUIDE_SELECT}&order=layout_id.asc,sort_order.asc,created_at.asc`,
  );
}

export function createTrackGuide(env: SupabaseEnv, accessToken: string, data: Partial<TrackGuide>) {
  return restPost<TrackGuide>(env, accessToken, 'track_guides', data);
}

export function deleteTrackGuide(env: SupabaseEnv, accessToken: string, id: string) {
  return restDelete(env, accessToken, `track_guides?id=eq.${encodeURIComponent(id)}`);
}
