/**
 * Lap-chart data access (lap-chart-results FR1-FR3). Public reads go through the masked view
 * session_lap_charts_shown (BR3.1); writes go through the SECURITY DEFINER functions with the admin's own
 * token, so the database decides who may save or delete (BR1.1). The gzipped original lives in the private
 * lap-charts bucket (BR1.9).
 */
import { restGet, restGetAll, withAccessToken, writeHeaders, type SupabaseEnv } from './client';
import type {
  DriverLapSummary,
  DriverLaps,
  LapChartIndexEntry,
  LapChartKey,
  LapChartPayload,
  LapChartSession,
  MatchDriver,
  MatchTarget,
} from '../lapCharts/types';
import type { LapChartSaveInput } from '../lapCharts/validate';
import privacyReads from '../privacyReads.json';

export const LAP_CHART_BUCKET = 'lap-charts';

// The masked view's select strings are shared with the CI embed check (privacyReads.json), which runs each
// one as anon and as an admin.
const VIEW = privacyReads.lapChartIndex.path;
const INDEX_SELECT = privacyReads.lapChartIndex.select;
const CHART_SELECT = privacyReads.lapChartSession.select;
const KEYS_SELECT = privacyReads.lapChartKeys.select;

interface IndexRow {
  session: LapChartSession;
  race_number: number;
  version: number;
  uploaded_at: string;
  summaries: DriverLapSummary[] | null;
}

/** The round's lap charts without their laps: which sessions have one, and the pit counts (WF3 step 1). */
export async function getRoundLapChartIndex(env: SupabaseEnv, subsessionId: number): Promise<LapChartIndexEntry[]> {
  const rows = await restGet<IndexRow[]>(
    env,
    `${VIEW}?select=${INDEX_SELECT}&subsession_id=eq.${subsessionId}&order=session.asc,race_number.asc`,
  );
  return rows.map((r) => ({
    session: r.session,
    raceNumber: r.race_number,
    version: r.version,
    uploadedAt: r.uploaded_at,
    summaries: Array.isArray(r.summaries) ? r.summaries : [],
  }));
}

/** One session's full record for laps.json, or null when it has none. */
export async function getSessionLapChart(
  env: SupabaseEnv,
  subsessionId: number,
  key: LapChartKey,
): Promise<LapChartPayload | null> {
  const rows = await restGet<
    { session: LapChartSession; race_number: number; version: number; lap_count: number; drivers: DriverLaps[] }[]
  >(
    env,
    `${VIEW}?select=${CHART_SELECT}&subsession_id=eq.${subsessionId}` +
      `&session=eq.${key.session}&race_number=eq.${key.raceNumber}`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    session: row.session,
    race_number: row.race_number,
    version: row.version,
    lap_count: row.lap_count,
    drivers: Array.isArray(row.drivers) ? row.drivers : [],
  };
}

/** The cache-busting value for a laps.json URL: a delete then a re-upload never reuses a key. */
export function lapChartUrlVersion(entry: Pick<LapChartIndexEntry, 'version' | 'uploadedAt'>): string {
  const at = Date.parse(entry.uploadedAt);
  return `${entry.version}-${Number.isFinite(at) ? Math.floor(at / 1000) : 0}`;
}

// --- Matching (BR1.4, BR1.5) -------------------------------------------------------------------------

interface RaceRow {
  subsession_id: number;
  race_number: number;
  cust_id: number;
  finish_position: number | null;
  laps_complete: number | null;
  best_lap_ten_thousandths: number | null;
}

interface QualRow {
  subsession_id: number;
  cust_id: number;
  qual_position: number | null;
  best_lap_ten_thousandths: number | null;
}

interface PracticeRow {
  subsession_id: number;
  cust_id: number;
  best_lap_ten_thousandths: number | null;
  laps: number | null;
}

/**
 * Every session of the given rounds with its stored results, read as the admin (who sees real ids through
 * the shown views). A round missing from the result has no curated_rounds row.
 */
