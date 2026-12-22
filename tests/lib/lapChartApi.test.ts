/**
 * The lap-chart endpoints (BR1.1, BR1.3, BR1.8, BR3.2): the upload API refuses signed-out callers, other
 * sites and Staff deletes before reaching the database, returns validation messages, and logs saves;
 * laps.json sends the results page's cache headers and refuses a bad session. The data access module and
 * the activity log are stubbed; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/db/lapCharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/db/lapCharts')>();
  return {
    ...actual,
    saveSessionLapChart: vi.fn(),
    deleteSessionLapChart: vi.fn(),
    getMatchTargets: vi.fn(),
    getLapChartRoundLabel: vi.fn(async () => 'Zq Park'),
    storeLapChartOriginal: vi.fn(),
    getSessionLapChart: vi.fn(),
  };
});
vi.mock('../../src/lib/activityLog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/activityLog')>();
  return { ...actual, logActivity: vi.fn(async () => {}) };
});

import * as db from '../../src/lib/db/lapCharts';
import * as activity from '../../src/lib/activityLog';
import { POST } from '../../src/pages/admin/lap-charts/api';
import { GET } from '../../src/pages/results/[subsessionId]/laps.json';

const RUNTIME = { env: { PUBLIC_SUPABASE_URL: 'https://db.example.test', PUBLIC_SUPABASE_ANON_KEY: 'anon-key' } };
const ORIGIN = 'https://site.example.test';

const admin = {
  user: { id: 'a1', email: 'admin@example.test' },
  profile: { role: 'admin', display_name: 'Admin' },
  accessToken: 'admin-jwt',
};
const staff = { ...admin, user: { id: 's1', email: 'staff@example.test' }, profile: { role: 'staff', display_name: 'Staff' } };

function post(session: unknown, body: unknown, origin = ORIGIN): Promise<Response> {
  const url = new URL(`${ORIGIN}/admin/lap-charts/api`);
  const request = new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(body),
  });
  const ctx = { request, url, locals: { session, runtime: RUNTIME, viewAsVisitor: false } };
  return POST(ctx as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
}

function getLaps(session: unknown, query: string, id = '77'): Promise<Response> {
  const url = new URL(`${ORIGIN}/results/${id}/laps.json${query}`);
  const ctx = { url, params: { subsessionId: id }, locals: { session, runtime: RUNTIME, viewAsVisitor: false } };
  return GET(ctx as unknown as Parameters<typeof GET>[0]) as Promise<Response>;
}

const RECORD = [{ cust_id: 1, car_number: '9', lap_times: [900000], crossings: [0, 900000], flags: [0] }];
const SAVE = {
  intent: 'save',
  subsession_id: 77,
  session: 'race',
  race_number: 1,
  source_subsession_id: 77,
  record: RECORD,
  summaries: [{ cust_id: 1, pit_stops: 0, laps: 1 }],
};

beforeEach(() => {
  vi.mocked(db.saveSessionLapChart).mockReset();
  vi.mocked(db.deleteSessionLapChart).mockReset();
  vi.mocked(db.getSessionLapChart).mockReset();
  vi.mocked(db.storeLapChartOriginal).mockReset();
  vi.mocked(activity.logActivity).mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe('POST /admin/lap-charts/api', () => {
  it('refuses a signed-out caller with 401', async () => {
    const res = await post(null, SAVE);
    expect(res.status).toBe(401);
    expect(db.saveSessionLapChart).not.toHaveBeenCalled();
  });

  it('refuses a request from another site', async () => {
    const res = await post(admin, SAVE, 'https://evil.example.test');
    expect(res.status).toBe(403);
    expect(db.saveSessionLapChart).not.toHaveBeenCalled();
  });

  it('refuses a Staff delete with 403 before calling the database', async () => {
    const res = await post(staff, { intent: 'delete', subsession_id: 77, session: 'race', race_number: 1 });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false });
    expect(db.deleteSessionLapChart).not.toHaveBeenCalled();
  });

  it('returns the failed check for a bad record and saves nothing', async () => {
    const res = await post(staff, { ...SAVE, record: [...RECORD, RECORD[0]] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'A driver appears more than once' });
    expect(db.saveSessionLapChart).not.toHaveBeenCalled();
  });

  it('saves as the caller and logs the activity', async () => {
    vi.mocked(db.saveSessionLapChart).mockResolvedValue({ ok: true, version: 2, uploadedAt: '2026-12-21T09:00:00Z' });
    const res = await post(staff, SAVE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: 2, uploaded_at: '2026-12-21T09:00:00Z' });
    expect(vi.mocked(db.saveSessionLapChart).mock.calls[0][1]).toBe('admin-jwt');
    expect(activity.logActivity).toHaveBeenCalledWith(
      expect.anything(),
      'admin-jwt',
      { id: 's1', name: expect.any(String) },
      expect.objectContaining({ action: 'edit', entity_type: 'lap_chart', entity_label: 'Lap chart — Zq Park, Race 1' }),
    );
  });

  it("passes the database's refusal through", async () => {
    vi.mocked(db.saveSessionLapChart).mockResolvedValue({ ok: false, code: 'NOT_FOUND', status: 400, message: 'No such round' });
    const res = await post(admin, SAVE);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: 'No such round' });
    expect(activity.logActivity).not.toHaveBeenCalled();
  });

  it('lets a full admin delete, and logs it', async () => {
    vi.mocked(db.deleteSessionLapChart).mockResolvedValue({ ok: true, originalPath: null });
    const res = await post(admin, { intent: 'delete', subsession_id: 77, session: 'qualifying', race_number: 0 });
    expect(res.status).toBe(200);
    expect(activity.logActivity).toHaveBeenCalledWith(
      expect.anything(),
      'admin-jwt',
      expect.anything(),
      expect.objectContaining({ action: 'delete', entity_label: 'Lap chart — Zq Park, Qualifying' }),
    );
  });
});

/** A body sent in `chunks` pieces of `chunkBytes` each, with no Content-Length (as a chunked upload). */
function chunkedBody(chunks: number, chunkBytes: number, onPull?: () => void): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.();
      if (sent >= chunks) return controller.close();
      sent += 1;
      controller.enqueue(new Uint8Array(chunkBytes).fill(0x20));
    },
  });
}

