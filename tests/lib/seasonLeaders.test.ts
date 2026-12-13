/**
 * Season Leaders (BR7.1 to BR7.13, BR9.1, BR9.2): Overall values match the awards page on a full real season
 * (ATC17), and a small hand-made season covers the per-class variants, Rookie, the margin lists, ties at
 * fifth, the attendance gate, empty lists, masking and AI entrants. Pure; no network.
 */
import { describe, expect, it } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { listKey } from '../../src/lib/awardCategories';
import { buildSeasonLeadersPayload } from '../../src/lib/home/seasonLeadersPayload';
import type { DriverSeasonExtendedStats } from '../../src/lib/results/extendedStats';
import { buildOverallSeasonStandings } from '../../src/lib/results/standings';
import type { DriverSeasonStanding } from '../../src/lib/results/standingsCore';
import { buildSeasonOverallContext } from '../../src/lib/results/seasonContext';
import type { CuratedRaceResultRow, DriverBasic, RawLapStatsRow, ScoreRow } from '../../src/lib/results/rows';
import {
  computeSeasonLeaders,
  extendedStatsByClass,
  rankTopFive,
  type LeaderList,
} from '../../src/lib/results/seasonLeaders';
import { awardValueText, leaderValueText } from '../../src/lib/results/awardMetrics';
import * as atc17 from './awardsFixture';

const env = { url: 'https://db.example.test', anonKey: 'anon' } as SupabaseEnv;
const find = (lists: LeaderList[], key: string) =>
  lists.find((l) => listKey(l.category, l.leaderClass) === key)!;

describe('Overall lists against the awards page (ATC17)', async () => {
  const context = atc17.buildContext();
  const classes = atc17.inputs.classes;
  const overallStandings = buildOverallSeasonStandings({
    season: atc17.season,
    drivers: atc17.inputs.drivers,
    exhibitionIds: atc17.exhibitionIds,
    rulesets: atc17.inputs.rulesets,
    overallContext: context,
  });
  const extendedStats = await extendedStatsByClass(
    env,
    { season: atc17.season, drivers: atc17.inputs.drivers, classes, excludedIds: atc17.exhibitionIds },
    context,
    atc17.circuits,
    atc17.layouts,
    atc17.roundLayouts,
  );
  const lists = computeSeasonLeaders({
    context,
    drivers: atc17.inputs.drivers,
    classes,
    overallStandings,
    extendedStats,
    priorVeterans: new Set(),
    excludedRoundIds: atc17.exhibitionIds,
    circuits: atc17.circuits,
    layouts: atc17.layouts,
    roundLayouts: atc17.roundLayouts,
  });

  // The awards page's winners for this season (tests/lib/awardsParity.test.ts), in the homepage card's wording:
  // Sublime Finesse and Ironman are shortened there (pace-leaders-tweaks FR6, FR7).
  const AWARDS: Record<string, { value: number; id: string; text: string }> = {
    rookie: { value: 1944, id: '49a39606-296b-45ee-8d80-9fb425977a92', text: '1944 pts' },
    sublimeFinesse: {
      value: 191.424242,
      id: 'e9e0cec6-1910-4274-883e-b55e68794a6b',
      text: '191.4 CPI',
    },
    leader: { value: 153, id: 'e33ca879-3092-4d73-9dff-19de78e0c7a4', text: '153 laps led' },
    ironman: { value: 1827.25, id: '7b58a261-3b8f-42c2-870f-5c6432f475d6', text: '1827.3/1835.3km' },
    consistency: { value: 2.9375, id: '49a39606-296b-45ee-8d80-9fb425977a92', text: '2.94 avg finish' },
    bonusFeature: { value: 44, id: '49a39606-296b-45ee-8d80-9fb425977a92', text: '44 bonus pts' },
    nakedAggression: { value: 52, id: '7d8fb73c-1db0-4ff8-9f17-b0a6d083a6bf', text: '+52 net positions' },
    speedDemon: { value: 9, id: '49a39606-296b-45ee-8d80-9fb425977a92', text: '9 fastest laps' },
    dominator: { value: 256618, id: 'fdcd6a29-5e48-4594-b316-02894df03b6f', text: '25.662s margin' },
    defender: { value: 1234, id: '590dd4a5-b0ed-41de-aca0-e52858e8309e', text: '0.123s margin' },
    enduranceSpecialist: { value: 1442, id: '49a39606-296b-45ee-8d80-9fb425977a92', text: '1442 pts' },
    sprintSpecialist: { value: 767, id: '49a39606-296b-45ee-8d80-9fb425977a92', text: '767 pts' },
  };

  it.each(Object.entries(AWARDS))('%s leads with the awards page’s winner and value', (category, want) => {
    const top = find(lists, `${category}:overall`).rows[0];
    expect(top.position).toBe(1);
    expect(top.driverId).toBe(want.id);
    expect(top.value).toBeCloseTo(want.value, 5);
    expect(top.valueText).toBe(want.text);
  });

  it('builds 34 lists of at most five places each', () => {
    expect(lists).toHaveLength(34);
    for (const l of lists) expect(l.rows.every((r) => r.position <= 5)).toBe(true);
  });
});

