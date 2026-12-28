/**
 * Matches a parsed file to one stored session (BR1.4-BR1.6). Pure: the API reads the stored results and
 * passes them in.
 *
 * score = coverage x agreement, where coverage is the share of the file's drivers (with at least one lap)
 * found in the session's stored results, and agreement is, for a race, the share of matched drivers in the
 * same finishing order and, for qualifying and practice, the share with exactly the same best lap.
 */
import type { MatchCandidate, MatchDriver, MatchResult, MatchTarget } from './types';

export const CONFIDENT_SCORE = 0.9;
export const CONFIDENT_LEAD = 0.2;

/** Scores one stored session against the file's drivers, from 0 to 1. */
export function scoreSession(file: MatchDriver[], target: MatchTarget): number {
  const driven = file.filter((d) => (d.laps ?? 0) > 0);
  if (driven.length === 0 || target.rows.length === 0) return 0;
  const stored = new Map(target.rows.map((r) => [r.cust_id, r]));
  const matched = driven.filter((d) => stored.has(d.cust_id));
  if (matched.length === 0) return 0;
  const coverage = matched.length / driven.length;

  let agreement: number;
  if (target.session === 'race') {
    agreement = finishOrderAgreement(matched, stored);
  } else {
    const same = matched.filter((d) => sameBest(d.best, stored.get(d.cust_id)?.best ?? null)).length;
    agreement = same / matched.length;
  }
  return round3(coverage * agreement);
}

/** Ranks both lists by finish position among the matched drivers, and counts the drivers on the same rank. */
function finishOrderAgreement(matched: MatchDriver[], stored: Map<number, MatchDriver>): number {
  const ranked = matched.filter((d) => d.finish !== null && stored.get(d.cust_id)?.finish != null);
  if (ranked.length === 0) return 0;
  const fileOrder = [...ranked].sort((a, b) => (a.finish as number) - (b.finish as number) || a.cust_id - b.cust_id);
  const storedOrder = [...ranked].sort(
    (a, b) =>
      (stored.get(a.cust_id)!.finish as number) - (stored.get(b.cust_id)!.finish as number) || a.cust_id - b.cust_id,
  );
  let same = 0;
  fileOrder.forEach((d, i) => {
    if (storedOrder[i].cust_id === d.cust_id) same++;
  });
  return same / matched.length;
}

function sameBest(a: number | null, b: number | null): boolean {
  const norm = (v: number | null) => (v === null || v <= 0 ? null : v);
  return norm(a) === norm(b);
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Scores every candidate session and picks a confident one when there is one. */
export function matchLapChart(file: MatchDriver[], targets: MatchTarget[]): MatchResult {
  const candidates: MatchCandidate[] = targets
    .map((t) => ({
      subsession_id: t.subsessionId,
      session: t.session,
      race_number: t.raceNumber,
      score: scoreSession(file, t),
      has_chart: t.hasChart,
    }))
    .sort((a, b) => b.score - a.score || sessionRank(a) - sessionRank(b));
  if (targets.length === 0) return { candidates, reason: 'no-round' };
  if (targets.every((t) => t.rows.length === 0)) return { candidates, reason: 'no-results' };
  const [first, second] = candidates;
  const lead = first.score - (second?.score ?? 0);
  if (first.score >= CONFIDENT_SCORE && lead >= CONFIDENT_LEAD - 1e-9) return { candidates, best: first };
  return { candidates, reason: 'no-clear-match' };
}

function sessionRank(c: MatchCandidate): number {
  return c.session === 'practice' ? 0 : c.session === 'qualifying' ? 1 : 1 + c.race_number;
}

/** The key two files in one batch may not share (BR1.6). */
export function sessionTargetKey(subsessionId: number, session: string, raceNumber: number): string {
  return `${subsessionId}:${session}:${raceNumber}`;
}

/** Indexes of the files whose chosen session is also chosen by another file in the batch (BR1.6). */
export function duplicateTargets(keys: (string | null)[]): Set<number> {
  const counts = new Map<string, number>();
  for (const k of keys) if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  const dupes = new Set<number>();
  keys.forEach((k, i) => {
    if (k && (counts.get(k) ?? 0) > 1) dupes.add(i);
  });
  return dupes;
}
