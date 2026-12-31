/**
 * The driver editor's season sections and probation pair (BR1.2 to BR4.3): which seasons are listed, the
 * number resolver and stale overrides, clashes, the section save plan, concurrent changes and the probation
 * pair messages. Pure functions; no network.
 */
import { describe, expect, it } from 'vitest';
import {
  detectConcurrentChanges,
  findNumberClashes,
  isStaleOverride,
  participationKey,
  planSectionSave,
  readPostedSection,
  resolveSeasonCarNumber,
  savedSectionMessage,
  seasonsShownInEditor,
  staleOverridesHolding,
  validateProbationPair,
  type PostedSeasonRow,
  type SeasonEligibility,
} from '../../src/lib/admin/driverSeasonEdit';

const SEASONS = [
  { id: 's9', name: 'ATC9', number: 9, is_current: false },
  { id: 's10', name: 'ATC10', number: 10, is_current: false },
  { id: 's11', name: 'ATC11', number: 11, is_current: false },
  { id: 's12', name: 'ATC12', number: 12, is_current: true },
];
const seasonName = (id: string) => SEASONS.find((s) => s.id === id)?.name ?? id;

// Ed (the edited driver) raced ATC9 and ATC10; Sam raced ATC9; Pat raced ATC11 only.
const eligibility: SeasonEligibility = {
  currentSeasonId: 's12',
  participants: new Set([
    participationKey('ed', 's9'),
    participationKey('ed', 's10'),
    participationKey('sam', 's9'),
    participationKey('pat', 's11'),
  ]),
};

const row = (seasonId: string, value: string, original = '', reset = false): PostedSeasonRow => ({
  seasonId,
  value,
  original,
  reset,
});

describe('seasonsShownInEditor', () => {
  it('lists raced seasons plus the current one, newest first', () => {
    const shown = seasonsShownInEditor(SEASONS, new Set(['s9', 's10']), 's12');
    expect(shown.map((s) => s.name)).toEqual(['ATC12', 'ATC10', 'ATC9']);
  });

  it('lists nothing for a driver who never raced when there is no current season', () => {
    expect(seasonsShownInEditor(SEASONS, new Set(), null)).toEqual([]);
  });
});

describe('resolveSeasonCarNumber and isStaleOverride', () => {
  const sam = { id: 'sam', car_number: 31 };

  it('uses the override, else the primary number, in a season the driver raced', () => {
    expect(resolveSeasonCarNumber(sam, 's9', 14, eligibility)).toBe(14);
    expect(resolveSeasonCarNumber(sam, 's9', undefined, eligibility)).toBe(31);
  });

  it('gives no number in a finished season the driver did not race, even with an override', () => {
    expect(resolveSeasonCarNumber(sam, 's10', 14, eligibility)).toBeNull();
    expect(resolveSeasonCarNumber(sam, 's10', undefined, eligibility)).toBeNull();
    expect(isStaleOverride({ driver_id: 'sam', season_id: 's10' }, eligibility)).toBe(true);
  });

  it('always counts the current season', () => {
    expect(resolveSeasonCarNumber(sam, 's12', undefined, eligibility)).toBe(31);
    expect(isStaleOverride({ driver_id: 'sam', season_id: 's12' }, eligibility)).toBe(false);
  });
});

describe('findNumberClashes', () => {
  const drivers = [
    { id: 'ed', name: 'Ed Edit', car_number: 7 },
    { id: 'sam', name: 'Sam Driver', car_number: 31 },
    { id: 'pat', name: 'Pat Later', car_number: 44 },
  ];
  // Pat's #27 in ATC9 is stale: Pat never raced ATC9.
  const overrides = [{ driver_id: 'pat', season_id: 's9', car_number: 27 }];
  const ctx = { editedDriverId: 'ed', drivers, overrides, eligibility, seasonName };

  it('reports a number another driver holds in that season, with the BR3.4 message', () => {
    const clashes = findNumberClashes([{ seasonId: 's9', original: null, target: 31, typed: 31 }], ctx);
    expect(clashes).toEqual([
      {
        seasonId: 's9',
        number: 31,
        holderName: 'Sam Driver',
        message: 'Not saved. ATC9: #31 is already used by Sam Driver in that season.',
      },
    ]);
  });

  it('treats every form as one number, and repeats the one typed (driver-profile-redesign BR2.1)', () => {
    const change = { seasonId: 's9', original: null, target: 31, typed: 31, targetText: '031' };
    expect(findNumberClashes([change], ctx).map((c) => c.message)).toEqual([
      'Not saved. ATC9: #031 is already used by Sam Driver in that season.',
    ]);
  });

  it('ignores a stale holder, and names it for deletion before the write', () => {
    expect(findNumberClashes([{ seasonId: 's9', original: null, target: 27, typed: 27 }], ctx)).toEqual([]);
    expect(staleOverridesHolding('s9', 27, ctx)).toEqual(['pat']);
  });

  it('ignores another driver’s primary number in a finished season they did not race', () => {
    expect(findNumberClashes([{ seasonId: 's10', original: null, target: 44, typed: 44 }], ctx)).toEqual([]);
  });

  it('skips rows that reset rather than type a number', () => {
    expect(findNumberClashes([{ seasonId: 's9', original: 31, target: null, typed: null }], ctx)).toEqual([]);
  });
});

