/**
 * Probation on the roster and the driver profile (FR8, FR9, BR6.1, BR6.5): the status itself turns pink and
 * bold with the sentence as its title and accessible name, the separate "Probation" tag is gone, and the
 * profile also shows the sentence as a visible line.
 */
import { describe, expect, it } from 'vitest';

const SRC = Object.fromEntries(
  Object.entries(
    import.meta.glob(
      [
        '/src/components/DriverRow.astro',
        '/src/components/ProfileHeader.astro',
        '/src/pages/drivers/[[]id[]].astro',
        '/src/pages/roster/fragment.astro',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>,
  ).map(([path, text]) => [path, text.replace(/\r\n/g, '\n')]),
);
const ROW = SRC['/src/components/DriverRow.astro'];
const PROFILE = SRC['/src/pages/drivers/[id].astro'];
const HEADER = SRC['/src/components/ProfileHeader.astro'];
const ROSTER = SRC['/src/pages/roster/fragment.astro'];

const TAG = /uppercase tracking-wide text-brand-pink">Probation</;

describe('probation status', () => {
  it('loads every file', () => {
    expect(ROW && PROFILE && HEADER && ROSTER).toBeTruthy();
  });

  it('drops the separate Probation tag from the roster row and the profile (BR6.1)', () => {
    expect(ROW).not.toMatch(TAG);
    expect(PROFILE).not.toMatch(TAG);
    expect(HEADER).not.toMatch(TAG);
  });

  it('styles the status pink and bold, with the sentence as title and aria-label (BR6.5)', () => {
    for (const source of [ROW, HEADER]) {
      expect(source).toMatch(
        /class="[^"]*font-semibold text-brand-pink"\s+title=\{probation\.text\}\s+aria-label=\{`\$\{statusName\}\. \$\{probation\.text\}`\}/,
      );
    }
  });

  it('shows the sentence as a visible pink text on the profile', () => {
    expect(HEADER).toContain('<span class="text-brand-pink">{probation.text}</span>');
  });

  it('works the text out with probationCountdown, the same rule as isOnProbationNow (BR6.3)', () => {
    expect(ROSTER).toContain('probationCountdown(d, events, now, probationDays, probationRounds)');
    expect(ROSTER).toContain('probation={probationByDriverId.get(driver.id) ?? null}');
    expect(PROFILE).toContain(
      'probationCountdown(driver, events, new Date(), probationDays, probationRounds)',
    );
  });
});
