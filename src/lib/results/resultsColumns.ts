/**
 * The race results table's +/-, Gap, Avg and Pits cells (BR4.1, BR4.2): the shown text and the sort value,
 * with an empty sort value for a missing one so the shared sorter keeps it last.
 */

export interface ColumnCell {
  label: string;
  /** '' when missing (sorted last). */
  sort: string | number;
  missing: boolean;
}

export interface PlusMinusCell extends ColumnCell {
  tone: 'gain' | 'loss' | 'none' | 'missing';
}

export interface PlusMinusRow {
  position: number | null;
  startingPosition: number | null;
  dsq: boolean;
}

const DASH = '—';

/**
 * Starting place minus finishing place, in the ranking on screen. In a class view each place is the rank
 * within the class: the start rank among these rows by starting position, and the finish rank is the row's
 * class-relative position. Rows without a start, or disqualified, show a dash.
 */
export function plusMinus(rows: PlusMinusRow[], classView: boolean): PlusMinusCell[] {
  let startRank: Map<PlusMinusRow, number> | null = null;
  if (classView) {
    const started = rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => row.startingPosition !== null)
      .sort((a, b) => (a.row.startingPosition as number) - (b.row.startingPosition as number) || a.index - b.index);
    startRank = new Map(started.map(({ row }, i) => [row, i + 1]));
  }
  return rows.map((row) => {
    const start = classView ? (startRank!.get(row) ?? null) : row.startingPosition;
    if (row.dsq || start === null || row.position === null) {
      return { label: DASH, sort: '', missing: true, tone: 'missing' };
    }
    const delta = start - row.position;
    if (delta > 0) return { label: `▲${delta}`, sort: delta, missing: false, tone: 'gain' };
    if (delta < 0) return { label: `▼${-delta}`, sort: delta, missing: false, tone: 'loss' };
    return { label: '–', sort: 0, missing: false, tone: 'none' };
  });
}

/** Margins to the leader get a leading "+"; "-1L" and the leader's dash stay as they are. */
export function displayMargin(margin: string): string {
  return /^\d/.test(margin) ? `+${margin}` : margin;
}

/** The stored average lap (BR4.2). */
export function avgCell(formatted: string, tenThousandths: number | null): ColumnCell {
  const missing = tenThousandths === null || tenThousandths <= 0;
  return { label: missing ? DASH : formatted, sort: missing ? '' : (tenThousandths as number), missing };
}

/** Pit stops from the race's lap chart; a dash without one, or for a driver it does not list. */
export function pitsCell(
  custId: number | undefined,
  pitStops: ReadonlyMap<number, number> | null | undefined,
): ColumnCell {
  const stops = custId !== undefined && pitStops ? pitStops.get(custId) : undefined;
  if (stops === undefined) return { label: DASH, sort: '', missing: true };
  return { label: String(stops), sort: stops, missing: false };
}

/** cust_id -> pit stops from a lap chart's summaries. */
export function pitStopsByCustId(summaries: { cust_id: number; pit_stops: number }[] | null | undefined): Map<number, number> | null {
  if (!summaries) return null;
  return new Map(summaries.map((s) => [s.cust_id, s.pit_stops]));
}