describe('homepage card value text (pace-leaders-tweaks FR6, FR7, A6)', () => {
  it('shortens Sublime Finesse to CPI and Ironman to X/Ykm on the card', () => {
    expect(leaderValueText('sublimeFinesse', 191.424242)).toBe('191.4 CPI');
    expect(leaderValueText('ironman', 1827.25, 1835.3)).toBe('1827.3/1835.3km');
  });

  it('keeps "X km" for Ironman with no known possible distance', () => {
    expect(leaderValueText('ironman', 1827.25, null)).toBe('1827.3 km');
    expect(leaderValueText('ironman', 1827.25)).toBe('1827.3 km');
  });

  it('leaves the awards page wording and every other category unchanged', () => {
    expect(awardValueText('sublimeFinesse', 191.424242)).toBe('191.4 corners/incident');
    expect(awardValueText('ironman', 1827.25, 1835.3)).toBe('1827.3 km of 1835.3 km');
    expect(leaderValueText('leader', 153)).toBe(awardValueText('leader', 153));
    expect(leaderValueText('dominator', 256618)).toBe('25.662s margin');
  });
});

// --- A small hand-made season ---------------------------------------------

const ALPHA = 1;
const GAMMA = 2;
const DELTA = 3;
const CLASSES = [
  { id: ALPHA, name: 'Alpha', sort_order: 1 },
  { id: GAMMA, name: 'Gamma', sort_order: 2 },
  { id: DELTA, name: 'Delta', sort_order: 3 },
];

const driver = (id: string, cust: number, name: string, extra: Partial<DriverBasic> = {}): DriverBasic => ({
  id,
  name,
  car_number: cust % 100,
  photo_url: null,
  iracing_cust_id: cust,
  is_rookie: false,
  nationality_1: 'gb',
  nationality_2: null,
  is_ai: false,
  ...extra,
});
// The AI entrant is absent from the drivers list, as driversSelect leaves AI out (BR9.2).
const DRIVERS = [
  driver('a1', 101, 'Amy Alpha'),
  driver('a2', 102, 'Al Alpha'),
  driver('g1', 201, 'Gil Gamma'),
  driver('g2', 202, 'Gus Gamma'),
  driver('gh', 203, 'Hidden Driver', { is_hidden: true }),
  driver('d1', 301, 'Dee Delta'),
  driver('d2', 302, 'Dan Delta'),
];
const CLASS_OF: Record<string, number> = {
  a1: ALPHA,
  a2: ALPHA,
  g1: GAMMA,
  g2: GAMMA,
  gh: GAMMA,
  ai: GAMMA,
  d1: DELTA,
  d2: DELTA,
};
const CUST: Record<string, number> = {
  a1: 101,
  a2: 102,
  g1: 201,
  g2: 202,
  gh: 203,
  ai: 299,
  d1: 301,
  d2: 302,
};

interface Entry {
  id: string;
  pos: number;
  cls: number;
  start: number;
  best: number;
  interval: number;
  laps?: number;
}

