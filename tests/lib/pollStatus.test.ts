/** A poll's displayed status (src/lib/polls/status.ts; polls BR3.3, BR3.4; poll voting BR7.1, FR2.5). */
import { describe, expect, it } from 'vitest';
import { POLL_STATUS_LABELS, pollDisplayStatus, pollIsOpen, pollPublicNote } from '../../src/lib/polls/status';

const NOW = new Date('2026-11-15T12:00:00Z');

describe('pollDisplayStatus', () => {
  it('is Draft for a draft, even one whose closing date has passed', () => {
    expect(pollDisplayStatus({ status: 'draft', closes_at: null }, NOW)).toBe('draft');
    expect(pollDisplayStatus({ status: 'draft', closes_at: '2026-11-01T00:00:00Z' }, NOW)).toBe('draft');
    expect(
      pollDisplayStatus({ status: 'draft', opens_at: '2026-12-01T00:00:00Z', closes_at: null }, NOW),
    ).toBe('draft');
  });

  it('is Posted for a posted poll with no closing date', () => {
    expect(pollDisplayStatus({ status: 'posted', closes_at: null }, NOW)).toBe('posted');
  });

  it('is Posted until the closing time and Closed from it', () => {
    expect(pollDisplayStatus({ status: 'posted', closes_at: '2026-11-15T12:00:01Z' }, NOW)).toBe('posted');
    expect(pollDisplayStatus({ status: 'posted', closes_at: '2026-11-15T12:00:00Z' }, NOW)).toBe('closed');
    expect(pollDisplayStatus({ status: 'posted', closes_at: '2026-11-15T07:00:00-05:00' }, NOW)).toBe(
      'closed',
    );
  });

  it('treats an unreadable closing date as no closing date', () => {
    expect(pollDisplayStatus({ status: 'posted', closes_at: 'nonsense' }, NOW)).toBe('posted');
  });

  it('is Scheduled for a posted poll before its Voting Open Time and Posted from it (BR7.1)', () => {
    const later = { status: 'posted' as const, opens_at: '2026-11-15T12:00:01Z', closes_at: '2026-11-20T00:00:00Z' };
    expect(pollDisplayStatus(later, NOW)).toBe('scheduled');
    expect(pollIsOpen(later, NOW)).toBe(false);
    const exactly = { ...later, opens_at: '2026-11-15T12:00:00Z' };
    expect(pollDisplayStatus(exactly, NOW)).toBe('posted');
    expect(pollIsOpen(exactly, NOW)).toBe(true);
  });

  it('treats a missing or unreadable open time as already open', () => {
    expect(pollDisplayStatus({ status: 'posted', opens_at: null, closes_at: null }, NOW)).toBe('posted');
    expect(pollDisplayStatus({ status: 'posted', opens_at: 'nonsense', closes_at: null }, NOW)).toBe('posted');
  });

  it('is Closed, not open, once the closing time has passed (FR2.5)', () => {
    const closed = { status: 'posted' as const, opens_at: '2026-11-01T00:00:00Z', closes_at: '2026-11-14T00:00:00Z' };
    expect(pollDisplayStatus(closed, NOW)).toBe('closed');
    expect(pollIsOpen(closed, NOW)).toBe(false);
    expect(pollIsOpen({ status: 'draft', closes_at: null }, NOW)).toBe(false);
  });

  it('labels each status and gives the public page its note', () => {
    expect(POLL_STATUS_LABELS).toEqual({
      draft: 'Draft',
      scheduled: 'Scheduled',
      posted: 'Posted',
      closed: 'Closed',
    });
    expect(pollPublicNote('posted')).toBe('Voting is open');
    expect(pollPublicNote('scheduled')).toBe('Voting opens soon');
    expect(pollPublicNote('closed')).toBe('This poll has closed');
  });
});
