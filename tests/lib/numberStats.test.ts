/**
 * Stats > Numbers (pace-numbers-awards FR4, BR4.1-BR4.4): driver seasons filed under the number used that
 * season and totalled with the Driver Stats rules.
 */
import { describe, expect, it } from 'vitest';
import { buildNumberCareerStats } from '../../src/lib/results/numberStats';
import { aggregateCareer, type DriverCareerSeasonRow } from '../../src/lib/results/careerStats';
import {
  COMBINED_FILTER,
  OVERALL_FILTER,
  type ClassFilter,
  type StatCounts,
} from '../../src/lib/results/classFilter';
import type { DriverBasic } from '../../src/lib/results/rows';
import type { Season } from '../../src/lib/db/seasons';
import { participationKey } from '../../src/lib/admin/driverSeasonEdit';
import { numberRowMatches } from '../../src/scripts/numberStatsSearch';

const ALPHA = 1;
const GAMMA = 2;
const GAMMA_FILTER: ClassFilter = { kind: 'class', label: 'Gamma', addressValue: 'Gamma', classId: GAMMA };

const season = (n: number, is_current = false): Season => ({
  id: `s${n}`,
  number: n,
  name: `ATC${n}`,
  logo_url: null,
  logo_url_light: null,
  start_date: null,
  end_date: null,
  is_current,
  extra_drop_weeks: 0,
  scoring_ruleset_id: null,
  gamma_enabled: true,
  delta_enabled: true,
  delta_team_enabled: true,
});
const S8 = season(8);
const S9 = season(9);
const S10 = season(10, true);

const driver = (id: string, name: string, car_number: number | null): DriverBasic => ({
  id,
  name,
  car_number,
  photo_url: null,
  iracing_cust_id: null,
  is_rookie: false,
  nationality_1: null,
  nationality_2: null,
  is_ai: false,
});

const counts = (wins: number, podiums: number): StatCounts => ({
  wins,
  podiums,
  top5s: podiums + 1,
  top10s: podiums + 2,
  poles: wins,
});

function row(s: Season, classId: number, over: Partial<DriverCareerSeasonRow> = {}): DriverCareerSeasonRow {
  return {
    season: s,
    classId,
    className: classId === ALPHA ? 'Alpha' : 'Gamma',
    wins: 2,
    podiums: 4,
    top5s: 5,
    top10s: 6,
    poles: 2,
    starts: 10,
    appearances: 5,
    laps: 300,
    lapsLed: 40,
    incidents: 10,
    totalCorners: 1000,
    classPosition: 3,
    overallPosition: 5,
    teamPosition: null,
    deltaTeamPosition: null,
    cars: [],
    teams: [],
    classCounts: counts(2, 4),
    overallCounts: counts(1, 2),
    rounds: [],
    ...over,
  };
}

// Smith runs #7 today, ran #14 in ATC8; Jones runs #21 today but shared #7 with Smith in ATC9 (two drivers
// on one number in one season); Brown has no number at all.
const smith = driver('smith', 'John Smith', 7);
const jones = driver('jones', 'Amy Jones', 21);
const brown = driver('brown', 'Ann Brown', null);
const book = new Map([
  [participationKey('smith', 's8'), { car_number: 14 }],
  [participationKey('jones', 's9'), { car_number: 7 }],
]);
const careers = [
  {
    driver: smith,
    seasons: [
      row(S10, ALPHA),
      row(S9, ALPHA, { classPosition: 1, overallPosition: 1 }),
      row(S8, GAMMA, { classPosition: 1, overallPosition: 2 }),
    ],
  },
  { driver: jones, seasons: [row(S9, GAMMA, { wins: 1, classCounts: counts(1, 1), overallCounts: counts(0, 1) })] },
  { driver: brown, seasons: [row(S9, ALPHA)] },
];

