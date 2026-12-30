/**
 * Season car numbers on display (BR1.1 to BR4.2, FR1, NFR2, NFR3): the memoized whole-table read, the shared
 * display wrapper and the swap helpers. fetch is stubbed; no network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseEnv } from '../../src/lib/db/client';
import { getAllDriverSeasonCarNumbers } from '../../src/lib/db/drivers';
import { deepFreeze, RequestMemo } from '../../src/lib/requestMemo';
import {
  EMPTY_SEASON_NUMBER_BOOK,
  loadSeasonNumberBook,
  loadSeasonNumberBookFor,
  roundParticipantIds,
  seasonNumberBook,
  shownCarNumber,
  shownCarNumberText,
  withSeasonNumber,
  withSeasonNumbers,
  withSeasonNumbersById,
  type SeasonNumberBook,
} from '../../src/lib/seasonCarNumbers';

// A has #7 in s16 (finished) and is #12 now; B is #30 with no rows; C has a stale s14 row.
const a = { id: 'a', name: 'Ann', car_number: 12 };
const b = { id: 'b', name: 'Ben', car_number: 30 };
const c = { id: 'c', name: 'Cat', car_number: 44 };
const rows = [
  { driver_id: 'a', season_id: 's16', car_number: 7 },
  { driver_id: 'a', season_id: 's18', car_number: 21 },
  { driver_id: 'c', season_id: 's14', car_number: 5 },
];
const book: SeasonNumberBook = new Map([
  ['a:s16', { car_number: 7 }],
  ['a:s18', { car_number: 21 }],
  ['c:s14', { car_number: 5 }],
]);

function stubFetch(body: unknown = rows, status = 200) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    calls.push(new URL(String(input)).pathname.split('/rest/v1/')[1]);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  return calls;
}

function env(memo?: RequestMemo): SupabaseEnv {
  return { url: 'https://db.example.test', anonKey: 'anon', memo };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getAllDriverSeasonCarNumbers (BR4.1, NFR2)', () => {
  it('makes one request however many loaders ask in one request', async () => {
    const calls = stubFetch();
    const e = env(new RequestMemo(false));
    const [first, second] = await Promise.all([
      getAllDriverSeasonCarNumbers(e),
      getAllDriverSeasonCarNumbers(e),
    ]);
    await loadSeasonNumberBook(e);
    expect(calls).toEqual(['driver_season_car_numbers']);
    expect(first).toEqual(rows);
    expect(second).toBe(first);
  });

  it('still reads straight through without a memo carrier', async () => {
    const calls = stubFetch();
    await getAllDriverSeasonCarNumbers(env());
    await getAllDriverSeasonCarNumbers(env());
    expect(calls).toHaveLength(2);
  });
});

describe('loadSeasonNumberBook (BR4.2, NFR3)', () => {
  it('keys each saved number by driver and season', async () => {
    stubFetch();
    expect(await loadSeasonNumberBook(env())).toEqual(book);
  });

  it('logs and returns an empty book when the read fails', async () => {
    stubFetch('boom', 500);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await loadSeasonNumberBook(env());
    expect(result.size).toBe(0);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    // Primary numbers follow from the empty book.
    expect(shownCarNumber(a, 's16', result, true)).toBe(12);
  });

  it('reads nothing for a round with no season (BR1.4, FR1.5)', async () => {
    const calls = stubFetch();
    expect(await loadSeasonNumberBookFor(env(), null)).toBe(EMPTY_SEASON_NUMBER_BOOK);
    expect(calls).toHaveLength(0);
  });
});

describe('shownCarNumber (BR1.1 to BR1.3, FR1)', () => {
  it('gives a participant their saved number for the season (FR1.1: #7 in s16, #12 now)', () => {
    expect(shownCarNumber(a, 's16', book, true)).toBe(7);
  });

  it('gives a participant without a saved number their primary number (FR1.1: #30)', () => {
    expect(shownCarNumber(b, 's16', book, true)).toBe(30);
  });

  it('ignores a saved number for a driver the page does not know took part (FR1.4, stale row)', () => {
    expect(shownCarNumber(c, 's14', book, false)).toBe(44);
    expect(shownCarNumber(a, 's16', book, false)).toBe(12);
  });

  it('gives the primary number when there is no season (FR1.5)', () => {
    expect(shownCarNumber(a, null, book, true)).toBe(12);
    expect(shownCarNumber(a, undefined, book, true)).toBe(12);
  });

  it('gives no number to a driver with no primary and no saved number', () => {
    expect(shownCarNumber({ id: 'd', car_number: null }, 's16', book, true)).toBeNull();
    expect(shownCarNumber({ id: 'd', car_number: null }, 's16', book, false)).toBeNull();
  });

  it('applies a current-season saved number to a participant (FR1.3)', () => {
    expect(shownCarNumber(a, 's18', book, true)).toBe(21);
  });
});

describe('swap helpers (FR1.6, BR1.5)', () => {
  it('returns copies with the shown number, keeps ids and leaves frozen input untouched', () => {
    const input = deepFreeze([{ ...a }, { ...b }, { ...c }]);
    const out = withSeasonNumbers(input, 's16', book, new Set(['a', 'b']));
    expect(out.map((d) => [d.id, d.car_number])).toEqual([
      ['a', 7],
      ['b', 30],
      ['c', 44],
    ]);
    expect(input[0].car_number).toBe(12);
    expect(out[0]).not.toBe(input[0]);
    expect(out[0].name).toBe('Ann');
    // Unchanged drivers are passed through as they are.
    expect(out[1]).toBe(input[1]);
  });

  it('swaps one record and a map the same way', () => {
    expect(withSeasonNumber(a, 's16', book, true)).toEqual({
      ...a,
      car_number: 7,
      car_number_text: '7',
    });
    expect(withSeasonNumber(a, 's16', book, false)).toBe(a);
    const byId = withSeasonNumbersById(
      new Map([
        ['a', a],
        ['c', c],
      ]),
      's14',
      book,
      new Set(['c']),
    );
    expect(byId.get('a')).toBe(a);
    expect(byId.get('c')?.car_number).toBe(5);
  });
});

describe('numbers as typed (driver-profile-redesign FR2.5, BR2.4, BR2.5, BR3.1)', () => {
  const ann = { ...a, car_number: 4, car_number_text: '04' };
  const typed = seasonNumberBook([
    { driver_id: 'a', season_id: 's16', car_number: 7, car_number_text: '007' },
    { driver_id: 'a', season_id: 's17', car_number: 4, car_number_text: '4' },
  ]);

  it("shows the season's own form, else the driver's, for a driver who took part", () => {
    expect(shownCarNumberText(ann, 's16', typed, true)).toBe('007');
    expect(shownCarNumberText(ann, 's18', typed, true)).toBe('04');
    expect(shownCarNumberText(ann, 's16', typed, false)).toBe('04');
    expect(shownCarNumberText(ann, null, typed, true)).toBe('04');
  });

  it('swaps the form even when only the zeroes differ, and the number with it otherwise', () => {
    expect(withSeasonNumber(ann, 's17', typed, true)).toEqual({ ...ann, car_number_text: '4' });
    expect(withSeasonNumber(ann, 's16', typed, true)).toEqual({
      ...ann,
      car_number: 7,
      car_number_text: '007',
    });
    expect(withSeasonNumber(ann, 's18', typed, true)).toBe(ann);
  });

  it("never pairs a season's number with the driver's own form when the season's is missing", () => {
    const old = seasonNumberBook([{ driver_id: 'a', season_id: 's16', car_number: 7 }]);
    expect(withSeasonNumber(ann, 's16', old, true)).toMatchObject({ car_number: 7, car_number_text: '7' });
  });
});

describe('roundParticipantIds (BR2.1)', () => {
  it('counts score rows and rostered raw result rows, and no one else', () => {
    const drivers = [
      { id: 'a', iracing_cust_id: 101 },
      { id: 'b', iracing_cust_id: 102 },
      { id: 'c', iracing_cust_id: null },
      { id: 'd', iracing_cust_id: 104 },
    ];
    expect(roundParticipantIds(['a'], [102, 999], drivers)).toEqual(new Set(['a', 'b']));
  });
});
