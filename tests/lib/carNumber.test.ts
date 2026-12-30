/**
 * Driver numbers as typed (driver-profile-redesign FR1, FR2, FR3): reading a typed number, the text to show, and
 * matching every form of one number.
 */
import { describe, expect, it } from 'vitest';
import {
  carNumberLabel,
  carNumberStartsWith,
  carNumberText,
  matchesDriverSearch,
  parseCarNumber,
  sameCarNumber,
  withCarNumber,
} from '../../src/lib/carNumber';

describe('parseCarNumber (BR1.1)', () => {
  it('keeps the zeroes typed beside the whole number', () => {
    expect(parseCarNumber(' 04 ')).toEqual({ number: 4, text: '04' });
    expect(parseCarNumber('004')).toEqual({ number: 4, text: '004' });
    expect(parseCarNumber('00')).toEqual({ number: 0, text: '00' });
    expect(parseCarNumber('999')).toEqual({ number: 999, text: '999' });
  });

  it.each(['', ' ', '0004', '1000', '-4', '+4', '4.0', '4e1', '4a', '٤', null, undefined, 4])(
    'refuses %j',
    (raw) => expect(parseCarNumber(raw)).toBeNull(),
  );
});

describe('the number shown (BR3.1, BR3.2)', () => {
  it('shows the form saved, or the plain number when it is missing', () => {
    expect(carNumberText({ car_number: 4, car_number_text: '04' })).toBe('04');
    expect(carNumberText({ car_number: 4, car_number_text: null })).toBe('4');
    expect(carNumberText({ car_number: 4 })).toBe('4');
  });

  it('counts 0 in any form as a number, and only an empty value as none', () => {
    expect(carNumberLabel({ car_number: 0, car_number_text: '00' })).toBe('#00');
    expect(carNumberLabel({ car_number: 0 })).toBe('#0');
    for (const none of [null, undefined, {}, { car_number: null, car_number_text: '04' }])
      expect(carNumberLabel(none)).toBeNull();
  });

  it('puts the number before a name, or gives the name alone', () => {
    expect(withCarNumber({ car_number: 4, car_number_text: '04' }, 'Max')).toBe('#04 Max');
    expect(withCarNumber({ car_number: null }, 'Max')).toBe('Max');
  });
});

describe('matching (BR2.1, BR2.6)', () => {
  it('reads digits as numbers and anything else as text', () => {
    expect(sameCarNumber('04', ' 4 ')).toBe(true);
    expect(sameCarNumber('004', '04')).toBe(true);
    expect(sameCarNumber('4', '40')).toBe(false);
    expect(sameCarNumber('4a', '04a')).toBe(false);
    expect(sameCarNumber('', '0')).toBe(false);
  });

  it('finds a shown number by its start, with or without the zeroes', () => {
    for (const digits of ['1', '01', '012', '0', '12']) expect(carNumberStartsWith('012', digits)).toBe(true);
    expect(carNumberStartsWith('012', '2')).toBe(false);
    expect(carNumberStartsWith('', '0')).toBe(false);
  });

  it('finds a driver in a list by text, or by any form of their number', () => {
    expect(matchesDriverSearch('#04 max racer', 'racer')).toBe(true);
    expect(matchesDriverSearch('#4 max racer', '#004')).toBe(true);
    expect(matchesDriverSearch('#04 max racer', '05')).toBe(false);
    expect(matchesDriverSearch('max racer', '4')).toBe(false);
  });
});
