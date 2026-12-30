/**
 * The driver profile's Season and Count filters and its charts (docs/driver-profile.md): one season keeps only
 * its own rows, the totals follow the count, and the charts' numbers follow both.
 */
import { describe, expect, it } from 'vitest';
import type { NewsPost } from '../../src/lib/db/client';
import type { Season } from '../../src/lib/db/seasons';
import { finishChart, penaltyPointBars, positionBars } from '../../src/lib/driverPage/charts';
import type { CareerMove, ClassMove } from '../../src/lib/driverPage/helpers';
import { forSeason, profileTotals, racedSeasons, type ProfileData } from '../../src/lib/driverPage/season';
import {
  PROFILE_VIEWS,
  profileViewsFor,
  resolveProfileCount,
  resolveProfileView,
} from '../../src/lib/driverPage/views';
import type { IncidentRow } from '../../src/lib/incidents';
import type { DriverCareerSeasonRow } from '../../src/lib/results/careerStats';
import type { DriverRaceHistoryRow } from '../../src/lib/results/raceHistory';

const season = (number: number, is_current = false) =>
  ({ id: `s${number}`, name: `ATC${number}`, number, is_current }) as Season;
const counts = (wins: number) => ({
  wins,
  podiums: wins + 1,
  top5s: wins + 2,
  top10s: wins + 3,
  poles: wins,
});

const row = (number: number, over: Partial<DriverCareerSeasonRow> = {}) =>
  ({
    season: season(number),
    className: 'Gamma',
    starts: 10,
    lapsLed: 5,
    incidents: 10,
    totalCorners: 200,
    classPosition: 1,
    overallPosition: 12,
    classCounts: counts(4),
    overallCounts: counts(1),
    ...over,
  }) as DriverCareerSeasonRow;

let nextRound = 100;
const race = (number: number, over: Partial<DriverRaceHistoryRow> = {}) =>
  ({
    subsessionId: nextRound++,
    raceNumber: 1,
    season: season(number),
    trackName: 'Spa',
    startTime: `20${String(number).padStart(2, '0')}-01-01T00:00:00Z`,
    displayRoundNumber: 1,
    className: 'Gamma',
    startingPosition: 9,
    finishPosition: 8,
    classStartingPosition: 3,
    classPosition: 2,
    totalPoints: 40,
    dsq: false,
    ...over,
  }) as DriverRaceHistoryRow;

const incident = (number: number, driverId: string, penaltyPoints: number) =>
  ({ seasonNumber: number, driver: { id: driverId }, penaltyPoints }) as IncidentRow;

const data: ProfileData = {
  seasonRows: [row(17), row(18, { season: season(18, true) })],
  races: [race(17, { subsessionId: 1 }), race(18, { subsessionId: 2 }), race(9, { subsessionId: 3 })],
  incidents: [incident(17, 'me', 2), incident(18, 'me', 3)],
  careerMoves: [{ seasonNumber: 17 }, { seasonNumber: 18 }] as CareerMove[],
  classMoves: [{ seasonNumber: 18 }] as ClassMove[],
  posts: [
    { id: 'round', round_subsession_id: 1, season_label: null },
    { id: 'label', round_subsession_id: null, season_label: 'ATC17' },
    { id: 'other', round_subsession_id: 2, season_label: 'ATC18' },
  ] as unknown as NewsPost[],
};
const value = (totals: ReturnType<typeof profileTotals>, label: string) =>
  totals.find((t) => t.label === label)?.value;

describe('the Season filter', () => {
  it('lists every raced season once, newest first, including one with races but no standings', () => {
    expect(racedSeasons(data).map((s) => s.number)).toEqual([18, 17, 9]);
    expect(racedSeasons({ seasonRows: [], races: [race(5, { season: null })] })).toEqual([]);
  });

  it('keeps only the picked season in every list, and everything when none is picked', () => {
    expect(forSeason(data, null)).toBe(data);
    const one = forSeason(data, { number: 17, name: 'ATC17' });
    expect(one.seasonRows.map((r) => r.season.number)).toEqual([17]);
    expect(one.races.map((r) => r.subsessionId)).toEqual([1]);
    expect(one.incidents).toHaveLength(1);
    expect(one.careerMoves).toHaveLength(1);
    expect(one.classMoves).toHaveLength(0);
    // By the round it is about, or by its season label.
    expect(one.posts.map((p) => p.id)).toEqual(['round', 'label']);
  });
});

