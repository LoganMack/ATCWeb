import type { APIRoute } from 'astro';
import { actorNameFor, logActivity } from '../../../lib/activityLog';
import { isFullAdmin, requireAdminSession } from '../../../lib/auth';
import { resolveSupabaseEnv } from '../../../lib/db/client';
import {
  deleteSessionLapChart,
  getLapChartRoundLabel,
  getMatchTargets,
  lapChartSessionLabel,
  saveSessionLapChart,
  storeLapChartOriginal,
} from '../../../lib/db/lapCharts';
import { matchLapChart } from '../../../lib/lapCharts/match';
import { LAP_CHART_LIMITS, LAP_CHART_SESSIONS, type LapChartKey, type LapChartSession, type MatchDriver } from '../../../lib/lapCharts/types';
import { validateLapChartSave } from '../../../lib/lapCharts/validate';

export const prerender = false;

/**
 * The lap-chart upload API (FR1, BR1.1-BR1.9), for the results page's dialog and Admin › Lap Charts:
 * `match` scores parsed files against the stored results, `save` stores one file's compact record,
 * `original` stores its gzipped original and `delete` removes a chart. Every write goes out with the
 * caller's own token, so the database functions and bucket policies decide; the checks here only refuse
 * early. JSON bodies are not covered by Astro's origin check, so the origin is checked here.
 */
export const POST: APIRoute = async ({ request, locals, url }) => {
  const session = requireAdminSession(locals);
  if (!session) return json({ ok: false, error: 'Sign in as an admin to upload lap charts.' }, 401);
  if (!sameOrigin(request, url)) return json({ ok: false, error: 'Cross-site requests are refused.' }, 403);

  const env = resolveSupabaseEnv(locals);
  const token = session.accessToken;
  const contentType = request.headers.get('content-type') ?? '';

  if (contentType.startsWith('multipart/form-data')) return storeOriginal(request, contentType, env, token);

  const read = await readLimitedBody(request, LAP_CHART_LIMITS.bodyBytes);
  if (!read.ok) {
    return read.status === 413
      ? json({ ok: false, error: 'The file is too large to save (max 2 MB)' }, 413)
      : json({ ok: false, error: 'The request could not be read.' }, 400);
  }
  const bytes = read.bytes.byteLength;
  const text = new TextDecoder().decode(read.bytes);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'The request is not valid JSON.' }, 400);
  }

  const actor = { id: session.user.id, name: actorNameFor(session) };

  switch (body.intent) {
    case 'match':
      return match(body, env, token, bytes);
    case 'save': {
      const checked = validateLapChartSave(body, bytes);
      if (!checked.ok) return json({ ok: false, error: checked.error }, bytes > LAP_CHART_LIMITS.bodyBytes ? 413 : 400);
      const input = checked.value;
      const saved = await saveSessionLapChart(env, token, input);
      if (!saved.ok) return json({ ok: false, error: saved.message, code: saved.code }, saved.status);
      const key: LapChartKey = { session: input.session, raceNumber: input.race_number };
      const track = await getLapChartRoundLabel(env, token, input.subsession_id);
      await logActivity(env, token, actor, {
        action: saved.version > 1 ? 'edit' : 'add',
        entity_type: 'lap_chart',
        entity_label: `Lap chart — ${track ?? `round ${input.subsession_id}`}, ${lapChartSessionLabel(key)}`,
        entity_id: input.subsession_id,
        details: `Version ${saved.version}, ${input.record.length} drivers`,
      });
      return json({ ok: true, version: saved.version, uploaded_at: saved.uploadedAt }, 200);
    }
    case 'delete': {
      const key = readKey(body);
      const subsessionId = readSubsession(body.subsession_id);
      if (!key || subsessionId === null) return json({ ok: false, error: 'Unknown session' }, 400);
      // The database refuses Staff too; this saves the round trip.
      if (!isFullAdmin(session.profile)) {
        return json({ ok: false, error: "You don't have permission to delete lap charts." }, 403);
      }
      const deleted = await deleteSessionLapChart(env, token, subsessionId, key);
      if (!deleted.ok) return json({ ok: false, error: deleted.message, code: deleted.code }, deleted.status);
      const track = await getLapChartRoundLabel(env, token, subsessionId);
      await logActivity(env, token, actor, {
        action: 'delete',
        entity_type: 'lap_chart',
        entity_label: `Lap chart — ${track ?? `round ${subsessionId}`}, ${lapChartSessionLabel(key)}`,
        entity_id: subsessionId,
      });
      return json({ ok: true }, 200);
    }
    default:
      return json({ ok: false, error: 'Unknown action.' }, 400);
  }
};

