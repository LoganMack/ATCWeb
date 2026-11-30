/**
 * The homepage card's countdown (FR10.2). Whole units, rounded down, so it never promises more time than is
 * left: 2 days or more "N DAYS"; 24 to 48 hours "1 DAY"; 2 to 24 hours "N HOURS"; 1 to 2 hours "1 HOUR";
 * under an hour "<1 HOUR". The sentence form reads "Closes in 6 days".
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The countdown in capitals, or null when the poll has no close time or has closed. */
export function countdownLabel(closesAt: string | null, now: Date): string | null {
  if (!closesAt) return null;
  const left = new Date(closesAt).getTime() - now.getTime();
  if (!Number.isFinite(left) || left <= 0) return null;
  if (left >= 2 * DAY_MS) return `${Math.floor(left / DAY_MS)} DAYS`;
  if (left >= DAY_MS) return '1 DAY';
  if (left >= 2 * HOUR_MS) return `${Math.floor(left / HOUR_MS)} HOURS`;
  if (left >= HOUR_MS) return '1 HOUR';
  return '<1 HOUR';
}

/** "Closes in 6 days", "Closes in less than 1 hour", or null. */
export function countdownSentence(closesAt: string | null, now: Date): string | null {
  const label = countdownLabel(closesAt, now);
  if (!label) return null;
  if (label === '<1 HOUR') return 'Closes in less than 1 hour';
  return `Closes in ${label.toLowerCase()}`;
}
