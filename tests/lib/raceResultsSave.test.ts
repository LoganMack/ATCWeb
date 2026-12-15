/**
 * Edit Results with finishing positions (FR1.2, FR1.3, FR1.5): how the posted `positions[<cust_id>]` and
 * `incidents[<cust_id>]` fields are read, the request saveRaceResults sends to set_race_results and how its
 * errors become result codes. The database rules themselves are checked in
 * supabase/checks/race-positions-fixtures.sql. PostgREST is stubbed through fetch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePositionChanges, readIncidentChanges, saveRaceResults } from '../../src/lib/db/raceIncidents';

const env = { url: 'https://project.example.test', anonKey: 'anon-key' };
const respond = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const raised = (code: string, details: string | null = null, hint: string | null = null) =>
  respond({ code, message: 'refused', details, hint }, 400);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function form(fields: [string, string][]): FormData {
  const data = new FormData();
  data.set('intent', 'save-incidents');
  data.set('race_number', '1');
  for (const [key, value] of fields) data.append(key, value);
  return data;
}

describe('parsePositionChanges', () => {
  it('reads whole positions from 1 to 999', () => {
    expect(
      parsePositionChanges(
        form([
          ['positions[101]', '5'],
          ['positions[102]', ' 1 '],
          ['positions[103]', '999'],
          ['incidents[101]', '3'],
        ]),
      ),
    ).toEqual([
      { cust_id: 101, position: 5 },
      { cust_id: 102, position: 1 },
      { cust_id: 103, position: 999 },
    ]);
  });

  it('returns an empty list when no position was changed', () => {
    expect(parsePositionChanges(form([['incidents[101]', '3']]))).toEqual([]);
  });

  it.each([
    ['zero', [['positions[101]', '0']]],
    ['over 999', [['positions[101]', '1000']]],
    ['blank', [['positions[101]', '']]],
    ['decimal', [['positions[101]', '2.5']]],
    ['negative', [['positions[101]', '-3']]],
    ['bad key', [['positions[abc]', '3']]],
    [
      'repeated driver',
      [
        ['positions[101]', '3'],
        ['positions[101]', '4'],
      ],
    ],
  ] as [string, [string, string][]][])('refuses a %s value', (_label, fields) => {
    expect(parsePositionChanges(form(fields))).toBeNull();
  });
});

describe('readIncidentChanges', () => {
  it('allows a save with no incident fields, unlike parseIncidentChanges', () => {
    expect(readIncidentChanges(form([['positions[101]', '2']]))).toEqual([]);
    expect(readIncidentChanges(form([['incidents[101]', '4']]))).toEqual([{ cust_id: 101, incidents: 4 }]);
    expect(readIncidentChanges(form([['incidents[101]', 'x']]))).toBeNull();
  });
});

describe('saveRaceResults', () => {
  it('posts incidents and positions in one call with the caller token', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(respond({ incidents_changed: 1, positions_changed: 2, scoring_issue: null }));
    vi.stubGlobal('fetch', fetchMock);
    const incidents = [{ cust_id: 101, incidents: 4 }];
    const positions = [
      { cust_id: 102, position: 5 },
      { cust_id: 103, position: 3 },
    ];
    await expect(saveRaceResults(env, 'admin-token', 9001, 2, incidents, positions)).resolves.toEqual({
      ok: true,
      incidentsChanged: 1,
      positionsChanged: 2,
      scoringIssue: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://project.example.test/rest/v1/rpc/set_race_results');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer admin-token');
    expect(init.headers.apikey).toBe('anon-key');
    expect(JSON.parse(init.body)).toEqual({
      p_subsession_id: 9001,
      p_race_number: 2,
      p_incidents: incidents,
      p_positions: positions,
    });
  });

  it('passes a scoring issue back with a successful save', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          respond({ incidents_changed: 0, positions_changed: 1, scoring_issue: 'No ruleset' }),
        ),
    );
    await expect(saveRaceResults(env, 't', 1, 1, [], [{ cust_id: 1, position: 2 }])).resolves.toEqual({
      ok: true,
      incidentsChanged: 0,
      positionsChanged: 1,
      scoringIssue: 'No ruleset',
    });
  });

  it.each([
    ['42501', null, null, 'not_full_admin', null],
    ['22023', '991900002', 'position', 'invalid_position', 991900002],
    ['22023', '991900002', null, 'invalid_count', 991900002],
    ['23505', '991900003', null, 'position_taken', 991900003],
    ['P0002', '991900004', null, 'not_in_race', 991900004],
    ['SC001', null, null, 'season_locked', null],
    ['XX000', null, null, 'save_failed', null],
  ])('maps %s (detail %s, hint %s) to %s', async (code, details, hint, expected, custId) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(raised(code, details, hint)));
    await expect(saveRaceResults(env, 't', 1, 1, [], [{ cust_id: 1, position: 2 }])).resolves.toEqual({
      ok: false,
      code: expected,
      custId,
    });
  });

  it('turns a network failure or an unreadable error into save_failed without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(saveRaceResults(env, 't', 1, 1, [], [{ cust_id: 1, position: 2 }])).resolves.toEqual({
      ok: false,
      code: 'save_failed',
      custId: null,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond('<html>bad gateway</html>', 502)));
    await expect(saveRaceResults(env, 't', 1, 1, [], [{ cust_id: 1, position: 2 }])).resolves.toEqual({
      ok: false,
      code: 'save_failed',
      custId: null,
    });
  });
});