describe('the totals', () => {
  it('follow the count', () => {
    expect(value(profileTotals(data, 'overall', false), 'Wins')).toBe('2');
    expect(value(profileTotals(data, 'class', false), 'Wins')).toBe('8');
    expect(value(profileTotals(data, 'overall', false), 'Avg Fin')).toBe('8.0');
    expect(value(profileTotals(data, 'class', false), 'Avg Fin')).toBe('2.0');
    expect(value(profileTotals(data, 'class', false), 'Starts')).toBe('20');
  });

  it('count titles from finished seasons only, and show the position for one season', () => {
    expect(value(profileTotals(data, 'overall', false), 'Titles')).toBe('1');
    const one = forSeason(data, { number: 17, name: 'ATC17' });
    expect(profileTotals(one, 'overall', true)[0]).toMatchObject({ label: 'Overall Pos', value: 'P12' });
    expect(profileTotals(one, 'class', true)[0]).toMatchObject({ label: 'Class Pos', value: 'P1' });
  });

  it('leave disqualifications out of the average and show dashes with nothing to divide', () => {
    const dsq = [race(17), race(17, { finishPosition: 40, dsq: true })];
    expect(value(profileTotals({ seasonRows: [], races: dsq }, 'overall', false), 'Avg Fin')).toBe('8.0');
    const none = profileTotals({ seasonRows: [], races: [] }, 'overall', true);
    for (const label of ['Overall Pos', 'Avg Fin', 'CPI']) expect(value(none, label), label).toBe('—');
  });
});

describe('the charts', () => {
  it('draw the season positions oldest first for the chosen count', () => {
    const overall = positionBars(data.seasonRows, 'overall');
    expect(overall.map((b) => [b.label, b.position])).toEqual([
      ['17', 12],
      ['18', 12],
    ]);
    expect(positionBars(data.seasonRows, 'class').map((b) => [b.position, b.height])).toEqual([
      [1, 100],
      [1, 100],
    ]);
    expect(positionBars([row(17, { overallPosition: null })], 'overall')).toEqual([]);
  });

  it('draw every finish for the chosen count, counting disqualifications apart', () => {
    const races = [race(18), race(17, { classPosition: 1 }), race(18, { dsq: true })];
    const inClass = finishChart(races, 'class');
    expect(inClass.points.map((p) => p.win)).toEqual([true, false]);
    expect(inClass.points[0].title).toBe('ATC17, Round 1 (Spa): P1 from P3');
    expect(inClass.dsqs).toBe(1);
    expect(inClass.marks.map((m) => m.label)).toEqual(['17', '18']);
    expect(finishChart(races, 'overall').points.some((p) => p.win)).toBe(false);
  });

  it('label one season by its first and last round, and drop season labels that would overlap', () => {
    const one = finishChart(
      [race(18), race(18, { displayRoundNumber: 9, startTime: '2018-06-01' })],
      'overall',
    );
    expect(one.marks).toEqual([
      { label: 'Round 1', x: 0 },
      { label: 'Round 9', x: 100 },
    ]);
    const long = [...Array.from({ length: 98 }, () => race(4)), race(5), race(6)];
    expect(finishChart(long, 'overall').marks.map((m) => m.label)).toEqual(['4', '5']);
    // Zooming in brings back the season left out for want of room.
    expect(finishChart(long, 'overall').starts.length).toBeGreaterThan(2);
    expect(finishChart([], 'overall')).toMatchObject({ points: [], marks: [] });
  });

  it('count only this driver’s own penalty points, with a zero for a clean season', () => {
    const bars = penaltyPointBars([...data.incidents, incident(17, 'rival', 9)], 'me', racedSeasons(data));
    expect(bars.map((b) => [b.label, b.points, b.height])).toEqual([
      ['9', 0, 0],
      ['17', 2, 66.67],
      ['18', 3, 100],
    ]);
    expect(penaltyPointBars([], 'me', [{ number: 1, name: 'ATC1' }])[0].height).toBe(0);
  });
});

describe('the view list', () => {
  it('gives Awards and Career Moves their own views, and the private ones to the owner only', () => {
    expect(profileViewsFor(false).map((v) => v.label)).toEqual([
      'Seasons',
      'Races',
      'Splits',
      'Best Laps',
      'Incidents',
      'Awards',
      'Career Moves',
      'News',
    ]);
    expect(
      profileViewsFor(true)
        .slice(8)
        .map((v) => v.label),
    ).toEqual([
      'Liveries',
      'Account & Privacy',
      'Email Notifications',
      'Incident Management',
      'Interview Management',
    ]);
    expect(new Set(PROFILE_VIEWS.map((v) => v.key)).size).toBe(PROFILE_VIEWS.length);
  });

  it('falls back to Races for an unknown view, a view one season hides, and an owner’s view asked for by a visitor', () => {
    const visitor = { season: null, isOwner: false };
    expect(resolveProfileView('splits', visitor)).toBe('splits');
    expect(resolveProfileView('nope', visitor)).toBe('races');
    expect(resolveProfileView(null, visitor)).toBe('races');
    expect(resolveProfileView('seasons', { ...visitor, season: 18 })).toBe('races');
    expect(resolveProfileView('account', visitor)).toBe('races');
    expect(resolveProfileView('account', { ...visitor, isOwner: true })).toBe('account');
    expect(resolveProfileCount('class')).toBe('class');
    expect(resolveProfileCount('anything')).toBe('overall');
  });
});
