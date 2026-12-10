/**
 * How each page group applies season car numbers (FR2, FR3, FR2.6, BR2.1): the shared round loader, the
 * stewards' all-driver map, champion cards and award rows with each row's season, the Incident Submissions
 * involved cars and viewer highlight, Season Leaders, Interviews and the Teams roster. fetch is stubbed; no
 * network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { RequestMemo } from '../../src/lib/requestMemo';
import { getRoundResults } from '../../src/lib/results/roundResults';
import { getQualifyingForSubsession } from '../../src/lib/results/sessions';
import {
  getViewerCarNumber,
  seasonInvolvedCars,
  withSeasonInvolvedCars,
  type IncidentSubmissionDbRow,
} from '../../src/lib/incidentSubmissions';
import { leaderDriversForSeason } from '../../src/lib/home/seasonLeadersPayload';
import { withInterviewSeasonNumbers, type MemberInterview } from '../../src/lib/interviewsFeed';
import {
  shownCarNumber,
  withChampionSeasonNumbers,
  withSeasonNumbers,
  withSeasonNumbersById,
  withSeasonNumbersOnRows,
  type SeasonNumberBook,
} from '../../src/lib/seasonCarNumbers';
import type { DriverBasic } from '../../src/lib/results/rows';
import type { LeaderList } from '../../src/lib/results/seasonLeaders';

function driver(id: string, car: number | null, custId: number): DriverBasic {
  return {
    id,
    name: `Driver ${id.toUpperCase()}`,
    car_number: car,
    photo_url: null,
    iracing_cust_id: custId,
    is_rookie: false,
    nationality_1: null,
    nationality_2: null,
    is_ai: false,
    is_hidden: false,
  };
}

// A ran #7 in ATC16 (s16) and is #12 now; D is #9 in ATC16 and now; C has a stale s16 row but did not race.
const a = driver('a', 12, 101);
const d = driver('d', 9, 104);
const c = driver('c', 44, 103);
const seasonRows = [
  { driver_id: 'a', season_id: 's16', car_number: 7 },
  { driver_id: 'c', season_id: 's16', car_number: 3 },
  { driver_id: 'a', season_id: 's18', car_number: 21 },
];
const book: SeasonNumberBook = new Map(
  seasonRows.map((r) => [`${r.driver_id}:${r.season_id}`, r.car_number]),
);

function score(driverId: string, position: number) {
  return {
    subsession_id: 900,
    race_number: 1,
    driver_id: driverId,
    season_id: 's16',
    class_id: 1,
    team_id: null,
    finish_position: position,
    classified: true,
    dsq: false,
    raw_position: position,
    shown_set: 'final',
    shown_position: position,
    shown_class_position: position,
    shown_laps_down: 0,
    shown_gap_ms: 0,
    shown_race_time_ms: null,
    shown_finish_points: 10,
    shown_class_points: 0,
    shown_finesse_bonus: 0,
    shown_pole_bonus: 0,
    shown_aggression_bonus: 0,
    shown_lap_led_bonus: 0,
    shown_fewest_incidents_bonus: 0,
    shown_fastest_lap_bonus: 0,
    shown_sprint_sweep_bonus: 0,
    shown_points_deduction: 0,
    shown_overall_total: 10,
    shown_class_total: 10,
    shown_penalised: false,
    raw_class_position: position,
    raw_overall_total: 10,
    raw_class_total: 10,
  };
}

function raw(custId: number, position: number) {
  return {
    subsession_id: 900,
    race_number: 1,
    cust_id: custId,
    finish_position: position,
    starting_position: position,
    adjusted_position: null,
    incidents: 0,
    laps_complete: 20,
    laps_led: 0,
    car_name: null,
    interval_ten_thousandths: 0,
  };
}

/** One ATC16 round (or, with `seasonId` null, a round with no season) where D won and A was second. */
function stubRound(seasonId: string | null) {
  const paths: string[] = [];
  const tables: Record<string, unknown[]> = {
    race_score_results_public: [score('d', 1), score('a', 2)],
    curated_race_results_shown: [raw(104, 1), raw(101, 2)],
    curated_qualifying_shown: [
      {
        subsession_id: 900,
        cust_id: 101,
        display_name: 'A',
        car_class_name: null,
        qual_position: 1,
        best_lap_ten_thousandths: 900000,
      },
    ],
    drivers_shown: [a, d, c],
    curated_rounds: [
      {
        subsession_id: 900,
        season_id: seasonId,
        start_time: '2026-01-01T20:00:00Z',
        track_name: 'Test Park',
      },
    ],
    driver_season_car_numbers: seasonRows,
  };
  vi.stubGlobal('fetch', async (input: string) => {
    const path = new URL(String(input)).pathname.split('/rest/v1/')[1];
    paths.push(path);
    return new Response(JSON.stringify(tables[path] ?? []), { status: 200 });
  });
  return paths;
}