export async function getMatchTargets(
  env: SupabaseEnv,
  accessToken: string,
  subsessionIds: number[],
): Promise<Map<number, MatchTarget[]>> {
  const ids = [...new Set(subsessionIds.filter((id) => Number.isSafeInteger(id) && id !== 0))].slice(0, 50);
  const out = new Map<number, MatchTarget[]>();
  if (ids.length === 0) return out;
  const admin = withAccessToken(env, accessToken);
  const list = ids.join(',');
  const [rounds, races, quals, practices, charts] = await Promise.all([
    restGet<{ subsession_id: number }[]>(admin, `curated_rounds?select=subsession_id&subsession_id=in.(${list})`),
    restGetAll<RaceRow>(
      admin,
      `curated_race_results_shown?select=subsession_id,race_number,cust_id,finish_position,laps_complete,best_lap_ten_thousandths` +
        `&subsession_id=in.(${list})&order=subsession_id.asc,race_number.asc,finish_position.asc`,
    ),
    restGetAll<QualRow>(
      admin,
      `curated_qualifying_shown?select=subsession_id,cust_id,qual_position,best_lap_ten_thousandths&subsession_id=in.(${list})`,
    ),
    restGetAll<PracticeRow>(
      admin,
      `curated_practice_results_shown?select=subsession_id,cust_id,best_lap_ten_thousandths,laps&subsession_id=in.(${list})`,
    ),
    restGet<{ subsession_id: number; session: LapChartSession; race_number: number }[]>(
      admin,
      `${VIEW}?select=${KEYS_SELECT}&subsession_id=in.(${list})`,
    ),
  ]);
  const charted = new Set(charts.map((c) => `${c.subsession_id}:${c.session}:${c.race_number}`));
  for (const { subsession_id: id } of rounds) {
    const target = (session: LapChartSession, raceNumber: number, rows: MatchDriver[]): MatchTarget => ({
      subsessionId: id,
      session,
      raceNumber,
      hasChart: charted.has(`${id}:${session}:${raceNumber}`),
      rows,
    });
    const raceNumbers = new Set<number>([1]);
    for (const r of races) if (r.subsession_id === id) raceNumbers.add(r.race_number);
    for (const c of charts) if (c.subsession_id === id && c.session === 'race') raceNumbers.add(c.race_number);
    const targets: MatchTarget[] = [
      target(
        'practice',
        0,
        practices
          .filter((p) => p.subsession_id === id)
          .map((p) => ({ cust_id: p.cust_id, finish: null, laps: p.laps, best: p.best_lap_ten_thousandths })),
      ),
      target(
        'qualifying',
        0,
        quals
          .filter((q) => q.subsession_id === id)
          .map((q) => ({ cust_id: q.cust_id, finish: q.qual_position, laps: null, best: q.best_lap_ten_thousandths })),
      ),
      ...[...raceNumbers]
        .sort((a, b) => a - b)
        .map((n) =>
          target(
            'race',
            n,
            races
              .filter((r) => r.subsession_id === id && r.race_number === n)
              .map((r) => ({
                cust_id: r.cust_id,
                finish: r.finish_position,
                laps: r.laps_complete,
                best: r.best_lap_ten_thousandths,
              })),
          ),
        ),
    ];
    out.set(id, targets);
  }
  return out;
}

// --- Writes (BR1.1, BR1.3, BR1.7-BR1.9) -----------------------------------------------------------------

export type LapChartErrorCode = 'NOT_ALLOWED' | 'INVALID' | 'NOT_FOUND' | 'STALE' | 'FILES_MISSING' | 'UNKNOWN';

export type LapChartFailure = { ok: false; code: LapChartErrorCode; status: number; message: string };

/**
 * A save keeps the old original linked: the file is swapped (and the old one removed) only when
 * storeLapChartOriginal records the new one, so a failed upload never leaves the chart without its original.
 */
