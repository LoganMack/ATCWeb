/**
 * The driver profile's Season and Class filters (docs/driver-profile.md): the loaded page narrowed to one
 * season, and the totals card's figures under each count. Pure, so nothing is read again.
 */
import type { NewsPost } from '../db/client';
import type { IncidentRow } from '../incidents';
import type { DriverCareerSeasonRow } from '../results/careerStats';
import type { DriverRaceHistoryRow } from '../results/raceHistory';
import { classPos, overallPos, type CareerMove, type ClassMove } from './helpers';
import { profilePercent, resultPercents } from './percent';
import type { ProfileCount } from './views';

export interface SeasonChoice {
  number: number;
  name: string;
}

export interface ProfileData {
  seasonRows: DriverCareerSeasonRow[];
  races: DriverRaceHistoryRow[];
  incidents: IncidentRow[];
  careerMoves: CareerMove[];
  classMoves: ClassMove[];
  posts: NewsPost[];
}

/** The seasons this driver raced, newest first, from the standings and the race history. */
export function racedSeasons(data: Pick<ProfileData, 'seasonRows' | 'races'>): SeasonChoice[] {
  const byNumber = new Map<number, SeasonChoice>();
  for (const { season } of [...data.seasonRows, ...data.races]) {
    if (season) byNumber.set(season.number, { number: season.number, name: season.name });
  }
  return [...byNumber.values()].sort((a, b) => b.number - a.number);
}

/** Everything on the page that belongs to one season; all of it when `season` is null. */
export function forSeason(data: ProfileData, season: SeasonChoice | null): ProfileData {
  if (!season) return data;
  const races = data.races.filter((r) => r.season?.number === season.number);
  const rounds = new Set(races.map((r) => r.subsessionId));
  return {
    seasonRows: data.seasonRows.filter((r) => r.season.number === season.number),
    races,
    incidents: data.incidents.filter((i) => i.seasonNumber === season.number),
    careerMoves: data.careerMoves.filter((m) => m.seasonNumber === season.number),
    classMoves: data.classMoves.filter((m) => m.seasonNumber === season.number),
    // A post's season is free text that matches the season's name; its round, when set, is the surer link.
    posts: data.posts.filter((p) =>
      p.round_subsession_id !== null && rounds.has(p.round_subsession_id)
        ? true
        : p.season_label === season.name,
    ),
  };
}

export interface ProfileTotal {
  label: string;
  value: string;
  title?: string;
  /** What Show Percentages shows instead of `value`; absent for a figure that never converts. */
  percent?: { text: string; title: string };
}

const sum = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((n, row) => n + value(row), 0);

/** The totals card under one count. One season swaps Titles for the driver's position in that season. */
export function profileTotals(
  { seasonRows, races }: Pick<ProfileData, 'seasonRows' | 'races'>,
  count: ProfileCount,
  oneSeason: boolean,
): ProfileTotal[] {
  const counts = seasonRows.map((r) => (count === 'class' ? r.classCounts : r.overallCounts));
  const position = count === 'class' ? classPos : overallPos;
  // A DSQ's position is only a display fallback, so it is left out of the average, as in Splits.
  const finishes = races.filter((r) => !r.dsq).map(position);
  const incidents = sum(seasonRows, (r) => r.incidents);
  const corners = seasonRows.some((r) => r.totalCorners !== null)
    ? sum(seasonRows, (r) => r.totalCorners ?? 0)
    : null;
  const places =
    count === 'class'
      ? seasonRows.map((r) => r.classPosition)
      : [...new Set(seasonRows.map((r) => r.overallPosition))].filter((p): p is number => p !== null);
  const first: ProfileTotal = oneSeason
    ? {
        label: count === 'class' ? 'Class Pos' : 'Overall Pos',
        value: places.length > 0 ? places.map((p) => `P${p}`).join(' / ') : '—',
      }
    : {
        label: 'Titles',
        // A season still in progress is not a title yet.
        value: String(seasonRows.filter((r) => r.classPosition === 1 && !r.season.is_current).length),
        title: 'Class championships won in finished seasons.',
      };
  const starts = sum(seasonRows, (r) => r.starts);
  const results = {
    wins: sum(counts, (c) => c.wins),
    podiums: sum(counts, (c) => c.podiums),
    poles: sum(counts, (c) => c.poles),
    top5s: sum(counts, (c) => c.top5s),
  };
  const percents = resultPercents(results, { starts, roundsEntered: sum(seasonRows, (r) => r.appearances) });
  const result = (label: string, key: keyof typeof results): ProfileTotal => ({
    label,
    value: String(results[key]),
    percent: { text: percents[key].text, title: key === 'poles' ? '% of rounds entered' : '% of starts' },
  });
  const lapsLed = sum(seasonRows, (r) => r.lapsLed);
  return [
    first,
    { label: 'Starts', value: String(starts) },
    result('Wins', 'wins'),
    result('Podiums', 'podiums'),
    result('Poles', 'poles'),
    result('Top 5s', 'top5s'),
    {
      label: 'Avg Fin',
      value: finishes.length > 0 ? (sum(finishes, (p) => p) / finishes.length).toFixed(1) : '—',
      title: 'Average finish, disqualifications left out.',
    },
    {
      label: 'Laps Led',
      value: String(lapsLed),
      percent: {
        text: profilePercent(
          lapsLed,
          sum(seasonRows, (r) => r.laps),
        ).text,
        title: '% of laps completed',
      },
    },
    {
      label: 'CPI',
      value: corners !== null && incidents > 0 ? (corners / incidents).toFixed(1) : '—',
      title: 'Corners per incident.',
    },
    {
      label: 'Points',
      value: sum(races, (r) => r.totalPoints).toLocaleString('en-US', { maximumFractionDigits: 1 }),
      title: 'Points from every race, before drop weeks.',
    },
  ];
}