function env(): SupabaseEnv {
  return { url: 'https://db.example.test', anonKey: 'anon', memo: new RequestMemo(false) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('round pages through getRoundResults (FR2.1, FR2.5, FR2.6)', () => {
  it('lists A as #7 in an ATC16 round, before D (#9), as the Report Incident list sorts', async () => {
    stubRound('s16');
    const results = await getRoundResults(env(), 900);
    const rows = results.overall.get(1) ?? [];
    expect(rows.map((r) => [r.driver.id, r.driver.car_number])).toEqual([
      ['d', 9],
      ['a', 7],
    ]);
    // The results page's Report Incident order: by the number shown.
    const byNumber = rows
      .map((r) => r.driver)
      .sort((x, y) => (x.car_number ?? Infinity) - (y.car_number ?? Infinity));
    expect(byNumber.map((x) => x.id)).toEqual(['a', 'd']);
  });

  it('shows primary numbers and reads no season numbers for a round with no season (FR1.5)', async () => {
    const paths = stubRound(null);
    const results = await getRoundResults(env(), 900);
    expect((results.overall.get(1) ?? []).map((r) => r.driver.car_number)).toEqual([9, 12]);
    expect(paths).not.toContain('driver_season_car_numbers');
  });

  it('numbers qualifying for the round season when given it, sharing the one read', async () => {
    const paths = stubRound('s16');
    const e = env();
    await getRoundResults(e, 900);
    const qualifying = await getQualifyingForSubsession(e, 900, 's16');
    expect(qualifying.overall[0].driver.car_number).toBe(7);
    expect(paths.filter((p) => p === 'driver_season_car_numbers')).toHaveLength(1);
    // Without a season (old callers) the primary number shows.
    expect((await getQualifyingForSubsession(e, 900)).overall[0].driver.car_number).toBe(12);
  });
});

describe("the Incidents page's all-driver map (FR2.2, FR1.4, BR1.5)", () => {
  it("gives the round's drivers their season number and everyone else on the roster the primary one", () => {
    const roster = new Map([a, d, c].map((x) => [x.id, x]));
    const shown = withSeasonNumbersById(roster, 's16', book, new Set(['a', 'd']));
    expect(shown.get('a')?.car_number).toBe(7);
    expect(shown.get('d')?.car_number).toBe(9);
    // C has an s16 row but no result in the round: the picker shows C's primary number.
    expect(shown.get('c')?.car_number).toBe(44);
    // Option values stay driver ids.
    expect([...shown.values()].map((x) => x.id)).toEqual(['a', 'd', 'c']);
  });
});

describe('champion cards and award rows use each row season (FR3.2, FR3.3)', () => {
  it("shows A's ATC16 card as #7 and A's ATC18 card as #21", () => {
    const entries = [
      { season: { id: 's18' }, standing: { driver: a, totalPoints: 100 } },
      { season: { id: 's16' }, standing: { driver: a, totalPoints: 90 } },
    ];
    const shown = withChampionSeasonNumbers(entries, book);
    expect(shown.map((e) => e.standing.driver.car_number)).toEqual([21, 7]);
    expect(shown[0].standing.totalPoints).toBe(100);
    expect(entries[1].standing.driver.car_number).toBe(12);
  });

  it("numbers each award row's winners for that row's season", () => {
    expect([a, d].map((x) => shownCarNumber(x, 's16', book, true))).toEqual([7, 9]);
    expect(shownCarNumber(a, 's17', book, true)).toBe(12);
  });

  it('swaps every standings row driver for the selected season (FR3.1)', () => {
    const rows = [
      { driver: a, position: 1 },
      { driver: d, position: 2 },
    ];
    expect(withSeasonNumbersOnRows(rows, 's16', book).map((r) => r.driver.car_number)).toEqual([7, 9]);
    expect(withSeasonNumbersOnRows(rows, 's16', book)[1]).toBe(rows[1]);
  });
});

describe('Incident Submissions (FR2.3)', () => {
  const submissions: IncidentSubmissionDbRow[] = [
    { id: 'r1', submission_number: 1, session: 'race:1', lap: 3, involved_cars: ['9', '12'] },
    { id: 'r2', submission_number: 2, session: 'race:1', lap: 5, involved_cars: [] },
  ];

  it('maps the database primary numbers to season numbers, sorted by them', () => {
    const byPrimary = new Map([a, d].map((x) => [String(x.car_number), x]));
    expect(seasonInvolvedCars(['9', '12', '55'], byPrimary, 's16', book)).toEqual(['7', '9', '55']);
  });

  it('reads the drivers only when the season has saved numbers, and keeps the rows on a failure', async () => {
    const paths = stubRound('s16');
    const shown = await withSeasonInvolvedCars(env(), submissions, 's16');
    expect(shown[0].involved_cars).toEqual(['7', '9']);
    expect(paths.sort()).toEqual(['driver_season_car_numbers', 'drivers_shown']);

    const none = stubRound('s16');
    expect(await withSeasonInvolvedCars(env(), submissions, 's99')).toBe(submissions);
    expect(none).toEqual(['driver_season_car_numbers']);
    expect(await withSeasonInvolvedCars(env(), submissions, null)).toBe(submissions);
  });

  it('gives the viewer their season number, matching the involved cars', async () => {
    vi.stubGlobal('fetch', async (input: string) => {
      const path = new URL(String(input)).pathname.split('/rest/v1/')[1];
      const body = path === 'drivers_shown' ? [{ car_number: 12 }] : seasonRows;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    await expect(getViewerCarNumber(env(), 'a', 's16')).resolves.toBe('7');
    await expect(getViewerCarNumber(env(), 'a', 's17')).resolves.toBe('12');
    await expect(getViewerCarNumber(env(), 'a')).resolves.toBe('12');
  });
});

describe('Season Leaders, Interviews and Teams (FR3.4, FR3.6, FR3.7)', () => {
  it('numbers the leaders for the card season and leaves everyone else primary', () => {
    const lists = [{ rows: [{ driverId: 'a' }] }] as unknown as LeaderList[];
    const shown = leaderDriversForSeason(lists, [a, c], 's16', book);
    expect(shown.map((x) => x.car_number)).toEqual([7, 44]);
  });

  it("numbers each interviewed driver for the interview's season", () => {
    const interviews = [
      {
        id: 'i1',
        subsession_id: 900,
        driver_id: 'a',
        duration_seconds: 60,
        created_at: '',
        drivers: { id: 'a', name: 'A', car_number: 12, is_hidden: false },
      },
      { id: 'i2', subsession_id: 900, driver_id: 'x', duration_seconds: 60, created_at: '', drivers: null },
    ] satisfies MemberInterview[];
    const shown = withInterviewSeasonNumbers(interviews, 's16', book);
    expect(shown[0].drivers?.car_number).toBe(7);
    expect(shown[1]).toBe(interviews[1]);
  });

  it("numbers the season's roster drivers and sorts by the shown number (FR2.6)", () => {
    const roster = withSeasonNumbers([d, a], 's16', book, new Set(['a', 'd'])).sort(
      (x, y) => (x.car_number ?? Infinity) - (y.car_number ?? Infinity),
    );
    expect(roster.map((x) => [x.id, x.car_number])).toEqual([
      ['a', 7],
      ['d', 9],
    ]);
  });
});
