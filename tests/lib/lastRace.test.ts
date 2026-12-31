/** The headings of the homepage's Last Race section (BR7.3). */
import { describe, expect, it } from 'vitest';
import { lastRaceHeadings } from '../../src/lib/home/lastRace';

const result = { subsessionId: 1, trackName: 'Road Atlanta', seasonLabel: 'ATC18', displayRoundNumber: 12 };
const broadcast = { subsessionId: 1, subtitle: 'ATC18: Round 12 at Road Atlanta' };

describe('lastRaceHeadings', () => {
  it('names the race once when both are from one round', () => {
    expect(lastRaceHeadings(result, broadcast)).toEqual({
      title: 'Last Race: Road Atlanta',
      subtitle: 'ATC18, Round 12',
      broadcastTitle: 'Watch the Broadcast',
      broadcastSubtitle: null,
    });
  });

  it('has the broadcast name its own round when it is from another', () => {
    const other = { subsessionId: 2, subtitle: 'ATC18: Round 11 at Sebring' };
    expect(lastRaceHeadings(result, other)).toMatchObject({
      title: 'Last Race: Road Atlanta',
      broadcastTitle: 'Previous Broadcast',
      broadcastSubtitle: 'ATC18: Round 11 at Sebring',
    });
  });

  it('shows either alone, and still has a heading for neither', () => {
    expect(lastRaceHeadings(result, null)).toMatchObject({ title: 'Last Race: Road Atlanta' });
    expect(lastRaceHeadings(null, broadcast)).toMatchObject({
      title: null,
      subtitle: null,
      broadcastTitle: 'Previous Broadcast',
      broadcastSubtitle: 'ATC18: Round 12 at Road Atlanta',
    });
    expect(lastRaceHeadings(null, null)).toMatchObject({ title: 'Last Race', subtitle: null });
  });

  it('drops a missing season or round number', () => {
    const exhibition = { ...result, displayRoundNumber: null };
    expect(lastRaceHeadings(exhibition, null).subtitle).toBe('ATC18');
    expect(lastRaceHeadings({ ...exhibition, seasonLabel: null }, null).subtitle).toBeNull();
  });
});