/** One race: rows in finishing order with class position, start, best lap and interval. */
function race(subsession: number, entries: Entry[]) {
  const scores: ScoreRow[] = [];
  const raw: CuratedRaceResultRow[] = [];
  const laps: RawLapStatsRow[] = [];
  for (const e of entries) {
    scores.push({
      subsession_id: subsession,
      race_number: 1,
      driver_id: e.id,
      season_id: 's1',
      class_id: CLASS_OF[e.id],
      team_id: null,
      classified: true,
      dsq: false,
      finish_position: e.pos,
      raw_position: e.pos,
      set: 'final',
      position: e.pos,
      class_position: e.cls,
      laps_down: 0,
      gap_ms: null,
      race_time_ms: null,
      finish_points: 0,
      class_points: 0,
      finesse_bonus: 0,
      pole_bonus: 0,
      aggression_bonus: 0,
      lap_led_bonus: 0,
      fewest_incidents_bonus: 0,
      fastest_lap_bonus: 0,
      sprint_sweep_bonus: 0,
      points_deduction: 0,
      overall_total: 100 - e.pos * 10,
      class_total: 100 - e.pos * 10,
      penalised: false,
      raw_class_position: e.cls,
      raw_overall_total: 0,
      raw_class_total: 0,
    });
    raw.push({
      subsession_id: subsession,
      race_number: 1,
      cust_id: CUST[e.id],
      finish_position: e.pos,
      starting_position: e.start,
      adjusted_position: null,
      incidents: 2,
      laps_complete: e.laps ?? 20,
      laps_led: 0,
      car_name: null,
      interval_ten_thousandths: e.interval,
    });
    laps.push({
      subsession_id: subsession,
      race_number: 1,
      cust_id: CUST[e.id],
      average_lap_ten_thousandths: 900000,
      best_lap_ten_thousandths: e.best,
    });
  }
  return { scores, raw, laps };
}

// Race 1 (round 1): overall fastest lap a1; Gamma's fastest g2; Gamma margin 5.000s (g1), Delta 0.500s (d1),
// Alpha 2.000s (a1). Race 2 (round 2): a1 wins Alpha by 3.000s; g1 wins Gamma by 1.000s. Race 3 (round 3):
// only a1, g1 and d1 race.
const R1 = race(1, [
  { id: 'a1', pos: 1, cls: 1, start: 4, best: 800000, interval: 0 },
  { id: 'a2', pos: 2, cls: 2, start: 1, best: 810000, interval: 20000 },
  { id: 'g1', pos: 3, cls: 1, start: 6, best: 830000, interval: 40000 },
  { id: 'g2', pos: 4, cls: 2, start: 3, best: 820000, interval: 90000 },
  { id: 'ai', pos: 5, cls: 3, start: 2, best: 700000, interval: 95000 },
  { id: 'gh', pos: 6, cls: 4, start: 5, best: 840000, interval: 100000, laps: 18 },
  { id: 'd1', pos: 7, cls: 1, start: 7, best: 850000, interval: 120000, laps: 19 },
  { id: 'd2', pos: 8, cls: 2, start: 8, best: 860000, interval: 125000, laps: 19 },
]);
const R2 = race(2, [
  { id: 'a1', pos: 1, cls: 1, start: 1, best: 805000, interval: 0 },
  { id: 'a2', pos: 2, cls: 2, start: 2, best: 806000, interval: 30000 },
  { id: 'g2', pos: 3, cls: 1, start: 3, best: 825000, interval: 50000 },
  { id: 'g1', pos: 4, cls: 2, start: 4, best: 826000, interval: 60000 },
  { id: 'd1', pos: 5, cls: 1, start: 5, best: 850000, interval: 90000 },
]);
const R3 = race(3, [
  { id: 'a1', pos: 1, cls: 1, start: 1, best: 805000, interval: 0 },
  { id: 'g1', pos: 2, cls: 1, start: 2, best: 825000, interval: 50000 },
  { id: 'd1', pos: 3, cls: 1, start: 3, best: 850000, interval: 90000 },
]);
const ROUNDS = [1, 2, 3].map((n) => ({
  subsession_id: n,
  season_id: 's1',
  start_time: `2026-0${n}-01T20:00:00Z`,
  track_name: 'Test Park',
  season_label: 'ATC99',
  round_number: n,
  format: 'sprint' as const,
  strength_of_field: null,
  num_drivers: null,
}));
const CIRCUITS = [{ id: 'c', name: 'Test Park', logo_url: null, location: null }];
const LAYOUTS = [
  {
    id: 'l',
    circuit_id: 'c',
    name: 'Full',
    length_km: 5,
    lap_record_seconds: null,
    lap_record_holder: null,
    lap_record_date: null,
    image_url: null,
    corners: 10,
    category: null,
  },
];

