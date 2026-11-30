/** The admin results block's small rules (poll voting W7, BR5.5): paging, bar widths and the Submitted time. */
import { POLL_RESULTS_PAGE_SIZE } from '../db/pollVotes';

/** The most responses the database returns in one call. */
export const POLL_RESULTS_MAX = 500;

/** How many responses `?responses=N` asks for: a whole page or more, at most POLL_RESULTS_MAX. */
export function resultsLimit(raw: string | null): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < POLL_RESULTS_PAGE_SIZE) return POLL_RESULTS_PAGE_SIZE;
  return Math.min(n, POLL_RESULTS_MAX);
}

/** The "Show more" target, or null when every response is already shown or the cap is reached. */
export function nextResultsLimit(shown: number, total: number): number | null {
  if (shown >= total || shown >= POLL_RESULTS_MAX) return null;
  return Math.min(shown + POLL_RESULTS_PAGE_SIZE, POLL_RESULTS_MAX);
}

/** A bar's width as a whole percentage of the section's answers; 0 when nobody answered. */
export function barPercent(count: number, of: number): number {
  if (!(of > 0) || !(count > 0)) return 0;
  return Math.min(100, Math.round((count / of) * 100));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "30 Nov 2026, 14:05 UTC"; the server renders it, so it is in UTC rather than the viewer's zone. */
export function submittedLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}
