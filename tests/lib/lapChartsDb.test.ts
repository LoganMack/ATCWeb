/**
 * Lap-chart data access (src/lib/db/lapCharts.ts; BR1.7-BR1.9, BR3.1): the view and select strings, the save
 * RPC's body and refusals, the original file stored only after a save under a random name, a failed
 * clean-up never throwing, and delete's refusals. fetch is stubbed; no network.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import privacyReads from '../../src/lib/privacyReads.json';
import {
  deleteSessionLapChart,
  getMatchTargets,
  getRoundLapChartIndex,
  getSessionLapChart,
  lapChartError,
  lapChartOriginalPath,
  lapChartUrlVersion,
  saveSessionLapChart,
  storeLapChartOriginal,
} from '../../src/lib/db/lapCharts';
import type { SupabaseEnv } from '../../src/lib/db/client';
import type { LapChartSaveInput } from '../../src/lib/lapCharts/validate';

const blocked = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = blocked;
  vi.restoreAllMocks();
});

const ENV: SupabaseEnv = { url: 'https://db.example.test', anonKey: 'anon-key' };

interface Call {
  url: string;
  method: string;
  body: unknown;
  auth: string | null;
}

function stubFetch(responses: { status?: number; body: unknown }[]): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      auth: headers.get('Authorization'),
    });
    const next = responses[calls.length - 1] ?? { body: [] };
    return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), {
      status: next.status ?? 200,
    });
  }) as unknown as typeof fetch;
  return calls;
}

const INPUT: LapChartSaveInput = {
  subsession_id: 77,
  session: 'race',
  race_number: 2,
  source_subsession_id: 77,
  record: [{ cust_id: 1, car_number: '9', lap_times: [900000], crossings: [0, 900000], flags: [0] }],
  summaries: [{ cust_id: 1, pit_stops: 0, laps: 1 }],
};

describe('reads through the masked view (BR3.1)', () => {
  it('reads the index without the laps, and one session with them', async () => {
    const calls = stubFetch([
      { body: [{ session: 'race', race_number: 1, version: 3, uploaded_at: '2026-12-20T10:00:00Z', summaries: [{ cust_id: 1, pit_stops: 2, laps: 30 }] }] },
      { body: [{ session: 'race', race_number: 1, version: 3, lap_count: 1, drivers: INPUT.record }] },
    ]);
    const index = await getRoundLapChartIndex(ENV, 77);
    expect(calls[0].url).toBe(
      'https://db.example.test/rest/v1/session_lap_charts_shown?select=session,race_number,version,uploaded_at,summaries&subsession_id=eq.77&order=session.asc,race_number.asc',
    );
    expect(calls[0].url).not.toContain('drivers');
    expect(index).toEqual([
      { session: 'race', raceNumber: 1, version: 3, uploadedAt: '2026-12-20T10:00:00Z', summaries: [{ cust_id: 1, pit_stops: 2, laps: 30 }] },
    ]);
    expect(lapChartUrlVersion(index[0])).toBe(`3-${Date.parse('2026-12-20T10:00:00Z') / 1000}`);

    const chart = await getSessionLapChart(ENV, 77, { session: 'race', raceNumber: 1 });
    expect(calls[1].url).toBe(
      'https://db.example.test/rest/v1/session_lap_charts_shown?select=session,race_number,version,lap_count,drivers&subsession_id=eq.77&session=eq.race&race_number=eq.1',
    );
    expect(chart?.drivers).toEqual(INPUT.record);
  });

  it('sends exactly the select strings registered in privacyReads.json, which CI runs as anon and admin', async () => {
    const calls = stubFetch([
      { body: [] },
      { body: [] },
      { body: [{ subsession_id: 77 }] },
      { body: [] },
      { body: [] },
      { body: [] },
      { body: [] },
    ]);
    await getRoundLapChartIndex(ENV, 77);
    await getSessionLapChart(ENV, 77, { session: 'race', raceNumber: 1 });
    await getMatchTargets(ENV, 'admin-jwt', [77]);
    const viewCalls = calls
      .map((c) => new URL(c.url))
      .filter((u) => u.pathname.endsWith('/session_lap_charts_shown'))
      .map((u) => u.searchParams.get('select'));
    expect(viewCalls).toEqual([
      privacyReads.lapChartIndex.select,
      privacyReads.lapChartSession.select,
      privacyReads.lapChartKeys.select,
    ]);
    for (const read of [privacyReads.lapChartIndex, privacyReads.lapChartSession, privacyReads.lapChartKeys]) {
      expect(read.path).toBe('session_lap_charts_shown');
    }
  });

  it('keeps every session_lap_charts_shown read in the module on the registry, with no literal select', () => {
    const source = readFileSync(new URL('../../src/lib/db/lapCharts.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/session_lap_charts_shown\?select=/);
    expect(source.match(/\$\{VIEW\}\?select=/g)).toHaveLength(4);
  });

  it('returns null for a session without a chart', async () => {
    stubFetch([{ body: [] }]);
    expect(await getSessionLapChart(ENV, 77, { session: 'qualifying', raceNumber: 0 })).toBeNull();
  });

  it('reads the matching targets as the admin, through the shown views only', async () => {
    const calls = stubFetch([
      { body: [{ subsession_id: 77 }] },
      { body: [{ subsession_id: 77, race_number: 2, cust_id: 1, finish_position: 1, laps_complete: 20, best_lap_ten_thousandths: 900000 }] },
      { body: [] },
      { body: [] },
      { body: [{ subsession_id: 77, session: 'race', race_number: 2 }] },
    ]);
    const targets = (await getMatchTargets(ENV, 'admin-jwt', [77, 77])).get(77)!;
    expect(calls.every((c) => c.auth === 'Bearer admin-jwt')).toBe(true);
    expect(calls.map((c) => c.url.split('/rest/v1/')[1].split('?')[0])).toEqual([
      'curated_rounds',
      'curated_race_results_shown',
      'curated_qualifying_shown',
      'curated_practice_results_shown',
      'session_lap_charts_shown',
    ]);
    expect(targets.map((t) => `${t.session}-${t.raceNumber}:${t.rows.length}:${t.hasChart}`)).toEqual([
      'practice-0:0:false',
      'qualifying-0:0:false',
      'race-1:0:false',
      'race-2:1:true',
    ]);
  });
});

describe('saving (BR1.3, BR1.7)', () => {
  it('sends the record to the definer function and returns the new version', async () => {
    const calls = stubFetch([{ body: [{ version: 2, uploaded_at: '2026-12-21T09:00:00Z' }] }]);
    const result = await saveSessionLapChart(ENV, 'staff-jwt', INPUT);
    expect(calls[0].url).toBe('https://db.example.test/rest/v1/rpc/save_session_lap_chart');
    expect(calls[0].auth).toBe('Bearer staff-jwt');
    expect(calls[0].body).toEqual({
      p_subsession_id: 77,
      p_session: 'race',
      p_race_number: 2,
      p_source_subsession_id: 77,
      p_drivers: INPUT.record,
      p_summaries: INPUT.summaries,
    });
    // The save never removes a file: the old original stays linked until a new one is recorded.
    expect(result).toEqual({ ok: true, version: 2, uploadedAt: '2026-12-21T09:00:00Z' });
    expect(calls).toHaveLength(1);
  });

  it("passes the database's refusal back with its message", async () => {
    stubFetch([{ status: 400, body: { code: '22023', message: 'INVALID: too many drivers (81, max 80)' } }]);
    expect(await saveSessionLapChart(ENV, 'jwt', INPUT)).toEqual({
      ok: false,
      code: 'INVALID',
      status: 400,
      message: 'Too many drivers (81, max 80)',
    });
    expect(lapChartError(403, { message: 'NOT_ALLOWED: only admins and Staff can save lap charts' })).toMatchObject({
      code: 'NOT_ALLOWED',
      status: 403,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(lapChartError(500, 'boom')).toMatchObject({ code: 'UNKNOWN', status: 500 });
  });
});

describe('the original file (BR1.9)', () => {
  it('uploads under a random name, records it for the saved version, then removes the file it replaced', async () => {
    const calls = stubFetch([
      { body: { Key: 'x' } },
      { body: '"77/race-2-older.json.gz"' },
      { body: [{ name: '77/race-2-older.json.gz' }] },
    ]);
    const result = await storeLapChartOriginal(ENV, 'staff-jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'race',
      raceNumber: 2,
      version: 4,
    });
    expect(result.ok).toBe(true);
    const path = (result as { path: string }).path;
    expect(path).toMatch(/^77\/race-2-[0-9a-f-]{36}\.json\.gz$/);
    expect(path).not.toContain('-4.');
    expect(calls[0]).toMatchObject({ method: 'POST', url: `https://db.example.test/storage/v1/object/lap-charts/${path}` });
    expect(calls[1].url).toBe('https://db.example.test/rest/v1/rpc/set_session_lap_chart_original');
    expect(calls[1].body).toEqual({ p_subsession_id: 77, p_session: 'race', p_race_number: 2, p_version: 4, p_path: path });
    // The replaced file is removed with the caller's own token (Staff included), after the swap.
    expect(calls[2]).toMatchObject({
      method: 'DELETE',
      url: 'https://db.example.test/storage/v1/object/lap-charts',
      auth: 'Bearer staff-jwt',
      body: { prefixes: ['77/race-2-older.json.gz'] },
    });
    expect(result).toMatchObject({ previousPath: '77/race-2-older.json.gz', previousRemoved: true });
    expect(lapChartOriginalPath(5, { session: 'qualifying', raceNumber: 0 }, 'ABC')).toBe('5/qualifying-abc.json.gz');
  });

  it('removes nothing for a first upload, which replaces no file', async () => {
    const calls = stubFetch([{ body: {} }, { body: 'null' }]);
    const result = await storeLapChartOriginal(ENV, 'staff-jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'qualifying',
      raceNumber: 0,
      version: 1,
    });
    expect(result).toMatchObject({ ok: true, previousPath: null, previousRemoved: false });
    expect(calls.map((c) => c.method)).toEqual(['POST', 'POST']);
  });

  it('does not throw when the old file cannot be removed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubFetch([{ body: {} }, { body: '"77/race-2-older.json.gz"' }, { status: 403, body: { message: 'denied' } }]);
    const result = await storeLapChartOriginal(ENV, 'staff-jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'race',
      raceNumber: 2,
      version: 1,
    });
    expect(result).toMatchObject({ ok: true, previousPath: '77/race-2-older.json.gz', previousRemoved: false });
    expect(warn).toHaveBeenCalled();
  });

  it('counts an empty delete answer (the policy kept the file) as not removed, without throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubFetch([{ body: {} }, { body: '"77/race-2-older.json.gz"' }, { body: [] }]);
    const result = await storeLapChartOriginal(ENV, 'staff-jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'race',
      raceNumber: 2,
      version: 2,
    });
    expect(result).toMatchObject({ ok: true, previousRemoved: false });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('nothing deleted'));
  });

  it('keeps the old original linked when the new upload fails: no swap and no removal', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const calls = stubFetch([{ status: 500, body: { message: 'storage down' } }]);
    const result = await storeLapChartOriginal(ENV, 'staff-jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'race',
      raceNumber: 2,
      version: 2,
    });
    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(calls).toHaveLength(1);
  });

  it('removes its own upload when the version moved on, and reports it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const calls = stubFetch([{ body: {} }, { status: 400, body: { message: 'STALE: a newer lap chart was saved' } }, { body: [] }]);
    const result = await storeLapChartOriginal(ENV, 'jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'practice',
      raceNumber: 0,
      version: 1,
    });
    expect(result).toMatchObject({ ok: false, code: 'STALE' });
    expect(calls[2].method).toBe('DELETE');
  });

  it('keeps its upload and logs the path when the swap outcome is unknown (the connection dropped)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const calls: string[] = [];
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      calls.push(init?.method ?? 'GET');
      if (calls.length === 2) throw new TypeError('network connection lost');
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const result = await storeLapChartOriginal(ENV, 'jwt', new Blob(['gz']), {
      subsessionId: 77,
      session: 'race',
      raceNumber: 2,
      version: 2,
    });
    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(calls).toHaveLength(2);
    expect(calls).not.toContain('DELETE');
    expect(String(warn.mock.calls[0][0])).toMatch(/kept 77\/race-2-[0-9a-f-]+\.json\.gz/);
  });
});

describe('deleting (BR1.1)', () => {
  it('passes back a refusal for Staff as 403', async () => {
    stubFetch([{ status: 400, body: { code: '42501', message: 'NOT_ALLOWED: only full admins can delete lap charts' } }]);
    expect(await deleteSessionLapChart(ENV, 'staff-jwt', 77, { session: 'race', raceNumber: 1 })).toMatchObject({
      ok: false,
      code: 'NOT_ALLOWED',
      status: 403,
    });
  });

  it('removes the original after a full admin deletes the row', async () => {
    const calls = stubFetch([{ body: '"77/race-1-a.json.gz"' }, { body: [{ name: '77/race-1-a.json.gz' }] }]);
    expect(await deleteSessionLapChart(ENV, 'admin-jwt', 77, { session: 'race', raceNumber: 1 })).toEqual({
      ok: true,
      originalPath: '77/race-1-a.json.gz',
    });
    expect(calls[0].body).toEqual({ p_subsession_id: 77, p_session: 'race', p_race_number: 1 });
    expect(calls[1]).toMatchObject({ method: 'DELETE', url: 'https://db.example.test/storage/v1/object/lap-charts' });
  });
});