function smallSeason(priorVeterans: string[] = []) {
  const context = buildSeasonOverallContext(
    new Set(),
    DRIVERS,
    [...R1.scores, ...R2.scores, ...R3.scores],
    [...R1.raw, ...R2.raw, ...R3.raw],
    [],
    ROUNDS,
    [...R1.laps, ...R2.laps, ...R3.laps],
  );
  const standings = (id: string, points: number, appearances: number) =>
    ({
      driver: DRIVERS.find((d) => d.id === id)!,
      totalPoints: points,
      appearances,
      classId: CLASS_OF[id],
    }) as DriverSeasonStanding;
  const overallStandings = [
    standings('a1', 270, 3),
    standings('a2', 160, 2),
    standings('g1', 190, 3),
    standings('g2', 130, 2),
    standings('gh', 40, 1),
    standings('d1', 160, 3),
    standings('d2', 20, 1),
  ];
  const ext = (id: string, lapsLed: number, bonus: number, km: number) =>
    [id, { lapsLed, bonusPoints: bonus, distanceKm: km, cornersPerIncident: 5, netPositionsChange: 0 }] as [
      string,
      DriverSeasonExtendedStats,
    ];
  const overall = new Map([
    ext('a1', 40, 12, 300),
    ext('g1', 0, 3, 290),
    ext('d1', 0, 0, 280),
    ext('gh', 0, 0, 90),
  ]);
  return computeSeasonLeaders({
    context,
    drivers: DRIVERS,
    classes: CLASSES,
    overallStandings,
    extendedStats: {
      overall,
      gamma: new Map([ext('g1', 0, 3, 290)]),
      delta: new Map([ext('d1', 0, 0, 280)]),
    },
    priorVeterans: new Set(priorVeterans),
    excludedRoundIds: new Set(),
    circuits: CIRCUITS,
    layouts: LAYOUTS,
    roundLayouts: new Map(),
  });
}