async function match(body: Record<string, unknown>, env: ReturnType<typeof resolveSupabaseEnv>, token: string, bytes: number) {
  if (bytes > LAP_CHART_LIMITS.bodyBytes) return json({ ok: false, error: 'Too many files at once' }, 413);
  const files = Array.isArray(body.files) ? body.files.slice(0, 50) : null;
  if (!files) return json({ ok: false, error: 'No files to match.' }, 400);
  // A manual round (the round page the dialog was opened from) replaces each file's own id.
  const round = readSubsession(body.round);
  const shaped = files.map((f) => {
    const file = (f ?? {}) as Record<string, unknown>;
    return { subsessionId: round ?? readSubsession(file.subsession_id), drivers: readMatchDrivers(file.drivers) };
  });
  const ids = shaped.map((f) => f.subsessionId).filter((id): id is number => id !== null);
  let targets: Awaited<ReturnType<typeof getMatchTargets>>;
  try {
    targets = await getMatchTargets(env, token, ids);
  } catch (err) {
    console.error('Lap chart matching could not read the stored results:', err);
    return json({ ok: false, error: "Couldn't check these files — try again." }, 502);
  }
  const results = shaped.map((f) =>
    f.subsessionId === null ? { candidates: [], reason: 'no-round' as const } : matchLapChart(f.drivers, targets.get(f.subsessionId) ?? []),
  );
  return json({ ok: true, results }, 200);
}

async function storeOriginal(
  request: Request,
  contentType: string,
  env: ReturnType<typeof resolveSupabaseEnv>,
  token: string,
) {
  const read = await readLimitedBody(request, ORIGINAL_BODY_BYTES);
  if (!read.ok) {
    return read.status === 413
      ? json({ ok: false, error: 'The original file is too large (max 5 MB)' }, 413)
      : json({ ok: false, error: 'The request could not be read.' }, 400);
  }
  let form: FormData;
  try {
    form = await new Response(read.bytes, { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    return json({ ok: false, error: 'Send the original as a form upload.' }, 400);
  }
  if (form.get('intent') !== 'original') return json({ ok: false, error: 'Unknown action.' }, 400);
  const file = form.get('file');
  const key = readKey({ session: form.get('session'), race_number: Number(form.get('race_number')) });
  const subsessionId = readSubsession(Number(form.get('subsession_id')));
  const version = Number(form.get('version'));
  if (!key || subsessionId === null || !Number.isSafeInteger(version) || version < 1) {
    return json({ ok: false, error: 'Unknown session' }, 400);
  }
  if (!(file instanceof Blob) || file.size === 0) return json({ ok: false, error: 'No file was sent.' }, 400);
  if (file.size > LAP_CHART_LIMITS.originalBytes) {
    return json({ ok: false, error: 'The original file is too large (max 5 MB)' }, 413);
  }
  const stored = await storeLapChartOriginal(env, token, file, { subsessionId, version, ...key });
  if (!stored.ok) return json({ ok: false, error: stored.message, code: stored.code }, stored.status);
  return json({ ok: true }, 200);
}

/** The 5 MB original plus room for the multipart boundaries and the small key fields. */
const ORIGINAL_BODY_BYTES = LAP_CHART_LIMITS.originalBytes + 64 * 1024;

type LimitedBody = { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; status: 400 | 413 };

/**
 * Reads the body while counting its bytes and stops at the first chunk past `limit`, so an oversized body
 * is refused whether or not it declares a Content-Length (a chunked upload declares none). A declared
 * length over the limit is refused before anything is read.
 */
async function readLimitedBody(request: Request, limit: number): Promise<LimitedBody> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) return { ok: false, status: 413 };
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return { ok: true, bytes };
}

function readSubsession(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value !== 0 ? value : null;
}

function readKey(body: Record<string, unknown>): LapChartKey | null {
  const session = body.session;
  const raceNumber = body.race_number;
  if (typeof session !== 'string' || !LAP_CHART_SESSIONS.includes(session as LapChartSession)) return null;
  if (typeof raceNumber !== 'number' || !Number.isSafeInteger(raceNumber)) return null;
  if (session === 'race' ? raceNumber < 1 || raceNumber > 99 : raceNumber !== 0) return null;
  return { session: session as LapChartSession, raceNumber };
}

function readMatchDrivers(value: unknown): MatchDriver[] {
  if (!Array.isArray(value)) return [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
  return value.slice(0, LAP_CHART_LIMITS.maxDrivers * 2).flatMap((d) => {
    const row = (d ?? {}) as Record<string, unknown>;
    const custId = num(row.cust_id);
    return custId !== null && custId > 0
      ? [{ cust_id: custId, finish: num(row.finish), laps: num(row.laps), best: num(row.best) }]
      : [];
  });
}

function sameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  if (origin) return origin === url.origin;
  const fetchSite = request.headers.get('sec-fetch-site');
  return fetchSite === null || fetchSite === 'same-origin';
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
