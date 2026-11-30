/**
 * The poll page's and admin results' small rules (src/lib/polls/voteView.ts, resultsView.ts; poll voting W3, W7,
 * BR3.6, BR5.5): which body the page shows, the summary text, driver labels, paging and bar widths.
 */
import { describe, expect, it } from 'vitest';
import {
  driverAnswerId,
  driverLabel,
  keepStoredDriverAnswers,
  pollPageMode,
  responseSummary,
} from '../../src/lib/polls/voteView';
import { barPercent, nextResultsLimit, resultsLimit, submittedLabel } from '../../src/lib/polls/resultsView';
import type { MyPollResponse, PollSection } from '../../src/lib/polls/types';

const section = (id: string, answer_type: PollSection['answer_type'], options: string[] = []): PollSection => ({
  id,
  name: `Q ${id}`,
  answer_type,
  text_max_length: null,
  is_required: true,
  position: 0,
  options: options.map((o, i) => ({ id: o, name: o.toUpperCase(), image_path: null, layout_id: null, position: i })),
});

const response: MyPollResponse = { response_id: 'r', updated_at: '', driver_source: null, driver: null, answers: {} };

describe('pollPageMode (W3)', () => {
  it('shows the form to a new voter, the summary to a returning one, and the form again on ?change=1', () => {
    expect(pollPageMode('posted', null, false, false)).toBe('form');
    expect(pollPageMode('posted', response, false, false)).toBe('summary');
    expect(pollPageMode('posted', response, true, false)).toBe('form');
  });

  it('keeps the form after a refused vote, even for a returning voter', () => {
    expect(pollPageMode('posted', response, false, true)).toBe('form');
  });

  it('shows a closed poll as the summary to a voter and the closed note to anyone else', () => {
    expect(pollPageMode('closed', response, true, true)).toBe('summary');
    expect(pollPageMode('closed', null, false, false)).toBe('closed');
  });

  it('never shows a form before the open time', () => {
    expect(pollPageMode('scheduled', null, true, false)).toBe('scheduled');
  });
});

describe('responseSummary and driver labels', () => {
  it('writes each answer as text in question order, with "No answer" for a skipped one', () => {
    const poll = {
      sections: [
        section('s1', 'single', ['a', 'b']),
        section('s2', 'multiple', ['c', 'd', 'e']),
        section('s3', 'stars', ['f', 'g']),
        section('s4', 'driver'),
        section('s5', 'text'),
        section('s6', 'text'),
      ],
    };
    const items = responseSummary(poll, {
      s1: 'b',
      s2: ['c', 'e'],
      s3: { g: 4 },
      s4: { id: 'd1', number: 7, name: 'Max Racer' },
      s5: 'Fast cars',
    });
    expect(items.map((i) => i.lines)).toEqual([
      ['B'],
      ['C', 'E'],
      ['G: 4 of 5 stars'],
      ['#7 Max Racer'],
      ['Fast cars'],
      ['No answer'],
    ]);
  });

  it('labels a driver with or without a number and reads an answer id either way', () => {
    expect(driverLabel({ number: 12, name: 'A' })).toBe('#12 A');
    expect(driverLabel({ number: null, name: 'A' })).toBe('A');
    expect(driverAnswerId('d1')).toBe('d1');
    expect(driverAnswerId({ id: 'd2', number: null, name: 'B' })).toBe('d2');
    expect(driverAnswerId(undefined)).toBe('');
  });
});

describe('keepStoredDriverAnswers after a failed vote (BR4.5)', () => {
  const poll = { sections: [section('s1', 'driver'), section('s2', 'driver'), section('s3', 'single', ['a'])] };
  const inactive = { id: 'd-old', number: 9, name: 'Gone Racer' };

  it('puts the stored driver back when the posted id is the stored one, so it stays offered', () => {
    const kept = keepStoredDriverAnswers(poll, { s1: 'd-old', s3: 'a' }, { s1: inactive, s3: 'a' });
    expect(kept).toEqual({ s1: inactive, s3: 'a' });
    expect(driverAnswerId(kept.s1)).toBe('d-old');
  });

  it('leaves a changed, blank or never-stored answer as posted', () => {
    const stored = { s1: inactive, s2: { id: 'd-2', number: null, name: 'Two' } };
    expect(keepStoredDriverAnswers(poll, { s1: 'd-new', s3: 'a' }, stored)).toEqual({ s1: 'd-new', s3: 'a' });
    expect(keepStoredDriverAnswers(poll, { s3: 'a' }, stored)).toEqual({ s3: 'a' });
    expect(keepStoredDriverAnswers(poll, { s1: 'd-old' }, null)).toEqual({ s1: 'd-old' });
    expect(keepStoredDriverAnswers(poll, { s3: 'd-old' }, { s3: inactive })).toEqual({ s3: 'd-old' });
  });
});

describe('admin results paging and bars (BR5.5)', () => {
  it('reads ?responses=N as a whole page or more, capped at 500', () => {
    expect(resultsLimit(null)).toBe(25);
    expect(resultsLimit('10')).toBe(25);
    expect(resultsLimit('abc')).toBe(25);
    expect(resultsLimit('50')).toBe(50);
    expect(resultsLimit('9999')).toBe(500);
  });

  it('offers Show more until every response is shown', () => {
    expect(nextResultsLimit(25, 60)).toBe(50);
    expect(nextResultsLimit(60, 60)).toBeNull();
    expect(nextResultsLimit(500, 900)).toBeNull();
  });

  it('draws bars as a share of the section’s answers', () => {
    expect(barPercent(1, 4)).toBe(25);
    expect(barPercent(0, 4)).toBe(0);
    expect(barPercent(3, 0)).toBe(0);
  });

  it('writes the Submitted time in UTC', () => {
    expect(submittedLabel('2026-11-30T09:05:00Z')).toBe('30 Nov 2026, 09:05 UTC');
    expect(submittedLabel('nope')).toBe('');
  });
});
