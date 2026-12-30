/**
 * Show Percentages on the driver profile: what each figure is divided by, poles over rounds entered and never
 * over starts, and a dash that sorts last when there is nothing to divide by.
 */
import { describe, expect, it } from 'vitest';
import type { Season } from '../../src/lib/db/seasons';
import { buildSplitRows, overallPos, overallQualPos } from '../../src/lib/driverPage/helpers';
import {
  profilePercent,
  racePercents,
  resultPercents,
  seasonLapPercents,
  splitPercents,
} from '../../src/lib/driverPage/percent';
import { profileTotals, type ProfileData } from '../../src/lib/driverPage/season';
import type { DriverCareerSeasonRow } from '../../src/lib/results/careerStats';
import { emptyCounts, type StatCounts } from '../../src/lib/results/classFilter';
import type { DriverRaceHistoryRow } from '../../src/lib/results/raceHistory';

const ATC17 = { id: 's17', name: 'ATC17', number: 17, is_current: false } as Season;
const ATC18 = { id: 's18', name: 'ATC18', number: 18, is_current: true } as Season;
const counts = (over: Partial<StatCounts>): StatCounts => ({ ...emptyCounts(), ...over });

// Ten two-race rounds: 20 starts, 10 rounds entered.
const row = (over: Partial<DriverCareerSeasonRow> = {}) =>
  ({
    season: ATC17,
    classId: 2,
    className: 'Gamma',
    starts: 20,
    appearances: 10,
    laps: 200,
    lapsLed: 50,
    incidents: 10,
    totalCorners: 200,
    classPosition: 1,
    overallPosition: 12,
    classCounts: counts({ wins: 5, podiums: 10, top5s: 15, poles: 10 }),
    overallCounts: counts({ wins: 1, podiums: 2, top5s: 4, poles: 0 }),
    ...over,
  }) as DriverCareerSeasonRow;

const race = (over: Partial<DriverRaceHistoryRow> = {}) =>
  ({
    subsessionId: 1,
    raceNumber: 1,
    season: ATC17,
    classId: 2,
    finishPosition: 2,
    classPosition: 1,
    qualPosition: null,
    classQualPosition: null,
    laps: 18,
    lapsLed: 9,
    raceLaps: 20,
    incidents: 1,
    totalCorners: null,
    totalPoints: 10,
    dsq: false,
    ...over,
  }) as DriverRaceHistoryRow;

describe('one percentage', () => {
  it('shows one decimal place and sorts by the unrounded value', () => {
    const third = profilePercent(1, 3);
    expect(third.text).toBe('33.3%');
    expect(third.sort).toBeCloseTo(100 / 3, 8);
    expect(profilePercent(0, 3)).toEqual({ text: '0.0%', sort: 0 });
  });

  it('is a dash that sorts last with nothing to divide by, or nothing to divide', () => {
    const dash = { text: '—', sort: null };
    expect(profilePercent(0, 0)).toEqual(dash);
    expect(profilePercent(3, null)).toEqual(dash);
    expect(profilePercent(null, 20)).toEqual(dash);
  });
});

describe('results', () => {
  it('give 100% for a pole at every two-race round, while wins, podiums and top 5s are over starts', () => {
    const p = resultPercents(row().classCounts, { starts: 20, roundsEntered: 10 });
    expect(p.poles.text).toBe('100.0%');
    expect([p.wins.text, p.podiums.text, p.top5s.text]).toEqual(['25.0%', '50.0%', '75.0%']);
  });
});

describe('the header totals', () => {
  const data: Pick<ProfileData, 'seasonRows' | 'races'> = { seasonRows: [row()], races: [race()] };
  const percents = (count: 'overall' | 'class', from = data) =>
    Object.fromEntries(profileTotals(from, count, false).map((t) => [t.label, t.percent?.text]));

  it('convert the results and Laps Led under the chosen class setting, and nothing else', () => {
    expect(percents('class')).toEqual({
      Titles: undefined,
      Starts: undefined,
      Wins: '25.0%',
      Podiums: '50.0%',
      Poles: '100.0%',
      'Top 5s': '75.0%',
      'Avg Fin': undefined,
      'Laps Led': '25.0%',
      CPI: undefined,
      Points: undefined,
    });
    expect(percents('overall')).toMatchObject({ Wins: '5.0%', Poles: '0.0%', 'Laps Led': '25.0%' });
  });

  it('add the seasons up before dividing, and show dashes for a driver with no starts', () => {
    const second = row({ season: ATC18, starts: 5, appearances: 5, classCounts: counts({ poles: 2 }) });
    // 5 wins in 25 starts; 12 poles in 15 rounds.
    expect(percents('class', { ...data, seasonRows: [row(), second] })).toMatchObject({
      Wins: '20.0%',
      Poles: '80.0%',
    });
    expect(percents('class', { seasonRows: [], races: [] })).toMatchObject({ Wins: '—', Poles: '—' });
  });
});

describe('laps', () => {
  it('in one race are over the race’s length, and laps led over the laps completed', () => {
    const p = racePercents(race());
    expect([p.laps.text, p.lapsLed.text]).toEqual(['90.0%', '50.0%']);
    const unknown = racePercents(race({ raceLaps: null, laps: 0, lapsLed: 0 }));
    expect([unknown.laps.text, unknown.lapsLed.text]).toEqual(['—', '—']);
  });

  it('in one season are over the lengths of the races started in that season and class', () => {
    const races = [
      race(),
      race({ raceNumber: 2, laps: 10, raceLaps: 20 }),
      race({ season: ATC18, laps: 1 }),
      race({ classId: 1, laps: 1 }),
    ];
    const p = seasonLapPercents(row(), races);
    expect([p.laps.text, p.lapsLed.text]).toEqual(['70.0%', '25.0%']); // 28 of 40; 50 of 200
  });

  it('leave a race of unknown length out of both sides, and are a dash with no race on file', () => {
    const races = [race(), race({ raceNumber: 2, laps: 30, raceLaps: null })];
    expect(seasonLapPercents(row(), races).laps.text).toBe('90.0%');
    expect(seasonLapPercents(row(), []).laps).toEqual({ text: '—', sort: null });
  });
});

describe('Splits', () => {
  it('show a row’s share of all starts, its results over its own starts and Led over its own laps', () => {
    const groups = new Map([
      ['Spa', [race({ finishPosition: 1 }), race({ finishPosition: 4, laps: 12, lapsLed: 0 })]],
      ['Monza', [race({ laps: 0, lapsLed: 0, finishPosition: 9 })]],
    ]);
    const [spa, monza] = buildSplitRows(groups, overallPos, overallQualPos).map((r) => splitPercents(r, 8));
    expect(Object.values(spa).map((p) => p.text)).toEqual(['25.0%', '50.0%', '50.0%', '100.0%', '30.0%']);
    expect(monza.starts.text).toBe('12.5%');
    expect(monza.lapsLed).toEqual({ text: '—', sort: null });
  });
});
