/**
 * loadSeasonLeaders' reads (BR9.3, BR9.4, NFR1): on the homepage the card adds six REST calls (the season's
 * scores, raw results, penalties and lap stats, circuits, and the prior-veterans function), sharing the
 * rounds-with-layouts and circuit-layouts reads the fragment already made; no results and a failed read
 * give their states, never an error. fetch is stubbed; no network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { getAllCircuitLayouts } from '../../src/lib/db/circuits';
import { RequestMemo } from '../../src/lib/requestMemo';
import { getRoundsWithLayoutsForSeasons } from '../../src/lib/results/rounds';
import { loadSeasonLeaders } from '../../src/lib/results/seasonLeaders';

const season = {
  id: 's1',
  name: 'ATC99',
  number: 99,
  is_current: true,
} as unknown as Parameters<typeof loadSeasonLeaders>[1]['season'];
const drivers = [
  {
    id: 'd1',
    name: 'Ann Driver',
    car_number: 7,
    photo_url: null,
    iracing_cust_id: 101,
    is_rookie: false,
    nationality_1: null,
    nationality_2: null,
    is_ai: false,
  },
];
const classes = [{ id: 1, name: 'Alpha', sort_order: 1 }];

const scoreRow = {
  subsession_id: 900,
  race_number: 1,
  driver_id: 'd1',
  season_id: 's1',
  class_id: 1,
  team_id: null,
  classified: true,
  dsq: false,
  finish_position: 1,
  raw_position: 1,
  shown_set: 'final',
  shown_position: 1,
  shown_class_position: 1,
};

interface Stub {
  paths: string[];
}

/** Answers every REST call by table; `failRpc` makes the prior-veterans function fail. */
function stubFetch({ scores = [scoreRow], failRpc = false } = {}): Stub {
  const stub: Stub = { paths: [] };
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(String(input));
    const path = url.pathname.split('/rest/v1/')[1];
    stub.paths.push(path);
    if (path === 'rpc/prior_veteran_driver_ids')
      return failRpc ? new Response('boom', { status: 500 }) : new Response('[]', { status: 200 });
    if (path === 'race_score_results_public') return new Response(JSON.stringify(scores), { status: 200 });
    if (path === 'curated_rounds')
      return new Response(
        JSON.stringify([
          {
            subsession_id: 900,
            season_id: 's1',
            start_time: '2026-11-01T20:00:00Z',
            track_name: 'Test Park',
            layout: null,
          },
        ]),
        { status: 200 },
      );
    return new Response('[]', { status: 200 });
  });
  return stub;
}

function homepageEnv() {
  return {
    url: 'https://db.example.test',
    anonKey: 'anon',
    memo: new RequestMemo(false),
    subrequests: { count: 0 },
  } as unknown as SupabaseEnv & { subrequests: { count: number } };
}

const refs = { season, drivers, classes, excludedIds: new Set<number>(), rulesets: [] };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadSeasonLeaders', () => {
  it('adds six reads to the homepage, sharing the rounds and layouts reads already made', async () => {
    const stub = stubFetch();
    const env = homepageEnv();
    // What the fragment has already read before the card: the stored standings' rounds, and every layout.
    await Promise.all([getRoundsWithLayoutsForSeasons(env, ['s1']), getAllCircuitLayouts(env)]);
    env.subrequests.count = 0;
    stub.paths.length = 0;

    const result = await loadSeasonLeaders(env, refs);

    expect(result.status).toBe('ok');
    expect(env.subrequests.count).toBe(6);
    expect(stub.paths.sort()).toEqual(
      [
        'circuits',
        'curated_race_results_shown',
        'curated_race_results_shown',
        'penalties_shown',
        'race_score_results_public',
        'rpc/prior_veteran_driver_ids',
      ].sort(),
    );
  });

  it('reports no results yet when the season has no scored rows', async () => {
    stubFetch({ scores: [] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await loadSeasonLeaders(homepageEnv(), refs)).toEqual({ status: 'no-results' });
  });

  it('gives the unavailable state, not an error, when a read fails', async () => {
    stubFetch({ failRpc: true });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await loadSeasonLeaders(homepageEnv(), refs)).toEqual({ status: 'unavailable' });
    expect(errorSpy).toHaveBeenCalled();
  });
});
