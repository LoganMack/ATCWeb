/**
 * The Spotter Guide render script's side of the site (docs/spotter-guide.md). iRacing draws the cars on a PC,
 * so scripts/render-spotter-cars.mjs asks which pictures to make, downloads each paint through a short link and
 * sends the picture back. It holds only SPOTTER_TOKEN, which can do nothing else; the service key stays here.
 * What is wanted, and who may be shown, is decided in the database (20261229120000_spotter_guide.sql).
 */
import { resolveBotApiEnv, serviceRpc, type BotApiEnv } from './signups';
import { LIVERY_BUCKET } from './liveries';

export const SPOTTER_BUCKET = 'spotter-cars';
/** Matches the bucket's limit; a picture is about 20 KB. */
export const SPOTTER_IMAGE_MAX_BYTES = 300 * 1024;
const PAINT_LINK_SECONDS = 1800;
/** One request signs and answers all of them; the script asks again until none are left. */
const JOBS_PER_REQUEST = 40;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FINGERPRINT = /^[0-9a-f]{32}$/;

/** The bot API's environment with this script's own token in place of the bot's. */
export function resolveSpotterEnv(locals: App.Locals): BotApiEnv {
  const runtimeEnv = (locals as { runtime?: { env?: Record<string, string | undefined> } } | undefined)
    ?.runtime?.env;
  return {
    ...resolveBotApiEnv(locals),
    botToken: runtimeEnv?.SPOTTER_TOKEN || import.meta.env.SPOTTER_TOKEN,
  };
}

interface JobRow {
  livery_id: string;
  file_path: string;
  car_name: string;
  /** As typed, so 04 is drawn as 04. */
  car_number: string;
  fingerprint: string;
}

export interface SpotterJob {
  livery_id: string;
  car_name: string;
  /** As typed, so 04 is drawn as 04. */
  car_number: string;
  fingerprint: string;
  /** The gzipped .tga, for 30 minutes. */
  paint_url: string;
}

async function storage(env: BotApiEnv, method: string, path: string, body: BodyInit, type: string) {
  if (!env.url || !env.serviceKey) throw new Error('Supabase URL or service key is not configured');
  const res = await fetch(`${env.url}/storage/v1/object/${path}`, {
    method,
    headers: {
      apikey: env.serviceKey,
      Authorization: `Bearer ${env.serviceKey}`,
      'Content-Type': type,
      ...(type === 'image/webp' ? { 'x-upsert': 'true', 'Cache-Control': 'max-age=31536000' } : {}),
    },
    body,
  });
  // The status only: Storage's error text can repeat the path.
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return res;
}

/** The pictures still to make, each with a link to its paint; one whose file can't be linked is left out. */
export async function getSpotterJobs(env: BotApiEnv): Promise<{ jobs: SpotterJob[]; remaining: number }> {
  const rows = await serviceRpc<JobRow[]>(env, 'spotter_render_jobs', {});
  const batch = rows.slice(0, JOBS_PER_REQUEST);
  if (batch.length === 0) return { jobs: [], remaining: 0 };
  const res = await storage(
    env,
    'POST',
    `sign/${LIVERY_BUCKET}`,
    JSON.stringify({ expiresIn: PAINT_LINK_SECONDS, paths: batch.map((r) => r.file_path) }),
    'application/json',
  );
  const signed = (await res.json()) as { path?: string; signedURL?: string | null }[];
  const links = new Map(signed.map((s) => [s.path, s.signedURL]));
  const jobs = batch.flatMap(({ file_path, ...job }) => {
    const link = links.get(file_path);
    return link ? [{ ...job, paint_url: `${env.url}/storage/v1${link}` }] : [];
  });
  return { jobs, remaining: rows.length - batch.length };
}

/** RIFF....WEBP: the first bytes of every WebP file. */
export function isWebp(bytes: Uint8Array): boolean {
  const text = (from: number) => String.fromCharCode(...bytes.subarray(from, from + 4));
  return bytes.length > 12 && text(0) === 'RIFF' && text(8) === 'WEBP';
}

export type SaveSpotterResult = 'saved' | 'outdated' | 'invalid';

/** Stores a picture, then records it. 'outdated' when the livery, car or number changed meanwhile. */
export async function saveSpotterRender(
  env: BotApiEnv,
  liveryId: string,
  fingerprint: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<SaveSpotterResult> {
  if (!UUID.test(liveryId) || !FINGERPRINT.test(fingerprint)) return 'invalid';
  if (bytes.length > SPOTTER_IMAGE_MAX_BYTES || !isWebp(bytes)) return 'invalid';
  await storage(env, 'POST', `${SPOTTER_BUCKET}/${liveryId}/${fingerprint}.webp`, bytes, 'image/webp');
  const saved = await serviceRpc<boolean>(env, 'save_spotter_render', {
    p_livery_id: liveryId,
    p_fingerprint: fingerprint,
  });
  return saved ? 'saved' : 'outdated';
}

/** Deletes the pictures no longer wanted. Returns how many files went. */
export async function clearStaleSpotterRenders(env: BotApiEnv): Promise<number> {
  const paths = await serviceRpc<string[]>(env, 'clear_stale_spotter_renders', {});
  if (paths.length === 0) return 0;
  await storage(env, 'DELETE', SPOTTER_BUCKET, JSON.stringify({ prefixes: paths }), 'application/json');
  return paths.length;
}
