/**
 * The pin editor's report read (getIncidentReportTurnRows in src/lib/incidentReports.ts; NFR1-NFR3): one
 * request with the admin's token for only the report id, round and turn, none for no rounds, and [] with a
 * logged error when the read fails. PostgREST is stubbed through fetch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getIncidentReportTurnRows } from '../../src/lib/incidentReports';

const env = { url: 'https://project.supabase.co', anonKey: 'anon-key' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getIncidentReportTurnRows', () => {
  it('reads only the match columns for the given rounds, with the admin token', async () => {
    const row = { id: 'r1', subsession_id: 11, turn: '4' };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([row]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const rows = await getIncidentReportTurnRows(env, 'admin-token', [11, 22]);

    expect(rows).toEqual([row]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/rest/v1/incident_reports?');
    expect(url).toContain('select=id,subsession_id,turn&');
    expect(url).toContain('subsession_id=in.(11,22)');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer admin-token');
  });

  it('makes no request for an empty round list', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await getIncidentReportTurnRows(env, 'admin-token', [])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns no rows and logs when the read fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await getIncidentReportTurnRows(env, 'admin-token', [11])).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith('Failed to load incident report turns:', expect.stringContaining('500'));
  });
});
