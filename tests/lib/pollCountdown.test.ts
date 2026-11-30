/** The homepage card's countdown (src/lib/polls/countdown.ts; poll voting FR10.2): whole units, rounded down. */
import { describe, expect, it } from 'vitest';
import { countdownLabel, countdownSentence } from '../../src/lib/polls/countdown';

const NOW = new Date('2026-11-30T12:00:00Z');
const inMs = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('countdownLabel', () => {
  it.each([
    [6 * DAY + 23 * HOUR, '6 DAYS'],
    [2 * DAY, '2 DAYS'],
    [2 * DAY - 1, '1 DAY'],
    [DAY, '1 DAY'],
    [DAY - 1, '23 HOURS'],
    [2 * HOUR, '2 HOURS'],
    [2 * HOUR - 1, '1 HOUR'],
    [HOUR, '1 HOUR'],
    [HOUR - 1, '<1 HOUR'],
    [1, '<1 HOUR'],
  ])('%i ms left reads %s', (left, label) => {
    expect(countdownLabel(inMs(left), NOW)).toBe(label);
  });

  it('is empty with no close time, once it has passed, or when the time is unreadable', () => {
    expect(countdownLabel(null, NOW)).toBeNull();
    expect(countdownLabel(NOW.toISOString(), NOW)).toBeNull();
    expect(countdownLabel(inMs(-DAY), NOW)).toBeNull();
    expect(countdownLabel('soon', NOW)).toBeNull();
  });
});

describe('countdownSentence', () => {
  it('reads as a sentence for screen readers and the summary line', () => {
    expect(countdownSentence(inMs(6 * DAY + HOUR), NOW)).toBe('Closes in 6 days');
    expect(countdownSentence(inMs(DAY + HOUR), NOW)).toBe('Closes in 1 day');
    expect(countdownSentence(inMs(30 * 60 * 1000), NOW)).toBe('Closes in less than 1 hour');
    expect(countdownSentence(null, NOW)).toBeNull();
  });
});