describe('per-class variants', () => {
  const lists = smallSeason();
  const ids = (key: string) => find(lists, key).rows.map((r) => r.driverId);

  it('counts Speed Demon within the class for a class list, and never the AI entrant', () => {
    // Race 1: the AI entrant set the fastest lap but is not a driver here, so a1 gets the overall credit.
    expect(find(lists, 'speedDemon:overall').rows[0]).toMatchObject({ driverId: 'a1', value: 3 });
    expect(find(lists, 'speedDemon:gamma').rows.map((r) => [r.driverId, r.value])).toEqual(
      [
        ['g1', 1],
        ['g2', 2],
      ].sort((a, b) => (b[1] as number) - (a[1] as number)),
    );
    expect(JSON.stringify(lists)).not.toContain('"ai"');
  });

  it('works Naked Aggression out from class start and class finish', () => {
    // g1 race 1: started 6th overall, 3rd of the Gamma field (g2 3rd, ai 2nd ahead), finished 1st: +2.
    // Race 2: 2nd of Gamma on the grid, 2nd in class: 0. Race 3: 1st, 1st: 0.
    const g1 = find(lists, 'nakedAggression:gamma').rows.find((r) => r.driverId === 'g1');
    expect(g1?.value).toBe(2);
    expect(g1?.valueText).toBe('+2 net positions');
  });

  it('averages the class position for Consistency and gates on attendance', () => {
    const gamma = find(lists, 'consistency:gamma').rows;
    expect(gamma[0]).toMatchObject({ driverId: 'g1', value: 4 / 3, valueText: '1.33 avg finish' });
    // gh raced one of three rounds, under half: left out.
    expect(gamma.map((r) => r.driverId)).not.toContain('gh');
  });

  it('measures Ironman’s possible distance over the class’s own field', () => {
    // Delta's longest runs: 19 + 20 + 20 laps of 5 km.
    expect(find(lists, 'ironman:delta').rows[0].valueText).toBe('280/295km');
    expect(find(lists, 'ironman:overall').rows[0].valueText).toBe('300/300km');
  });

  it('leaves Rookie to drivers with no earlier veteran season', () => {
    const rookies = smallSeason(['a1', 'g1']);
    expect(find(rookies, 'rookie:overall').rows.map((r) => r.driverId)).toEqual([
      'a2',
      'd1',
      'g2',
      'gh',
      'd2',
    ]);
    expect(find(rookies, 'rookie:gamma').rows.map((r) => r.driverId)).toEqual(['g2', 'gh']);
  });

  it('pools every class’s margins on Overall, with class tags and repeat drivers', () => {
    const dom = find(lists, 'dominator:overall').rows;
    // A class with a single finisher in a race (round 3, and Delta in round 2) has no margin to record.
    expect(dom.map((r) => [r.driverId, r.className, r.roundLabel, r.valueText])).toEqual([
      ['g1', 'Gamma', 'R1 Race 1', '5.000s margin'],
      ['a1', 'Alpha', 'R2 Race 1', '3.000s margin'],
      ['a1', 'Alpha', 'R1 Race 1', '2.000s margin'],
      ['g2', 'Gamma', 'R2 Race 1', '1.000s margin'],
      ['d1', 'Delta', 'R1 Race 1', '0.500s margin'],
    ]);
    expect(
      find(lists, 'defender:gamma').rows.map((r) => [r.driverId, r.roundLabel, r.className, r.value]),
    ).toEqual([
      ['g2', 'R2 Race 1', null, 10000],
      ['g1', 'R1 Race 1', null, 50000],
    ]);
  });

  it('has no Leader list for Gamma or Delta, and drops drivers with no laps led', () => {
    expect(lists.find((l) => l.category === 'leader' && l.leaderClass !== 'overall')).toBeUndefined();
    expect(ids('leader:overall')).toEqual(['a1']);
  });

  it('gives an empty list when no driver qualifies', () => {
    expect(find(lists, 'bonusFeature:delta').rows).toEqual([]);
  });
});

describe('rankTopFive', () => {
  const c = (driverId: string, value: number) => ({
    driverId,
    value,
    className: null,
    roundLabel: null,
    tieKey: '',
  });

  it('shares positions on ties and keeps everyone tied at fifth, ordered by name', () => {
    const rows = rankTopFive(
      [c('f', 50), c('a', 90), c('b', 80), c('c', 80), c('e', 60), c('d', 60), c('g', 60), c('h', 10)],
      false,
      (id) => id,
    );
    expect(rows.map((r) => [r.driverId, r.position])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 2],
      ['d', 4],
      ['e', 4],
      ['g', 4],
    ]);
    const atFifth = rankTopFive(
      [c('a', 5), c('b', 4), c('c', 3), c('d', 2), c('e', 1), c('f', 1)],
      false,
      (id) => id,
    );
    expect(atFifth.map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 5]);
  });

  it('sorts ascending for lower-is-better lists', () => {
    expect(rankTopFive([c('a', 3), c('b', 1)], true, (id) => id).map((r) => r.driverId)).toEqual(['b', 'a']);
  });
});

describe('payload', () => {
  it('carries a hidden driver masked, with no link, and only display fields', () => {
    const lists = smallSeason();
    const payload = buildSeasonLeadersPayload(lists, DRIVERS, new Map(), ['Alpha', 'Gamma', 'Delta']);
    expect(payload.drivers.gh).toMatchObject({ name: 'Hidden Driver', href: null });
    expect(payload.drivers.a1).toMatchObject({ name: 'A. Alpha', href: '/drivers/a1', flags: ['gb'] });
    expect(Object.keys(payload.drivers.a1).sort()).toEqual([
      'car',
      'flagTitle',
      'flags',
      'href',
      'name',
      'number',
      'team',
    ]);
    expect(Object.keys(payload.lists)).toHaveLength(34);
  });
});
