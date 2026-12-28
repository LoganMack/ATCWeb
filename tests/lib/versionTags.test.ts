/**
 * iRacing's [Legacy]/[Retired] tag is dropped from names shown on public pages (src/lib/versionTags.ts; FR1,
 * FR3), and a few public builders show the cleaned name while matching keeps the stored one.
 */
import { describe, expect, it } from 'vitest';
import {
  displayCarName,
  displayCarNameOrNull,
  displayTrackName,
  displayTrackNameOrNull,
  stripVersionTag,
} from '../../src/lib/versionTags';
import { buildRoundContexts } from '../../src/lib/roundContext';
import { roundTrackLabel } from '../../src/lib/roundLabels';
import { roundLabel as inboxRoundLabel } from '../../src/lib/inbox/messages';
import { roundLabel as emailRoundLabel, renderEmail } from '../../src/lib/notifications/templates';
import type { RoundSummary } from '../../src/lib/results/rows';

describe('stripVersionTag (FR1)', () => {
  it.each([
    ['[Legacy] Phoenix Raceway - 2008', 'Phoenix Raceway - 2008'],
    ['[Retired] Daytona International Speedway', 'Daytona International Speedway'],
    ['[legacy] Phoenix Raceway - 2008', 'Phoenix Raceway - 2008'],
    ['[RETIRED] Daytona International Speedway', 'Daytona International Speedway'],
    ['[Legacy]   Phoenix Raceway - 2008', 'Phoenix Raceway - 2008'],
    ['[Legacy]Phoenix Raceway - 2008', 'Phoenix Raceway - 2008'],
  ])('drops a leading tag: %s', (name, shown) => {
    expect(stripVersionTag(name)).toBe(shown);
  });

  it('leaves an untagged name as it is', () => {
    expect(stripVersionTag('Watkins Glen International')).toBe('Watkins Glen International');
  });

  it('only drops a tag at the start (FR1.1)', () => {
    expect(stripVersionTag('Phoenix Raceway [Legacy] - 2008')).toBe('Phoenix Raceway [Legacy] - 2008');
    expect(stripVersionTag(' [Legacy] Phoenix')).toBe(' [Legacy] Phoenix');
  });

  it('leaves any other bracketed word (FR1.1)', () => {
    expect(stripVersionTag('[Beta] Nürburgring')).toBe('[Beta] Nürburgring');
    expect(stripVersionTag('[Legacy-ish] Track')).toBe('[Legacy-ish] Track');
  });

  it('drops only one tag', () => {
    expect(stripVersionTag('[Legacy] [Retired] Track')).toBe('[Retired] Track');
  });

  it('returns a tag-only name unchanged rather than blank (FR1.3)', () => {
    expect(stripVersionTag('[Legacy]')).toBe('[Legacy]');
    expect(stripVersionTag('[Retired]   ')).toBe('[Retired]   ');
  });
});

describe('displayTrackName and displayCarName (FR1, FR3)', () => {
  it('clean track and car names the same way', () => {
    expect(displayTrackName('[Legacy] Phoenix Raceway - 2008')).toBe('Phoenix Raceway - 2008');
    expect(displayCarName('[Retired] Audi RS 3 LMS')).toBe('Audi RS 3 LMS');
    expect(displayCarName('Hyundai Elantra N TCR')).toBe('Hyundai Elantra N TCR');
  });

  it('keep a missing name missing', () => {
    expect(displayTrackNameOrNull(null)).toBeNull();
    expect(displayTrackNameOrNull(undefined)).toBeNull();
    expect(displayTrackNameOrNull('')).toBeNull();
    expect(displayTrackNameOrNull('[Legacy] Oval')).toBe('Oval');
    expect(displayCarNameOrNull(null)).toBeNull();
    expect(displayCarNameOrNull('[Legacy] Mazda MX-5')).toBe('Mazda MX-5');
  });
});

describe('public builders show the cleaned name (FR2)', () => {
  const round = (overrides: Partial<RoundSummary>): RoundSummary =>
    ({
      subsession_id: 1,
      season_id: 's1',
      season_label: 'ATC18',
      round_number: 1,
      track_name: '[Legacy] Phoenix Raceway - 2008',
      start_time: '2026-11-01T00:00:00Z',
      format: 'sprint',
      ...overrides,
    }) as RoundSummary;

  it('round contexts (kudos and interviews)', () => {
    const contexts = buildRoundContexts([round({})], new Set());
    expect(contexts.get(1)?.trackName).toBe('Phoenix Raceway - 2008');
  });

  it("the round page's track picker", () => {
    expect(roundTrackLabel({ track_name: '[Retired] Watkins Glen International' }, 10)).toBe('Watkins Gl…');
  });

  it('in-site notifications', () => {
    expect(
      inboxRoundLabel({
        season_label: 'ATC18',
        round_number: 7,
        track_name: '[Legacy] Phoenix Raceway - 2008',
      }),
    ).toBe('ATC18, Round 7 at Phoenix Raceway - 2008');
  });

  it('driver emails', () => {
    expect(emailRoundLabel({ track_name: '[Legacy] Phoenix Raceway - 2008' })).toBe('Phoenix Raceway - 2008');
    const email = renderEmail(
      'event_reminder',
      { event_name: '[Retired] Daytona International Speedway' },
      { siteUrl: 'https://example.test', now: new Date('2026-11-01T12:00:00Z') },
    );
    expect(email.subject).toContain('Daytona International Speedway');
    expect(email.subject).not.toContain('[Retired]');
  });
});
