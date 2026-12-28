/**
 * Edit Results' browser checks (results-edit, US9.1; finishing positions FR1.1, FR1.3): which values are
 * valid, which driver is named first, and which rows count as changed (only those are posted).
 */
import { describe, expect, it } from 'vitest';
import {
  changedIncidentEntries,
  changedPositionEntries,
  findInvalidIncidents,
  findInvalidPositions,
  isValidIncidentValue,
  isValidPositionValue,
} from '../../src/scripts/editIncidents';

const entry = (value: string, current: string, driverName = 'Driver') => ({ value, current, driverName });

describe('isValidIncidentValue', () => {
  it('accepts whole numbers from 0 to 999', () => {
    for (const value of ['0', '7', ' 12 ', '999', '007'])
      expect(isValidIncidentValue(value), value).toBe(true);
  });

  it('refuses blanks, decimals, negatives, exponents and values over 999', () => {
    for (const value of ['', '  ', '4.5', '5.0', '-1', '1e2', '1000', 'abc'])
      expect(isValidIncidentValue(value), value).toBe(false);
  });
});

describe('findInvalidIncidents', () => {
  it('is null when every value is valid', () => {
    expect(findInvalidIncidents([entry('1', '0', 'A'), entry('0', '2', 'B')])).toBeNull();
  });

  it('names the first invalid driver when several are invalid', () => {
    expect(findInvalidIncidents([entry('1', '0', 'A'), entry('', '2', 'B'), entry('-3', '2', 'C')])).toBe(
      'B',
    );
    expect(findInvalidIncidents([entry('1000', '0', 'Over')])).toBe('Over');
  });
});

describe('changedIncidentEntries', () => {
  it('keeps only rows whose count differs from the page, treating "05" as 5', () => {
    const rows = [entry('4', '4', 'Same'), entry('05', '5', 'Padded'), entry('6', '5', 'Changed')];
    expect(changedIncidentEntries(rows).map((row) => row.driverName)).toEqual(['Changed']);
  });

  it('counts an invalid value as changed so it is checked, and a filled-in missing count too', () => {
    expect(changedIncidentEntries([entry('', '3', 'Blanked')])).toHaveLength(1);
    expect(changedIncidentEntries([entry('2', '', 'Was missing')])).toHaveLength(1);
    expect(changedIncidentEntries([entry('', '', 'Still missing')])).toHaveLength(0);
  });
});

const position = (value: string, current: string, driverName = 'Driver', max = 20) => ({
  value,
  current,
  driverName,
  max,
});

describe('isValidPositionValue (FR1.1)', () => {
  it('accepts whole numbers from 1 to the entrant count', () => {
    for (const value of ['1', ' 7 ', '20', '05']) expect(isValidPositionValue(value, 20), value).toBe(true);
  });

  it('refuses 0, values above the entrant count, blanks, decimals, signs and exponents', () => {
    for (const value of ['0', '21', '', '2.5', '-1', '+3', '1e1', 'abc'])
      expect(isValidPositionValue(value, 20), value).toBe(false);
  });
});

describe('findInvalidPositions (FR1.3)', () => {
  it('is null when every value is valid, and returns the first invalid entry otherwise', () => {
    expect(findInvalidPositions([position('1', '2', 'A'), position('2', '1', 'B')])).toBeNull();
    expect(
      findInvalidPositions([position('3', '2', 'A'), position('0', '1', 'B'), position('99', '4', 'C')])
        ?.driverName,
    ).toBe('B');
  });
});

describe('changedPositionEntries (FR1.1)', () => {
  it('keeps only rows whose position differs from the page, treating "05" as 5', () => {
    const rows = [position('4', '4', 'Same'), position('05', '5', 'Padded'), position('6', '3', 'Moved')];
    expect(changedPositionEntries(rows).map((row) => row.driverName)).toEqual(['Moved']);
  });

  it('counts an invalid value as changed so it is checked', () => {
    expect(changedPositionEntries([position('', '3', 'Blanked')])).toHaveLength(1);
    expect(changedPositionEntries([position('30', '3', 'Too far')])).toHaveLength(1);
  });
});
