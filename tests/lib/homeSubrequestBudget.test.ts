/**
 * The homepage fragment's subrequest budget (NFR2, BR4.1): its loaders, run in the order src/pages/home/fragment.astro
 * runs them with one request memo, stay within the Workers Free plan's 50 subrequests, and read the saved season
 * numbers at most once however many cards ask. fetch is stubbed with one current season, one round with one
 * result and one broadcast, so every card takes its full path; no network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { getNewsPosts } from '../../src/lib/db/client';
import { getChampionshipRoundNumbers, getUpcomingEvents } from '../../src/lib/db/events';
import { getAllCircuitLayouts, getCircuitLogoBackgrounds } from '../../src/lib/db/circuits';
import { getScoringRulesets, getSeasons } from '../../src/lib/db/seasons';
import { getDriverClasses } from '../../src/lib/db/lookups';
import { getStandingsExcludedRoundIds } from '../../src/lib/db/rounds';
import { getCarLogos } from '../../src/lib/db/assets';
import { getAllNewsPostTags } from '../../src/lib/db/news';
import { RequestMemo } from '../../src/lib/requestMemo';
import { loadSeasonNumberBook } from '../../src/lib/seasonCarNumbers';
import { driversSelect, getAllTeamSeasonLogosSafe, getTeamsBasic } from '../../src/lib/results/rows';
import { loadHomeStandings } from '../../src/lib/results/standingsView';
import { currentSeason } from '../../src/lib/results/shared';
import { loadSeasonLeaders } from '../../src/lib/results/seasonLeaders';
import { getPreviousResultWidget } from '../../src/lib/results/previousResult';
import { getAllBroadcastVideos, getBroadcastRoundDetails } from '../../src/lib/results/broadcasts';
import {
  getReportingPeriodHours,
  getReportingWindowForRound,
  isRoundPosted,
} from '../../src/lib/incidentReports';

const LIMIT = 50;

const season = {
  id: 's1',
  name: 'ATC18',
  number: 18,
  is_current: true,
  delta_team_enabled: true,
  gamma_enabled: true,
  delta_enabled: true,
  logo_url: null,
  logo_url_light: null,
  extra_drop_weeks: 0,
  ruleset_id: null,
};
const round = {
  subsession_id: 900,
  season_id: 's1',
  start_time: '2026-11-01T20:00:00Z',
  track_name: 'Test Park',
  layout: null,
  event_id: null,
  round_number: 1,
};
const driver = {
  id: 'd1',
  name: 'Ann Driver',
  car_number: 12,
  photo_url: null,
  iracing_cust_id: 101,
  is_rookie: false,
  nationality_1: null,
  nationality_2: null,
  is_ai: false,
  is_hidden: false,
};
const score = {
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
  set: 'final',
  shown_set: 'final',
  shown_position: 1,
  shown_class_position: 1,
  position: 1,
  class_position: 1,
  total_points: 10,
  class_total: 10,
};
const raw = {
  subsession_id: 900,
  race_number: 1,
  cust_id: 101,
  finish_position: 1,
  starting_position: 1,
  laps_complete: 20,
  laps_led: 5,
  incidents: 0,
  interval: 0,
  car_name: 'Car',
};

const tables: Record<string, unknown[]> = {
  seasons: [season],
  curated_rounds: [round],
  drivers_shown: [driver],
  driver_classes: [{ id: 1, name: 'Alpha', sort_order: 1 }],
  race_score_results_public: [score],
  curated_race_results_shown: [raw],
  race_links: [{ subsession_id: 900, race_number: 1, broadcast_url: 'https://www.youtube.com/watch?v=abc' }],
  driver_season_car_numbers: [{ driver_id: 'd1', season_id: 's1', car_number: 7 }],
  // The stored round stats are current, as in production, so the standings take their stored path.
  'rpc/round_stats_status': [{ season_id: 's1', current: true, reason: null }],
};

function stubFetch(): string[] {
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const path = new URL(String(input)).pathname.split('/rest/v1/')[1] ?? String(input);
    paths.push(path);
    return new Response(JSON.stringify(tables[path] ?? []), { status: 200 });
  });
  return paths;
}

/** The fragment's frontmatter loaders, in its order, sharing one request env. */
async function renderHomepageLoaders(env: SupabaseEnv) {
  let seasons: Awaited<ReturnType<typeof getSeasons>> = [];
  let refs: Parameters<typeof loadHomeStandings>[3] | null = null;
  await Promise.all([
    (async () => {
      const [, events] = await Promise.all([
        getNewsPosts(env, 16),
        getUpcomingEvents(env, 4),
        getAllCircuitLayouts(env),
        getCircuitLogoBackgrounds(env),
      ]);
      const ids = [...new Set(events.map((e) => e.season_id).filter((id): id is string => !!id))];
      await getChampionshipRoundNumbers(env, ids);
    })(),
    (async () => {
      seasons = await getSeasons(env);
    })(),
    getAllNewsPostTags(env),
    (async () => {
      const videos = await getAllBroadcastVideos(env);
      if (videos[0]) await getBroadcastRoundDetails(env, videos[0].subsession_id, videos[0].season_id);
    })(),
    (async () => {
      const [widget, hours] = await Promise.all([getPreviousResultWidget(env), getReportingPeriodHours(env)]);
      if (!widget) return;
      await Promise.all([
        isRoundPosted(env, widget.subsessionId),
        getReportingWindowForRound(env, widget.subsessionId, widget.startTime, hours),
      ]);
    })(),
    (async () => {
      const [classes, drivers, excludedIds, rulesets, teams, carLogos, seasonLogoRows] = await Promise.all([
        getDriverClasses(env),
        driversSelect(env),
        getStandingsExcludedRoundIds(env),
        getScoringRulesets(env),
        getTeamsBasic(env),
        getCarLogos(env),
        getAllTeamSeasonLogosSafe(env),
      ]);
      refs = { classes, drivers, excludedIds, rulesets, teams, carLogos, seasonLogoRows };
    })(),
  ]);
  const active = currentSeason(seasons);
  expect(active).toBeTruthy();
  expect(refs).toBeTruthy();
  const home = await loadHomeStandings(env, active!, [undefined, 1], refs!);
  // The standings widget and Season Leaders swap numbers with the book the Previous Result card already read.
  await loadSeasonNumberBook(env);
  await loadSeasonLeaders(env, { ...refs!, season: active!, overallStandings: home.overall });
  return home;
}

function homepageEnv(): SupabaseEnv {
  return { url: 'https://db.example.test', anonKey: 'anon', memo: new RequestMemo(false) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('homepage subrequest budget (NFR2)', () => {
  it('stays within 50 subrequests and reads the saved season numbers once', async () => {
    const paths = stubFetch();
    const env = homepageEnv();
    await renderHomepageLoaders(env);
    // 46 before season numbers; the round results, qualifying, practice, standings widget and Season Leaders
    // share one more.
    expect(paths.filter((p) => p === 'driver_season_car_numbers')).toHaveLength(1);
    expect(paths.length).toBe(47);
    expect(paths.length).toBeLessThanOrEqual(LIMIT);
  });

  it('shows the Previous Result driver with their season number', async () => {
    stubFetch();
    const widget = await getPreviousResultWidget(homepageEnv());
    const raceRows = widget?.sessions.find((s) => s.key.startsWith('race-'))?.tabs[0].rows ?? [];
    expect(raceRows.map((r) => ('driver' in r ? r.driver.car_number : null))).toEqual([7]);
  });
});
