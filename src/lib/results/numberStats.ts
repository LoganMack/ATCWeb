/**
 * Stats > Numbers (pace-numbers-awards FR4, BR4.1-BR4.5): every driver season from Driver Stats, filed under
 * the car number the driver used that season and totalled per number with exactly the Driver Stats rules.
 * Pure: the fragment passes in the Driver Stats career rows and the season number book.
 */
import { displayDriverName } from '../db/circuits';
import { shownCarNumber, shownCarNumberText, type SeasonNumberBook } from '../seasonCarNumbers';
import { addCounts, countsFor, emptyCounts, filterKeepsClass, type ClassFilter } from './classFilter';
import { isFilterChampion, type DriverCareerSeasonRow } from './careerStats';
import type { DriverBasic } from './rows';

/** One driver's season stat line, filed under the number they used that season. */
export interface NumberSeasonLine {
  carNumber: number;
  /** As typed for that season. */
  carNumberText: string;
  driver: DriverBasic;
  seasonRow: DriverCareerSeasonRow;
}

/** One row of the Numbers page. */
export interface NumberCareerStats {
  carNumber: number;
  /** The form every line shares, or the plain number when they differ (BR3.1). */
  carNumberText: string;
  championships: number;
  wins: number;
  podiums: number;
  top5s: number;
  top10s: number;
  poles: number;
  laps: number;
  lapsLed: number;
  starts: number;
  appearances: number;
  incidents: number;
  /** Total corners over total incidents across the kept lines, as Driver Stats' career figure. */
  cornersPerIncident: number | null;
  /** Newest season first, then driver name A-Z (BR4.4). */
  lines: NumberSeasonLine[];
  /** Lower-case search text: "#7 7" plus the driver names in its lines (C7). */
  searchText: string;
}

/** The career rows Driver Stats builds: a driver and every season row they have. */
interface CareerSource {
  driver: DriverBasic;
  seasons: readonly DriverCareerSeasonRow[];
}

/** Files each kept season line under its number (BR4.1, BR4.3); a line with no number is left off. */
function fileLinesByNumber(
  careerStats: readonly CareerSource[],
  book: SeasonNumberBook,
  filter: ClassFilter,
): Map<number, NumberSeasonLine[]> {
  const byNumber = new Map<number, NumberSeasonLine[]>();
  for (const { driver, seasons } of careerStats) {
    for (const seasonRow of seasons) {
      if (!filterKeepsClass(filter, seasonRow.classId)) continue;
      const carNumber = shownCarNumber(driver, seasonRow.season.id, book, true);
      if (carNumber === null) continue;
      const carNumberText = shownCarNumberText(driver, seasonRow.season.id, book, true) ?? String(carNumber);
      const lines = byNumber.get(carNumber) ?? [];
      lines.push({ carNumber, carNumberText, driver, seasonRow });
      byNumber.set(carNumber, lines);
    }
  }
  return byNumber;
}

function compareLines(a: NumberSeasonLine, b: NumberSeasonLine): number {
  return (
    b.seasonRow.season.number - a.seasonRow.season.number ||
    displayDriverName(a.driver.name).localeCompare(displayDriverName(b.driver.name))
  );
}

/** One number's totals over its lines, with the Driver Stats rules (BR4.2). */
function totalNumber(carNumber: number, lines: NumberSeasonLine[], filter: ClassFilter): NumberCareerStats {
  const counts = emptyCounts();
  let laps = 0;
  let lapsLed = 0;
  let starts = 0;
  let appearances = 0;
  let incidents = 0;
  let corners = 0;
  let anyCorners = false;
  // One title per driver and season, even when a driver has two class rows in a season.
  const titles = new Set<string>();
  for (const { driver, seasonRow: r } of lines) {
    addCounts(counts, countsFor(r, filter));
    laps += r.laps;
    lapsLed += r.lapsLed;
    starts += r.starts;
    appearances += r.appearances;
    incidents += r.incidents;
    if (r.totalCorners !== null) {
      corners += r.totalCorners;
      anyCorners = true;
    }
    if (isFilterChampion(r, filter)) titles.add(`${driver.id}:${r.season.id}`);
  }
  const sorted = [...lines].sort(compareLines);
  const forms = new Set(lines.map((l) => l.carNumberText));
  const names = [...new Set(sorted.map((l) => displayDriverName(l.driver.name).toLowerCase()))];
  return {
    carNumber,
    carNumberText: forms.size === 1 ? [...forms][0] : String(carNumber),
    championships: titles.size,
    ...counts,
    laps,
    lapsLed,
    starts,
    appearances,
    incidents,
    cornersPerIncident: anyCorners && incidents > 0 ? corners / incidents : null,
    lines: sorted,
    searchText: [`#${carNumber}`, String(carNumber), ...names].join(' '),
  };
}

/**
 * The Numbers page rows, number ascending (BR4.1-BR4.4). A number whose lines the class filter removes is
 * dropped. Hidden drivers stay masked because their rows come from the masked driver list (BR4.5).
 */
export function buildNumberCareerStats(
  careerStats: readonly CareerSource[],
  book: SeasonNumberBook,
  filter: ClassFilter,
): NumberCareerStats[] {
  return [...fileLinesByNumber(careerStats, book, filter)]
    .sort(([a], [b]) => a - b)
    .map(([carNumber, lines]) => totalNumber(carNumber, lines, filter));
}