export type SaveLapChartResult = { ok: true; version: number; uploadedAt: string } | LapChartFailure;

/** Reads the database's '<CODE>: <message>' refusal. */
export function lapChartError(status: number, body: unknown): LapChartFailure {
  const raw =
    body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string'
      ? (body as { message: string }).message
      : typeof body === 'string'
        ? body
        : '';
  const match = /^([A-Z_]+):\s*(.*)$/s.exec(raw.trim());
  const known: LapChartErrorCode[] = ['NOT_ALLOWED', 'INVALID', 'NOT_FOUND', 'STALE', 'FILES_MISSING'];
  const code = match && known.includes(match[1] as LapChartErrorCode) ? (match[1] as LapChartErrorCode) : 'UNKNOWN';
  const http = code === 'NOT_ALLOWED' || status === 401 || status === 403 ? 403 : code === 'UNKNOWN' ? 500 : 400;
  const message =
    code === 'UNKNOWN' ? 'Something went wrong saving the lap chart' : capitalise(match?.[2] ?? 'Refused');
  return { ok: false, code: code === 'UNKNOWN' && http === 403 ? 'NOT_ALLOWED' : code, status: http, message };
}

const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function rpc(env: SupabaseEnv, accessToken: string, name: string, args: Record<string, unknown>) {
  return fetch(`${env.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: writeHeaders(env, accessToken),
    body: JSON.stringify(args),
  });
}

/** Saves (or replaces) a session's lap chart as the signed-in admin or Staff member. */
export async function saveSessionLapChart(
  env: SupabaseEnv,
  accessToken: string,
  input: LapChartSaveInput,
): Promise<SaveLapChartResult> {
  let res: Response;
  try {
    res = await rpc(env, accessToken, 'save_session_lap_chart', {
      p_subsession_id: input.subsession_id,
      p_session: input.session,
      p_race_number: input.race_number,
      p_source_subsession_id: input.source_subsession_id,
      p_drivers: input.record,
      p_summaries: input.summaries,
    });
  } catch (err) {
    console.error('save_session_lap_chart could not reach the database:', err);
    return { ok: false, code: 'UNKNOWN', status: 502, message: 'Could not reach the database' };
  }
  if (!res.ok) {
    const failure = lapChartError(res.status, await readBody(res));
    if (failure.code === 'UNKNOWN') console.error(`save_session_lap_chart failed (${res.status})`);
    return failure;
  }
  const rows = (await res.json()) as { version: number; uploaded_at: string }[];
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return { ok: false, code: 'UNKNOWN', status: 500, message: 'Something went wrong saving the lap chart' };
  return { ok: true, version: row.version, uploadedAt: row.uploaded_at };
}

/** The bucket path of a new original: never the version, so a re-upload never collides (BR1.9). */
export function lapChartOriginalPath(subsessionId: number, key: LapChartKey, uuid: string = crypto.randomUUID()): string {
  const name = key.session === 'race' ? `race-${key.raceNumber}` : key.session;
  return `${subsessionId}/${name}-${uuid.toLowerCase()}.json.gz`;
}

/**
 * Best-effort removal of one stored original; logs and returns false on failure, never throws. Storage
 * answers 200 with an empty list when its delete policy filtered the object out (Staff and the live file),
 * so an empty list counts as not removed.
 */
export async function removeLapChartOriginal(env: SupabaseEnv, accessToken: string, path: string): Promise<boolean> {
  try {
    const res = await fetch(`${env.url}/storage/v1/object/${LAP_CHART_BUCKET}`, {
      method: 'DELETE',
      headers: writeHeaders(env, accessToken),
      body: JSON.stringify({ prefixes: [path] }),
    });
    if (!res.ok) {
      console.warn(`Lap chart original ${path} was not removed (${res.status})`);
      return false;
    }
    const removed = (await res.json().catch(() => null)) as unknown;
    if (Array.isArray(removed) && removed.length === 0) {
      console.warn(`Lap chart original ${path} was not removed (nothing deleted)`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`Lap chart original ${path} was not removed:`, err);
    return false;
  }
}

export type StoreOriginalResult =
  | { ok: true; path: string; previousPath: string | null; previousRemoved: boolean }
  | LapChartFailure;

/**
 * Stores the gzipped original for the version just saved: upload, then record the path (the database swaps
 * it in and returns the one it replaced), then remove the replaced file. Runs only after a successful save.
 * Until the new path is recorded the old original stays linked, so a failed upload keeps it; a failed
 * removal of the replaced file is logged and leaves the new original in place.
 */
export async function storeLapChartOriginal(
  env: SupabaseEnv,
  accessToken: string,
  gz: Blob,
  target: LapChartKey & { subsessionId: number; version: number },
): Promise<StoreOriginalResult> {
  const path = lapChartOriginalPath(target.subsessionId, target);
  try {
    const upload = await fetch(`${env.url}/storage/v1/object/${LAP_CHART_BUCKET}/${path}`, {
      method: 'POST',
      headers: {
        apikey: env.anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/gzip',
        'x-upsert': 'false',
      },
      body: gz,
    });
    if (!upload.ok) {
      console.warn(`Lap chart original upload failed (${upload.status})`);
      return { ok: false, code: upload.status === 403 ? 'NOT_ALLOWED' : 'UNKNOWN', status: 502, message: 'The original file was not stored' };
    }
  } catch (err) {
    console.warn('Lap chart original upload failed:', err);
    return { ok: false, code: 'UNKNOWN', status: 502, message: 'The original file was not stored' };
  }

  let res: Response;
  try {
    res = await rpc(env, accessToken, 'set_session_lap_chart_original', {
      p_subsession_id: target.subsessionId,
      p_session: target.session,
      p_race_number: target.raceNumber,
      p_version: target.version,
      p_path: path,
    });
  } catch (err) {
    // The swap may have landed before the connection dropped, so the new file could be the live original:
    // keep it and log its path rather than risk deleting it.
    console.warn(`set_session_lap_chart_original outcome unknown; kept ${path}:`, err);
    return { ok: false, code: 'UNKNOWN', status: 502, message: 'The original file was not stored' };
  }
  if (!res.ok) {
    const failure = lapChartError(res.status, await readBody(res));
    await removeLapChartOriginal(env, accessToken, path);
    return failure;
  }
  const previous = (await res.json().catch(() => null)) as unknown;
  const previousPath = typeof previous === 'string' && previous && previous !== path ? previous : null;
  const previousRemoved = previousPath ? await removeLapChartOriginal(env, accessToken, previousPath) : false;
  return { ok: true, path, previousPath, previousRemoved };
}

export type DeleteLapChartResult = { ok: true; originalPath: string | null } | LapChartFailure;

/** Deletes a session's lap chart (full admins only), then removes its original best-effort. */
export async function deleteSessionLapChart(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
  key: LapChartKey,
): Promise<DeleteLapChartResult> {
  let res: Response;
  try {
    res = await rpc(env, accessToken, 'delete_session_lap_chart', {
      p_subsession_id: subsessionId,
      p_session: key.session,
      p_race_number: key.raceNumber,
    });
  } catch (err) {
    console.error('delete_session_lap_chart could not reach the database:', err);
    return { ok: false, code: 'UNKNOWN', status: 502, message: 'Could not reach the database' };
  }
  if (!res.ok) return lapChartError(res.status, await readBody(res));
  const path = (await res.json().catch(() => null)) as unknown;
  const originalPath = typeof path === 'string' && path ? path : null;
  if (originalPath) await removeLapChartOriginal(env, accessToken, originalPath);
  return { ok: true, originalPath };
}

/** The round's track, for the activity log's label; null when it cannot be read. */
export async function getLapChartRoundLabel(
  env: SupabaseEnv,
  accessToken: string,
  subsessionId: number,
): Promise<string | null> {
  try {
    const rows = await restGet<{ track_name: string | null }[]>(
      withAccessToken(env, accessToken),
      `curated_rounds?select=track_name&subsession_id=eq.${subsessionId}`,
    );
    return rows[0]?.track_name ?? null;
  } catch {
    return null;
  }
}

/** "Race 2", "Qualifying" or "Practice". */
export function lapChartSessionLabel(key: LapChartKey): string {
  return key.session === 'race' ? `Race ${key.raceNumber}` : key.session === 'qualifying' ? 'Qualifying' : 'Practice';
}

// --- Admin › Lap Charts (C9) -------------------------------------------------------------------------

export interface LapChartRoundStatus {
  subsessionId: number;
  startTime: string;
  trackName: string;
  /** Every session the round has results or a chart for, and whether it has a chart. */
  sessions: { key: LapChartKey; hasResults: boolean; hasChart: boolean }[];
}

/** One season's rounds, newest first, with each session's lap-chart status, read as the admin. */
export async function getLapChartStatus(
  env: SupabaseEnv,
  accessToken: string,
  seasonId: string,
): Promise<LapChartRoundStatus[]> {
  const admin = withAccessToken(env, accessToken);
  const rounds = await restGet<{ subsession_id: number; start_time: string; track_name: string }[]>(
    admin,
    `curated_rounds?select=subsession_id,start_time,track_name&season_id=eq.${encodeURIComponent(seasonId)}` +
      `&order=start_time.desc,subsession_id.desc&limit=60`,
  );
  if (rounds.length === 0) return [];
  const list = rounds.map((r) => r.subsession_id).join(',');
  // Small selects: one id and one race number per result row, for the season's rounds only.
  const [races, quals, practices, charts] = await Promise.all([
    restGetAll<{ subsession_id: number; race_number: number }>(
      admin,
      `curated_race_results_shown?select=subsession_id,race_number&subsession_id=in.(${list})&finish_position=eq.1`,
    ),
    restGetAll<{ subsession_id: number }>(
      admin,
      `curated_qualifying_shown?select=subsession_id&subsession_id=in.(${list})&qual_position=eq.1`,
    ),
    restGetAll<{ subsession_id: number }>(admin, `curated_practice_results_shown?select=subsession_id&subsession_id=in.(${list})`),
    restGet<{ subsession_id: number; session: LapChartSession; race_number: number }[]>(
      admin,
      `${VIEW}?select=${KEYS_SELECT}&subsession_id=in.(${list})`,
    ),
  ]);
  return rounds.map((r) => {
    const id = r.subsession_id;
    const charted = charts.filter((c) => c.subsession_id === id);
    const has = (session: LapChartSession, n: number) =>
      charted.some((c) => c.session === session && c.race_number === n);
    const raceNumbers = new Set<number>();
    for (const x of races) if (x.subsession_id === id) raceNumbers.add(x.race_number);
    for (const c of charted) if (c.session === 'race') raceNumbers.add(c.race_number);
    const practice = practices.some((p) => p.subsession_id === id);
    const qualifying = quals.some((q) => q.subsession_id === id);
    return {
      subsessionId: id,
      startTime: r.start_time,
      trackName: r.track_name,
      sessions: [
        { key: { session: 'practice', raceNumber: 0 }, hasResults: practice, hasChart: has('practice', 0) },
        { key: { session: 'qualifying', raceNumber: 0 }, hasResults: qualifying, hasChart: has('qualifying', 0) },
        ...[...raceNumbers]
          .sort((a, b) => a - b)
          .map((n) => ({
            key: { session: 'race' as const, raceNumber: n },
            hasResults: races.some((x) => x.subsession_id === id && x.race_number === n),
            hasChart: has('race', n),
          })),
      ],
    };
  });
}
