/**
 * How long a driver's probation has left (rule 61, BR6.2 to BR6.4). The day and round arithmetic is shared
 * with isOnProbationNow (penaltyPoints.ts), so the countdown and the probation check can never disagree.
 */

export interface ProbationDriver {
  on_probation: boolean;
  probation_started_at: string | null;
}

/**
 * Days since the start of the probation start date, as fractions. Measured on the same clock
 * isOnProbationNow has always used, so a driver is never shown a countdown the check disagrees with.
 */
export function probationElapsedDays(startedAt: string, today: Date): number {
  const start = new Date(`${startedAt}T00:00:00`);
  return (today.getTime() - start.getTime()) / 86_400_000;
}

/** Calendar rounds after the start date and on or before today: scheduled rounds, not the driver's starts. */
export function probationRoundsElapsed(
  startedAt: string,
  events: readonly { event_date: string }[],
  today: Date,
): number {
  const todayStr = today.toISOString().slice(0, 10);
  return events.filter((e) => e.event_date > startedAt && e.event_date <= todayStr).length;
}

export interface ProbationCountdown {
  daysLeft: number;
  roundsLeft: number;
  /** "Probation, penalty points doubled, X days and Y rounds remaining" (BR6.4). */
  text: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The BR6.4 sentence: a part that is met is left out; one unit reads "1 day" or "1 round". */
export function probationText(daysLeft: number, roundsLeft: number): string {
  const parts = [
    ...(daysLeft > 0 ? [plural(daysLeft, 'day')] : []),
    ...(roundsLeft > 0 ? [plural(roundsLeft, 'round')] : []),
  ];
  // Both parts met while still on probation can only be a rounding edge; say so rather than "0 days".
  const left = parts.length > 0 ? parts.join(' and ') : 'less than 1 day';
  return `Probation, penalty points doubled, ${left} remaining`;
}

/**
 * The countdown for a driver on probation today, or null when they are not (the same answer as
 * isOnProbationNow with the same inputs). Days are rounded up to whole days (BR6.2); rounds never go below 0
 * (BR6.3).
 */
export function probationCountdown(
  driver: ProbationDriver,
  events: readonly { event_date: string }[],
  today: Date,
  probationDays: number,
  probationRounds: number,
): ProbationCountdown | null {
  if (!driver.on_probation || !driver.probation_started_at) return null;
  const elapsed = probationElapsedDays(driver.probation_started_at, today);
  if (elapsed < 0) return null;
  const rounds = probationRoundsElapsed(driver.probation_started_at, events, today);
  if (elapsed >= probationDays && rounds >= probationRounds) return null;
  const daysLeft = Math.max(0, Math.ceil(probationDays - elapsed));
  const roundsLeft = Math.max(0, probationRounds - rounds);
  return { daysLeft, roundsLeft, text: probationText(daysLeft, roundsLeft) };
}