describe('buildNumberCareerStats', () => {
  it("gives a one-driver number exactly that driver's Driver Stats line for those seasons (BR4.2)", () => {
    const solo = [{ driver: smith, seasons: [row(S9, ALPHA, { classPosition: 1, overallPosition: 1 }), row(S10, ALPHA)] }];
    for (const filter of [OVERALL_FILTER, COMBINED_FILTER]) {
      const [n7] = buildNumberCareerStats(solo, new Map(), filter);
      const expected = aggregateCareer(smith, solo[0].seasons, filter);
      expect(n7.carNumber).toBe(7);
      for (const key of [
        'championships',
        'wins',
        'podiums',
        'top5s',
        'top10s',
        'poles',
        'laps',
        'lapsLed',
        'starts',
        'appearances',
        'cornersPerIncident',
      ] as const) {
        expect(n7[key], `${filter.label} ${key}`).toBe(expected[key]);
      }
    }
  });

  it('gives two drivers on one number in one season a line each, newest season first then A-Z (BR4.4)', () => {
    const n7 = buildNumberCareerStats(careers, book, COMBINED_FILTER).find((n) => n.carNumber === 7)!;
    expect(n7.lines.map((l) => `${l.seasonRow.season.name} ${l.driver.id}`)).toEqual([
      'ATC10 smith',
      'ATC9 jones',
      'ATC9 smith',
    ]);
    expect(n7.wins).toBe(2 + 1 + 2);
    expect(n7.searchText).toBe('#7 7 john smith amy jones');
  });

  it('splits a driver who changed number across both numbers (BR4.1)', () => {
    const numbers = buildNumberCareerStats(careers, book, COMBINED_FILTER);
    expect(numbers.map((n) => n.carNumber)).toEqual([7, 14]);
    const n14 = numbers.find((n) => n.carNumber === 14)!;
    expect(n14.lines.map((l) => `${l.seasonRow.season.name} ${l.driver.id}`)).toEqual(['ATC8 smith']);
  });

  it('keeps only the chosen class and drops numbers left empty (BR4.3)', () => {
    const numbers = buildNumberCareerStats(careers, book, GAMMA_FILTER);
    expect(numbers.map((n) => n.carNumber)).toEqual([7, 14]);
    const n7 = numbers.find((n) => n.carNumber === 7)!;
    expect(n7.lines.map((l) => l.driver.id)).toEqual(['jones']);
    expect(n7.wins).toBe(1);

    const alphaOnly = buildNumberCareerStats(
      [{ driver: smith, seasons: [row(S8, GAMMA)] }],
      book,
      { kind: 'class', label: 'Alpha', addressValue: 'Alpha', classId: ALPHA },
    );
    expect(alphaOnly).toEqual([]);
  });

  it('counts a title once per driver and season, even with two class rows (BR4.2)', () => {
    const twoRows = [
      {
        driver: smith,
        seasons: [
          row(S9, ALPHA, { classPosition: 1, overallPosition: 1 }),
          row(S9, GAMMA, { classPosition: 1, overallPosition: 1 }),
        ],
      },
    ];
    expect(buildNumberCareerStats(twoRows, new Map(), OVERALL_FILTER)[0].championships).toBe(1);
    expect(buildNumberCareerStats(twoRows, new Map(), COMBINED_FILTER)[0].championships).toBe(1);
  });

  it('never counts the current season as a championship', () => {
    const current = [{ driver: smith, seasons: [row(S10, ALPHA, { classPosition: 1, overallPosition: 1 })] }];
    expect(buildNumberCareerStats(current, new Map(), OVERALL_FILTER)[0].championships).toBe(0);
  });

  it('uses the classless counts under Overall and class counts otherwise', () => {
    const overall = buildNumberCareerStats(careers, book, OVERALL_FILTER).find((n) => n.carNumber === 7)!;
    expect(overall.wins).toBe(1 + 0 + 1);
    expect(overall.championships).toBe(1);
  });

  it('shows the form every season shares, or the plain number when they differ (driver-profile-redesign BR3.1)', () => {
    const lee = { ...driver('lee', 'Lee Park', 4), car_number_text: '04' };
    const kim = { ...driver('kim', 'Kim Cole', 30), car_number_text: '30' };
    const shared = [{ driver: lee, seasons: [row(S9, ALPHA), row(S10, ALPHA)] }];
    const [only] = buildNumberCareerStats(shared, new Map(), COMBINED_FILTER);
    expect([only.carNumber, only.carNumberText]).toEqual([4, '04']);

    const mixedBook = new Map([[participationKey('kim', 's9'), { car_number: 4, car_number_text: '4' }]]);
    const mixed = buildNumberCareerStats(
      [...shared, { driver: kim, seasons: [row(S9, GAMMA)] }],
      mixedBook,
      COMBINED_FILTER,
    );
    // One row for 4 and 04, not two.
    expect(mixed.map((n) => [n.carNumber, n.carNumberText, n.lines.length])).toEqual([[4, '4', 3]]);
    for (const typed of ['4', '04', '#004']) {
      expect(numberRowMatches(only.searchText, typed), typed).toBe(true);
      expect(numberRowMatches(mixed[0].searchText, typed), typed).toBe(true);
    }
  });

  it('leaves off a driver season with no number at all (BR4.1)', () => {
    const numbers = buildNumberCareerStats(careers, book, COMBINED_FILTER);
    const everyLine = numbers.flatMap((n) => n.lines.map((l) => l.driver.id));
    expect(everyLine).not.toContain('brown');
  });
});
