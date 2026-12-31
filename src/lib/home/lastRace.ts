/**
 * The headings of the homepage's Last Race section, which holds the latest result and the latest broadcast. The race
 * is named once when both are from the same round; otherwise the broadcast names its own.
 */

export interface LastRaceResult {
  subsessionId: number;
  trackName: string;
  seasonLabel: string | null;
  /** Null for an exhibition or test round. */
  displayRoundNumber: number | null;
}

export interface LastRaceHeadings {
  /** Null when only a broadcast shows, under its own title. */
  title: string | null;
  /** "ATC18, Round 12". */
  subtitle: string | null;
  broadcastTitle: string;
  broadcastSubtitle: string | null;
}

export function lastRaceHeadings(
  result: LastRaceResult | null,
  /** `subtitle` is the broadcast's own round, "ATC18: Round 3 at Sebring". */
  broadcast: { subsessionId: number; subtitle: string } | null,
): LastRaceHeadings {
  const together = result !== null && broadcast?.subsessionId === result.subsessionId;
  const round = result?.displayRoundNumber ?? null;
  const subtitle = [result?.seasonLabel, round === null ? null : `Round ${round}`].filter(Boolean).join(', ');
  return {
    title: result ? `Last Race: ${result.trackName}` : broadcast ? null : 'Last Race',
    subtitle: subtitle || null,
    broadcastTitle: together ? 'Watch the Broadcast' : 'Previous Broadcast',
    broadcastSubtitle: together ? null : broadcast?.subtitle || null,
  };
}
