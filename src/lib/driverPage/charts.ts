/** The driver profile's charts as plain numbers (docs/driver-profile.md); the components only draw them. */
import type { IncidentRow } from '../incidents';
import type { DriverCareerSeasonRow } from '../results/careerStats';
import type { DriverRaceHistoryRow } from '../results/raceHistory';
import { classPos, overallPos } from './helpers';
import type { ProfileCount } from './views';

/** Fills that stay the same in both themes. A chart mark carries the class; its text never does. */
const CLASS_FILL: Record<string, string> = {
  Alpha: 'bg-brand-fixed-blue',
  Gamma: 'bg-brand-fixed-pink',
  Delta: 'bg-brand-fixed-gold',
};
export const classFill = (className: string) => CLASS_FILL[className] ?? 'bg-white/40';

const round = (n: number) => Math.round(n * 100) / 100;
const seasonShort = (name: string) => name.replace(/^ATC\s*/i, '');

export interface PositionBar {
  label: string;
  className: string;
  position: number;
  /** Percent of the plot's height: P1 is full, the worst position drawn is the shortest. */
  height: number;
  title: string;
}

/** Final position in each season, oldest first. A season with no overall position is left out. */
export function positionBars(rows: readonly DriverCareerSeasonRow[], count: ProfileCount): PositionBar[] {
  const placed = [...rows]
    .sort((a, b) => a.season.number - b.season.number)
    .flatMap((row) => {
      const position = count === 'class' ? row.classPosition : row.overallPosition;
      return position === null ? [] : [{ row, position }];
    });
  // At least ten places tall, so P3 of a small field still reads as a good season.
  const worst = Math.max(10, ...placed.map((p) => p.position));
  return placed.map(({ row, position }) => ({
    label: seasonShort(row.season.name),
    className: row.className,
    position,
    height: round(100 - ((position - 1) / (worst - 1)) * 88),
    title: `${row.season.name}: P${position} ${count === 'class' ? `in ${row.className}` : 'overall'}`,
  }));
}

export interface FinishPoint {
  /** Percent across and down the plot; P1 is at the top. */
  x: number;
  y: number;
  className: string;
  win: boolean;
  title: string;
}
export interface FinishChart {
  points: FinishPoint[];
  /** The horizontal guides. */
  ticks: { label: string; y: number }[];
  /** The labels under the plot: each season's first race, or the first and last round of one season. */
  marks: { label: string; x: number }[];
  /** Every season's first race, with no thought for room; the browser shows those that fit once zoomed. */
  starts: { label: string; x: number }[];
  /** The lowest position the plot has room for. */
  worst: number;
  classNames: string[];
  dsqs: number;
}

/** How far down the plot a position sits, in percent, when `worst` is the lowest drawn. */
export const finishY = (position: number, worst: number) => round(4 + ((position - 1) / (worst - 1)) * 92);

/** Finish in every race, oldest first. Disqualifications have no position, so they are counted, not drawn. */
export function finishChart(history: readonly DriverRaceHistoryRow[], count: ProfileCount): FinishChart {
  const position = count === 'class' ? classPos : overallPos;
  const races = history
    .filter((r) => !r.dsq)
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.raceNumber - b.raceNumber);
  const worst = Math.max(10, ...races.map(position));
  const y = (p: number) => finishY(p, worst);
  const x = (i: number) => round(((i + 0.5) / races.length) * 100);
  const seasonStarts = races.flatMap((r, i) =>
    r.season && races[i - 1]?.season?.number !== r.season.number
      ? [{ label: seasonShort(r.season.name), x: round((i / races.length) * 100) }]
      : [],
  );
  // A season of a race or two leaves no room for its label beside the next one's.
  const spacedStarts = seasonStarts.reduce<typeof seasonStarts>(
    (kept, mark) => (kept.length > 0 && mark.x - kept[kept.length - 1].x < 3 ? kept : [...kept, mark]),
    [],
  );
  const roundName = (r: DriverRaceHistoryRow) =>
    r.displayRoundNumber !== null ? `Round ${r.displayRoundNumber}` : r.trackName;
  const marks =
    seasonStarts.length > 1 || races.length === 0 ? spacedStarts : [{ label: roundName(races[0]), x: 0 }];
  if (seasonStarts.length <= 1 && races.length > 1) {
    marks.push({ label: roundName(races[races.length - 1]), x: 100 });
  }
  return {
    points: races.map((r, i) => {
      const finish = position(r);
      const start = count === 'class' ? r.classStartingPosition : r.startingPosition;
      const where = [r.season?.name, roundName(r)].filter(Boolean).join(', ');
      return {
        x: x(i),
        y: y(finish),
        className: r.className,
        win: finish === 1,
        title: `${where} (${r.trackName}): P${finish}${start === null ? '' : ` from P${start}`}`,
      };
    }),
    ticks: [1, 5, 10, 20, 30, 40].filter((p) => p <= worst).map((p) => ({ label: `P${p}`, y: y(p) })),
    marks,
    starts: seasonStarts.length > 1 ? seasonStarts : marks,
    worst,
    classNames: [...new Set(races.map((r) => r.className))],
    dsqs: history.filter((r) => r.dsq).length,
  };
}

export interface PointsBar {
  label: string;
  points: number;
  /** Percent of the plot's height. */
  height: number;
  title: string;
}

/** Penalty points this driver was given in each season they raced, oldest first; zeroes are drawn as zero. */
export function penaltyPointBars(
  incidents: readonly IncidentRow[],
  driverId: string,
  seasons: readonly { number: number; name: string }[],
): PointsBar[] {
  const totals = [...seasons]
    .sort((a, b) => a.number - b.number)
    .map((season) => ({
      season,
      points: incidents
        .filter((i) => i.driver?.id === driverId && i.seasonNumber === season.number)
        .reduce((n, i) => n + i.penaltyPoints, 0),
    }));
  const most = Math.max(1, ...totals.map((t) => t.points));
  return totals.map(({ season, points }) => ({
    label: seasonShort(season.name),
    points,
    height: round((points / most) * 100),
    title: `${season.name}: ${points} penalty point${points === 1 ? '' : 's'}`,
  }));
}
