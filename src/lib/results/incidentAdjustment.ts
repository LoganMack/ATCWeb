/**
 * Words for admin result edits on the Race Results page: adjusted incident counts (US9.2) and finishing
 * positions (FR2), and the banner after an Edit Results save (US9.1, FR4). Pure, so the page and tests share
 * it.
 */

/** "Incidents adjusted from X to Y.", or null when the count was never changed. */
export function incidentAdjustmentLabel(
  original: number | null | undefined,
  current: number | null | undefined,
): string | null {
  if (original === null || original === undefined || current === null || current === undefined) return null;
  if (original === current) return null;
  return `Incidents adjusted from ${original} to ${current}.`;
}

/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, 101st, 111th, 112th. */
export function ordinal(n: number): string {
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** "Position adjusted from 3rd to 5th.", or null when the driver was never moved. */
export function positionAdjustmentLabel(
  original: number | null | undefined,
  current: number | null | undefined,
): string | null {
  if (original === null || original === undefined || current === null || current === undefined) return null;
  if (original === current) return null;
  return `Position adjusted from ${ordinal(original)} to ${ordinal(current)}.`;
}

/**
 * The asterisk's words for one row: the position line, then the incidents line, or null when neither was
 * changed. Joined with a space because IconTip shows its label on one line.
 */
export function resultAdjustmentLabel(adjustment: {
  originalPosition?: number | null;
  position?: number | null;
  originalIncidents?: number | null;
  incidents?: number | null;
}): string | null {
  const lines = [
    positionAdjustmentLabel(adjustment.originalPosition, adjustment.position),
    incidentAdjustmentLabel(adjustment.originalIncidents, adjustment.incidents),
  ].filter((line): line is string => line !== null);
  return lines.length > 0 ? lines.join(' ') : null;
}

export type IncidentsResultCode =
  | 'saved'
  | 'unchanged'
  | 'scoring_issue'
  | 'not_full_admin'
  | 'invalid_count'
  | 'invalid_position'
  | 'position_taken'
  | 'not_in_race'
  | 'season_locked'
  | 'save_failed';

export const INCIDENTS_RESULT_CODES: readonly IncidentsResultCode[] = [
  'saved',
  'unchanged',
  'scoring_issue',
  'not_full_admin',
  'invalid_count',
  'invalid_position',
  'position_taken',
  'not_in_race',
  'season_locked',
  'save_failed',
];

export function isIncidentsResultCode(value: string | null): value is IncidentsResultCode {
  return value !== null && (INCIDENTS_RESULT_CODES as readonly string[]).includes(value);
}

/** The banner for a save result; `driverName` names the row the database refused, when known. */
export function incidentsResultMessage(
  code: IncidentsResultCode,
  driverName?: string | null,
): { tone: 'success' | 'warning' | 'error'; text: string } {
  const forDriver = driverName ? ` for ${driverName}` : '';
  switch (code) {
    case 'saved':
      return { tone: 'success', text: 'Results saved.' };
    case 'unchanged':
      return { tone: 'success', text: 'No results changed.' };
    case 'scoring_issue':
      return {
        tone: 'warning',
        text: "Results saved, but the round couldn't be scored. Check the round's results and season setup.",
      };
    case 'not_full_admin':
      return { tone: 'error', text: 'Only full admins can edit results.' };
    case 'invalid_count':
      return {
        tone: 'error',
        text: `Invalid incident count${forDriver}. Use a whole number from 0 to 999. Nothing was saved.`,
      };
    case 'invalid_position':
      return {
        tone: 'error',
        text: `Invalid position${forDriver}. Use a whole number from 1 to the number of drivers in the race. Nothing was saved.`,
      };
    case 'position_taken':
      return {
        tone: 'error',
        text: `Another moved driver already holds that position${forDriver}. Nothing was saved.`,
      };
    case 'not_in_race':
      return {
        tone: 'error',
        text: `${driverName ?? 'A driver'} is not in this race any more. Reload the page and try again. Nothing was saved.`,
      };
    case 'season_locked':
      return {
        tone: 'error',
        text: "This round's season is locked, so its results can't change. Nothing was saved.",
      };
    case 'save_failed':
      return { tone: 'error', text: "Results couldn't be saved. Try again." };
  }
}
