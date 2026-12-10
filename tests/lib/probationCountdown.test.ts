/**
 * The probation countdown (BR6.2 to BR6.4): days rounded up, the rounds count shared with isOnProbationNow,
 * the sentence's parts and singular forms, and agreement with the probation check itself. Pure; no network.
 */
import { describe, expect, it } from 'vitest';
import { isOnProbationNow } from '../../src/lib/penalties/penaltyPoints';
import { probationCountdown, probationText } from '../../src/lib/penalties/probationCountdown';

const driver = { on_probation: true, probation_started_at: '2026-11-01' };
const at = (iso: string) => new Date(iso);
const events = (...dates: string[]) => dates.map((event_date) => ({ event_date }));

describe('probationCountdown', () => {
  it('rounds the days left up to a whole day', () => {
    // 10.6 days elapsed of 45: 34.4 left shows as 35.
    const c = probationCountdown(driver, [], at('2026-11-11T14:24:00Z'), 45, 4);
    expect(c?.daysLeft).toBe(35);
    expect(c?.text).toBe('Probation, penalty points doubled, 35 days and 4 rounds remaining');
  });

  it('leaves out the days part once the days are met', () => {
    const c = probationCountdown(
      driver,
      events('2026-11-08', '2026-11-15'),
      at('2026-12-20T12:00:00Z'),
      45,
      4,
    );
    expect(c?.text).toBe('Probation, penalty points doubled, 2 rounds remaining');
  });

  it('leaves out the rounds part once the rounds are met', () => {
    const four = events('2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05');
    const c = probationCountdown(driver, four, at('2026-11-10T00:00:00Z'), 45, 4);
    expect(c?.roundsLeft).toBe(0);
    expect(c?.text).toBe('Probation, penalty points doubled, 36 days remaining');
  });

  it('uses the singular for one day and one round', () => {
    expect(probationText(1, 1)).toBe('Probation, penalty points doubled, 1 day and 1 round remaining');
  });

  it('says less than a day when both parts round to nothing', () => {
    expect(probationText(0, 0)).toBe('Probation, penalty points doubled, less than 1 day remaining');
  });

  it('gives no countdown once both parts are met, or before the start date', () => {
    const four = events('2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05');
    expect(probationCountdown(driver, four, at('2026-12-20T00:00:00Z'), 45, 4)).toBeNull();
    expect(probationCountdown(driver, [], at('2026-10-30T00:00:00Z'), 45, 4)).toBeNull();
    expect(
      probationCountdown(
        { on_probation: false, probation_started_at: '2026-11-01' },
        [],
        at('2026-11-02'),
        45,
        4,
      ),
    ).toBeNull();
  });

  it('agrees with isOnProbationNow on every day across the end of probation', () => {
    const cal = events('2026-11-08', '2026-11-22', '2026-12-06', '2026-12-20', '2027-01-03');
    for (let day = 0; day < 80; day++) {
      const today = new Date(Date.UTC(2026, 9, 30) + day * 86_400_000 + 18 * 3_600_000);
      const onProbation = isOnProbationNow(driver, cal, today, 45, 4);
      expect(probationCountdown(driver, cal, today, 45, 4) !== null, today.toISOString()).toBe(onProbation);
    }
  });
});