describe('planSectionSave', () => {
  const numbers = { primary: 7, seasonName };

  it('keeps only the rows whose result differs from the state the page was rendered with', () => {
    const plan = planSectionSave(
      'number',
      [row('s12', '7'), row('s10', '14', '12'), row('s9', '9', '9')],
      numbers,
    );
    expect(plan).toEqual({
      ok: true,
      changes: [
        { seasonId: 's10', original: 12, target: 14, typed: 14, originalText: '12', targetText: '14' },
      ],
    });
  });

  it('compares numbers as typed, so a form is an override only when it differs (driver-profile-redesign BR2.4)', () => {
    const typed = { primary: 4, primaryText: '04', seasonName };
    const rows = [row('s12', '4'), row('s11', '04'), row('s10', '004', '4'), row('s9', '04', '4')];
    expect(planSectionSave('number', rows, typed)).toEqual({
      ok: true,
      changes: [
        { seasonId: 's12', original: null, target: 4, typed: 4, originalText: null, targetText: '4' },
        { seasonId: 's10', original: 4, target: 4, typed: 4, originalText: '4', targetText: '004' },
        { seasonId: 's9', original: 4, target: 4, typed: 4, originalText: '4', targetText: '04' },
      ],
    });
  });

  it('keeps a saved number that matches the current one, so changing that later leaves it alone', () => {
    const rows = [row('s10', '7', '7'), row('s9', '7', '12'), row('s8', '7')];
    expect(planSectionSave('number', rows, numbers)).toEqual({
      ok: true,
      changes: [{ seasonId: 's9', original: 12, target: 7, typed: 7, originalText: '12', targetText: '7' }],
    });
  });

  it('turns Reset and an emptied number into deleting the override', () => {
    const plan = planSectionSave('number', [row('s10', '14', '14', true), row('s9', '', '9')], numbers);
    expect(plan).toEqual({
      ok: true,
      changes: [
        { seasonId: 's10', original: 14, target: null, typed: null, originalText: '14', targetText: null },
        { seasonId: 's9', original: 9, target: null, typed: null, originalText: '9', targetText: null },
      ],
    });
  });

  it('deletes the override when the typed value is the primary value', () => {
    const plan = planSectionSave('class', [row('s10', '1', '2')], {
      primary: 1,
      seasonName,
      allowedClassIds: () => new Set([1, 2]),
    });
    expect(plan).toEqual({ ok: true, changes: [{ seasonId: 's10', original: 2, target: null, typed: 1 }] });
  });

  it('gives an empty change set when nothing changed, including Reset on a row with no override', () => {
    expect(planSectionSave('number', [row('s12', '7'), row('s10', '7', '', true)], numbers)).toEqual({
      ok: true,
      changes: [],
    });
  });

  it('refuses a class the season did not run and a number that is not whole', () => {
    const classPlan = planSectionSave('class', [row('s9', '3')], {
      primary: 1,
      seasonName,
      allowedClassIds: () => new Set([1, 2]),
    });
    expect(classPlan.ok).toBe(false);
    for (const bad of ['1.5', '-1', '1000', '0004'])
      expect(planSectionSave('number', [row('s9', bad)], numbers), bad).toEqual({
        ok: false,
        errors: [{ seasonId: 's9', message: 'Not saved. ATC9: enter a car number from 0 to 999.' }],
      });
  });

  it('reads the posted fields for the listed seasons only', () => {
    const form = new Map<string, string>([
      ['number_s10', ' 14 '],
      ['original_number_s10', '12'],
      ['reset_s10', 'on'],
      ['number_s99', '1'],
    ]);
    expect(readPostedSection(form, 'number', ['s10'])).toEqual([
      { seasonId: 's10', value: '14', original: '12', reset: true },
    ]);
  });
});

describe('detectConcurrentChanges', () => {
  it('refuses rows whose stored override moved since the page was rendered', () => {
    const changes = [
      { seasonId: 's10', original: 12, target: 14, typed: 14 },
      { seasonId: 's9', original: null, target: 9, typed: 9 },
    ];
    const stored = new Map([
      ['s10', 15],
      ['s9', 9],
    ]);
    expect(detectConcurrentChanges(changes, stored, seasonName)).toEqual([
      {
        seasonId: 's10',
        message: 'ATC10 was changed by someone else since you opened this page; it now shows their value.',
      },
      {
        seasonId: 's9',
        message: 'ATC9 was changed by someone else since you opened this page; it now shows their value.',
      },
    ]);
    expect(detectConcurrentChanges(changes, new Map([['s10', 12]]), seasonName)).toEqual([]);
  });

  it('notices when only the zeroes of a stored number changed', () => {
    const changes = [
      { seasonId: 's9', original: 4, target: 7, typed: 7, originalText: '4', targetText: '7' },
    ];
    expect(detectConcurrentChanges(changes, new Map([['s9', '04']]), seasonName)).toHaveLength(1);
    expect(detectConcurrentChanges(changes, new Map([['s9', '4']]), seasonName)).toEqual([]);
  });

  it('names the saved seasons in the confirmation', () => {
    const changes = [
      { seasonId: 's12', original: null, target: 2, typed: 2 },
      { seasonId: 's9', original: 2, target: null, typed: null },
    ];
    expect(savedSectionMessage('class', changes, seasonName)).toBe('Saved classes for ATC12 and ATC9.');
  });
});

describe('validateProbationPair', () => {
  it('accepts both set or both empty', () => {
    expect(validateProbationPair(true, '2026-12-01')).toBeNull();
    expect(validateProbationPair(false, null)).toBeNull();
  });

  it('refuses a tick with no date', () => {
    expect(validateProbationPair(true, '')).toBe(
      'Not saved. Set the Probation Started date, or untick On Probation.',
    );
  });

  it('refuses a date with no tick', () => {
    expect(validateProbationPair(false, '2026-12-01')).toBe(
      'Not saved. Tick On Probation, or clear the Probation Started date.',
    );
  });
});