function postRaw(session: unknown, init: { headers: Record<string, string>; body: BodyInit }): Promise<Response> {
  const url = new URL(`${ORIGIN}/admin/lap-charts/api`);
  const request = new Request(url, {
    method: 'POST',
    headers: { Origin: ORIGIN, ...init.headers },
    body: init.body,
    duplex: 'half',
  } as RequestInit);
  const ctx = { request, url, locals: { session, runtime: RUNTIME, viewAsVisitor: false } };
  return POST(ctx as unknown as Parameters<typeof POST>[0]) as Promise<Response>;
}

describe('POST /admin/lap-charts/api body size (NFR4)', () => {
  const MB = 1024 * 1024;

  it('refuses a chunked JSON body over 2 MB with 413 while reading, without buffering the rest', async () => {
    let pulls = 0;
    const res = await postRaw(admin, {
      headers: { 'Content-Type': 'application/json' },
      body: chunkedBody(10, 512 * 1024, () => (pulls += 1)),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ ok: false, error: 'The file is too large to save (max 2 MB)' });
    // Five 512 KB chunks pass 2 MB; the other five are never pulled.
    expect(pulls).toBeLessThan(8);
    expect(db.saveSessionLapChart).not.toHaveBeenCalled();
  });

  it('refuses a declared Content-Length over 2 MB before reading', async () => {
    let pulls = 0;
    const res = await postRaw(admin, {
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(3 * MB) },
      body: chunkedBody(1, 16, () => (pulls += 1)),
    });
    expect(res.status).toBe(413);
    expect(pulls).toBeLessThanOrEqual(1);
    expect(db.saveSessionLapChart).not.toHaveBeenCalled();
  });

  it('still reads a chunked JSON body under the limit', async () => {
    const res = await postRaw(staff, {
      headers: { 'Content-Type': 'application/json' },
      body: new Blob([JSON.stringify({ ...SAVE, record: [...RECORD, RECORD[0]] })]).stream(),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'A driver appears more than once' });
  });

  it('refuses a chunked original upload over 5 MB with 413, and accepts one under it', async () => {
    const big = await postRaw(staff, {
      headers: { 'Content-Type': 'multipart/form-data; boundary=x' },
      body: chunkedBody(12, 512 * 1024),
    });
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ ok: false, error: 'The original file is too large (max 5 MB)' });
    expect(db.storeLapChartOriginal).not.toHaveBeenCalled();

    vi.mocked(db.storeLapChartOriginal).mockResolvedValue({
      ok: true,
      path: '77/race-1-a.json.gz',
      previousPath: null,
      previousRemoved: false,
    });
    const form = new FormData();
    form.set('intent', 'original');
    form.set('subsession_id', '77');
    form.set('session', 'race');
    form.set('race_number', '1');
    form.set('version', '2');
    form.set('file', new Blob([new Uint8Array(1024)], { type: 'application/gzip' }), 'x.json.gz');
    const encoded = new Request('https://x.test', { method: 'POST', body: form });
    const ok = await postRaw(staff, {
      headers: { 'Content-Type': encoded.headers.get('content-type')! },
      body: encoded.body!,
    });
    expect(ok.status).toBe(200);
    expect(vi.mocked(db.storeLapChartOriginal).mock.calls[0][3]).toEqual({
      subsessionId: 77,
      version: 2,
      session: 'race',
      raceNumber: 1,
    });
  });

  it('refuses a declared original over 5 MB before reading', async () => {
    const res = await postRaw(staff, {
      headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(6 * MB) },
      body: chunkedBody(1, 16),
    });
    expect(res.status).toBe(413);
  });
});

describe('GET /results/[id]/laps.json (BR3.2)', () => {
  const chart = { session: 'race', race_number: 1, version: 3, lap_count: 1, drivers: RECORD };

  it('sends the public cache window to signed-out callers', async () => {
    vi.mocked(db.getSessionLapChart).mockResolvedValue(chart as never);
    const res = await getLaps(null, '?session=race-1&v=3-1766300000');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, s-maxage=60, stale-while-revalidate=300');
    expect(await res.json()).toEqual(chart);
    expect(vi.mocked(db.getSessionLapChart).mock.calls[0].slice(1)).toEqual([77, { session: 'race', raceNumber: 1 }]);
  });

  it('never lets a signed-in response be shared', async () => {
    vi.mocked(db.getSessionLapChart).mockResolvedValue(chart as never);
    const res = await getLaps(admin, '?session=race-1');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('answers 400 for a bad session and 404 when there is no chart', async () => {
    expect((await getLaps(null, '?session=race-0')).status).toBe(400);
    expect((await getLaps(null, '?session=heat')).status).toBe(400);
    expect((await getLaps(null, '?session=race-1', 'abc')).status).toBe(400);
    expect(db.getSessionLapChart).not.toHaveBeenCalled();
    vi.mocked(db.getSessionLapChart).mockResolvedValue(null);
    expect((await getLaps(null, '?session=practice')).status).toBe(404);
  });
});
