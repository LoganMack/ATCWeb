/**
 * Round-picker labels and the compact "MMM DD, YYYY" date, in the league's Eastern time zone so a late race
 * never shows as the next day.
 */
import { LEAGUE_TIME_ZONE } from './timezone';
import { displayTrackName } from './versionTags';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: LEAGUE_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

/** "Sep 05, 2026". Accepts a full timestamp or a plain 'YYYY-MM-DD' date; returns '—' for empty/invalid input. */
export function formatMonthDayYear(input: string | null | undefined): string {
  if (!input) return '—';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  let y: number, m: number, d: number;
  if (dateOnly) {
    [y, m, d] = [Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3])];
  } else {
    const date = new Date(input);
    if (Number.isNaN(date.getTime())) return '—';
    const parts = partsFormatter.formatToParts(date);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    [y, m, d] = [get('year'), get('month'), get('day')];
  }
  return `${MONTHS[m - 1]} ${String(d).padStart(2, '0')}, ${y}`;
}

/**
 * "Sep 05, 2026: Track Name" — the label used in every round dropdown. Pass
 * `maxTrackChars` to cut a long track name short with an ellipsis (the Race
 * Results page's round picker no longer uses this — see roundTrackLabel).
 */
export function roundOptionLabel(
  round: { start_time: string; track_name: string },
  maxTrackChars?: number,
): string {
  const track =
    maxTrackChars !== undefined && round.track_name.length > maxTrackChars
      ? `${round.track_name.slice(0, maxTrackChars).trimEnd()}…`
      : round.track_name;
  return `${formatMonthDayYear(round.start_time)}: ${track}`;
}

/**
 * Just the track name — "Watkins Glen International" — cut short with an
 * ellipsis past `maxChars`. Used by the Race Results page's round picker,
 * where the date is left off so the dropdown can stay narrow.
 */
export function roundTrackLabel(round: { track_name: string }, maxChars: number): string {
  const name = displayTrackName(round.track_name);
  return name.length > maxChars ? `${name.slice(0, maxChars).trimEnd()}…` : name;
}

/**
 * "ATC17, Round 4": the season label, then the round's displayed number. A round with no number (exhibition,
 * test, or a non-championship season) reads "ATC17, Exhibition"; with no season label only the round part
 * is shown.
 */
export function seasonRoundLabel(
  seasonLabel: string | null | undefined,
  displayRoundNumber: number | null | undefined,
): string {
  const round = displayRoundNumber != null ? `Round ${displayRoundNumber}` : 'Exhibition';
  const season = seasonLabel?.trim();
  return season ? `${season}, ${round}` : round;
}

export interface RoundGroup<T> {
  label: string;
  rounds: T[];
}

/**
 * Groups rounds by season label. Groups are ordered newest season first (by
 * the most recent round in each) and each group's rounds are newest first.
 */
export function groupRoundsBySeason<T extends { season_label: string | null; start_time: string }>(
  rounds: T[],
): RoundGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const r of rounds) {
    const key = r.season_label ?? 'Other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  const time = (r: T) => new Date(r.start_time).getTime();
  return [...groups.entries()]
    .map(([label, rs]) => ({ label, rounds: [...rs].sort((a, b) => time(b) - time(a)) }))
    .sort((a, b) => time(b.rounds[0]) - time(a.rounds[0]));
}
