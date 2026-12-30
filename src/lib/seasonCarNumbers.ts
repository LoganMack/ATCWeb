/**
 * The car number a page shows for a driver in one season (BR1.1 to BR4.3). Pages about one round or one season
 * swap their driver records through these helpers once, before building rows, labels, sorts and search text;
 * career-wide pages and admin screens never call them and keep the primary number (BR3.1).
 */
import type { SupabaseEnv } from './db/client';
import { getAllDriverSeasonCarNumbers } from './db/drivers';
import { participationKey, resolveSeasonCarNumber } from './admin/driverSeasonEdit';
import { carNumberText, type NumberedCar } from './carNumber';

/** A saved season number, with its form as typed. */
export interface SeasonNumber {
  car_number: number;
  car_number_text?: string;
}

/** participationKey(driverId, seasonId) -> the saved number for that season. */
export type SeasonNumberBook = ReadonlyMap<string, SeasonNumber>;

/** No saved numbers: every driver shows their primary number. */
export const EMPTY_SEASON_NUMBER_BOOK: SeasonNumberBook = new Map();

interface NumberedDriver {
  id: string;
  car_number: number | null;
  car_number_text?: string | null;
}

/** The book from the table's rows. */
export function seasonNumberBook(
  rows: readonly (SeasonNumber & { driver_id: string; season_id: string })[],
): SeasonNumberBook {
  return new Map(
    rows.map(({ driver_id, season_id, car_number, car_number_text }) => [
      participationKey(driver_id, season_id),
      { car_number, car_number_text },
    ]),
  );
}

/**
 * Every saved season number, from the request's one memoized whole-table read (BR4.1). A failed read is
 * logged and gives an empty book, so the page shows primary numbers and still renders (BR4.2).
 */
export async function loadSeasonNumberBook(env: SupabaseEnv): Promise<SeasonNumberBook> {
  try {
    return seasonNumberBook(await getAllDriverSeasonCarNumbers(env));
  } catch (err) {
    console.error(
      'Failed to load season car numbers; showing primary numbers:',
      err instanceof Error ? err.message : err,
    );
    return EMPTY_SEASON_NUMBER_BOOK;
  }
}

/** The book for one season, or the empty book without a read when there is no season (BR1.4). */
export function loadSeasonNumberBookFor(env: SupabaseEnv, seasonId: string | null | undefined) {
  return seasonId ? loadSeasonNumberBook(env) : Promise.resolve(EMPTY_SEASON_NUMBER_BOOK);
}

/**
 * The number to show for a driver in a season (BR1.1 to BR1.3). Only a driver the page knows took part goes
 * through the shared resolver, with an eligibility holding just that driver and season and no current season,
 * so its "ineligible means no number" and "the current season always applies" branches never reach a page.
 */
export function shownCarNumber(
  driver: NumberedDriver,
  seasonId: string | null | undefined,
  book: SeasonNumberBook,
  tookPart: boolean,
): number | null {
  if (!seasonId || !tookPart) return driver.car_number ?? null;
  const key = participationKey(driver.id, seasonId);
  return resolveSeasonCarNumber(driver, seasonId, book.get(key)?.car_number, {
    currentSeasonId: null,
    participants: new Set([key]),
  });
}

/** shownCarNumber as typed: the season's own form when it has a saved number, else the driver's (BR3.1). */
export function shownCarNumberText(
  driver: NumberedDriver,
  seasonId: string | null | undefined,
  book: SeasonNumberBook,
  tookPart: boolean,
): string | null {
  const saved: NumberedCar | undefined =
    seasonId && tookPart ? book.get(participationKey(driver.id, seasonId)) : undefined;
  return carNumberText(saved ?? driver);
}

/** A copy of the driver showing their number for the season, or the same object when it does not change. */
export function withSeasonNumber<D extends NumberedDriver>(
  driver: D,
  seasonId: string | null | undefined,
  book: SeasonNumberBook,
  tookPart: boolean,
): D {
  const text = shownCarNumberText(driver, seasonId, book, tookPart);
  if (text === carNumberText(driver)) return driver;
  return { ...driver, car_number: shownCarNumber(driver, seasonId, book, tookPart), car_number_text: text };
}

/** withSeasonNumber over a list; a driver takes part when their id is in `participantIds`. Never mutates. */
export function withSeasonNumbers<D extends NumberedDriver>(
  drivers: readonly D[],
  seasonId: string | null | undefined,
  book: SeasonNumberBook,
  participantIds: ReadonlySet<string>,
): D[] {
  return drivers.map((d) => withSeasonNumber(d, seasonId, book, participantIds.has(d.id)));
}

/** withSeasonNumbers over a driver map keyed by id; returns a new map. */
export function withSeasonNumbersById<D extends NumberedDriver>(
  driverById: ReadonlyMap<string, D>,
  seasonId: string | null | undefined,
  book: SeasonNumberBook,
  participantIds: ReadonlySet<string>,
): Map<string, D> {
  const out = new Map<string, D>();
  for (const [id, d] of driverById)
    out.set(id, withSeasonNumber(d, seasonId, book, participantIds.has(d.id)));
  return out;
}

/**
 * Rows that tie their driver to the season, such as standings rows (BR2.1): every row's driver took part, so
 * each shows their number for it. Returns copies of changed rows only.
 */
export function withSeasonNumbersOnRows<R extends { driver: NumberedDriver }>(
  rows: readonly R[],
  seasonId: string | null | undefined,
  book: SeasonNumberBook,
): R[] {
  return rows.map((row) => {
    const driver = withSeasonNumber(row.driver, seasonId, book, true);
    return driver === row.driver ? row : { ...row, driver };
  });
}

/** Champion cards (FR3.2): each card's champion shows their number for that card's season. */
export function withChampionSeasonNumbers<
  E extends { season: { id: string }; standing: { driver: NumberedDriver } },
>(entries: readonly E[], book: SeasonNumberBook): E[] {
  return entries.map((entry) => {
    const [standing] = withSeasonNumbersOnRows([entry.standing], entry.season.id, book);
    return standing === entry.standing ? entry : { ...entry, standing };
  });
}

/**
 * A round's participants (BR2.1): drivers with a score row in it, plus rostered drivers whose customer id has
 * a raw result row (a driver who raced but was not scored still took part).
 */
export function roundParticipantIds(
  scoreDriverIds: Iterable<string>,
  rawCustIds: Iterable<number>,
  drivers: readonly { id: string; iracing_cust_id: number | null }[],
): Set<string> {
  const ids = new Set(scoreDriverIds);
  const raced = new Set(rawCustIds);
  for (const d of drivers) if (d.iracing_cust_id != null && raced.has(d.iracing_cust_id)) ids.add(d.id);
  return ids;
}
