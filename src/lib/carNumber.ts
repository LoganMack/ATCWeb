/**
 * Driver numbers as typed: 04 shows as 04, while 4, 04 and 004 are one number. `car_number` decides who holds a
 * number, sorting and matching; `car_number_text` is only what is shown. No imports, so browser scripts can use it.
 */

/** A number as the database rows carry it. */
export interface NumberedCar {
  car_number?: number | null;
  car_number_text?: string | null;
}

/** A typed number: the whole number it reads as, and the text exactly as typed. */
export interface CarNumber {
  number: number;
  text: string;
}

/** The typed number, or null unless the trimmed text is 1 to 3 digits. */
export function parseCarNumber(raw: unknown): CarNumber | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  return /^\d{1,3}$/.test(text) ? { number: Number(text), text } : null;
}

/** The number to show, as typed; the plain number when the text is missing; null for no number. */
export function carNumberText(car: NumberedCar | null | undefined): string | null {
  if (car?.car_number === null || car?.car_number === undefined) return null;
  return car.car_number_text || String(car.car_number);
}

/** "#04", or null for no number. */
export function carNumberLabel(car: NumberedCar | null | undefined): string | null {
  const text = carNumberText(car);
  return text === null ? null : `#${text}`;
}

/** "#04 Max Racer", or the name alone when there is no number. */
export function withCarNumber(car: NumberedCar | null | undefined, name: string): string {
  const label = carNumberLabel(car);
  return label === null ? name : `${label} ${name}`;
}

/** Whether two car numbers as text are one number: digits compare as numbers, anything else as text. */
export function sameCarNumber(a: string, b: string): boolean {
  const [x, y] = [a.trim(), b.trim()];
  return /^\d+$/.test(x) && /^\d+$/.test(y) ? Number(x) === Number(y) : x === y;
}

/** Whether typed digits find a shown number: they start it, with or without its zeroes, or read as it. */
export function carNumberStartsWith(shown: string, digits: string): boolean {
  if (shown === '') return false;
  return shown.startsWith(digits) || String(Number(shown)).startsWith(digits) || sameCarNumber(shown, digits);
}

/** Whether search text such as "#04 max racer" holds the term, or its number reads as the digits typed. */
export function matchesDriverSearch(searchText: string, term: string): boolean {
  if (searchText.includes(term)) return true;
  const typed = /^#?(\d+)$/.exec(term);
  const shown = /#(\d+)/.exec(searchText);
  return !!typed && !!shown && sameCarNumber(typed[1], shown[1]);
}
