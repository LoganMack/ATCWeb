/**
 * Adjusted incident counts (results-edit, US9.2), moved finishing positions (FR2) and the Edit Results banner
 * (US9.1, FR4).
 */
import { describe, expect, it } from 'vitest';
import {
  INCIDENTS_RESULT_CODES,
  incidentAdjustmentLabel,
  incidentsResultMessage,
  isIncidentsResultCode,
  ordinal,
  positionAdjustmentLabel,
  resultAdjustmentLabel,
} from '../../src/lib/results/incidentAdjustment';

describe('incidentAdjustmentLabel', () => {
  it('names the original and the current count', () => {
    expect(incidentAdjustmentLabel(3, 5)).toBe('Incidents adjusted from 3 to 5.');
    expect(incidentAdjustmentLabel(4, 0)).toBe('Incidents adjusted from 4 to 0.');
  });

  it('is null when the count was never changed or is back to the original', () => {
    expect(incidentAdjustmentLabel(null, 5)).toBeNull();
    expect(incidentAdjustmentLabel(undefined, 5)).toBeNull();
    expect(incidentAdjustmentLabel(5, 5)).toBeNull();
    expect(incidentAdjustmentLabel(3, null)).toBeNull();
  });
});

describe('ordinal (FR2.1)', () => {
  it('uses st, nd, rd and th as English does, including the teens', () => {
    const expected = [
      '1st',
      '2nd',
      '3rd',
      '4th',
      '5th',
      '6th',
      '7th',
      '8th',
      '9th',
      '10th',
      '11th',
      '12th',
      '13th',
      '14th',
      '15th',
      '16th',
      '17th',
      '18th',
      '19th',
      '20th',
      '21st',
      '22nd',
      '23rd',
    ];
    expect(expected.map((_, i) => ordinal(i + 1))).toEqual(expected);
  });

  it('handles the hundreds', () => {
    expect([101, 102, 103, 111, 112, 113, 121].map(ordinal)).toEqual([
      '101st',
      '102nd',
      '103rd',
      '111th',
      '112th',
      '113th',
      '121st',
    ]);
  });
});

describe('positionAdjustmentLabel (FR2.1)', () => {
  it('names the imported and the new position as ordinals', () => {
    expect(positionAdjustmentLabel(3, 5)).toBe('Position adjusted from 3rd to 5th.');
    expect(positionAdjustmentLabel(12, 1)).toBe('Position adjusted from 12th to 1st.');
  });

  it('is null when the driver was never moved', () => {
    expect(positionAdjustmentLabel(null, 5)).toBeNull();
    expect(positionAdjustmentLabel(undefined, 5)).toBeNull();
    expect(positionAdjustmentLabel(4, 4)).toBeNull();
    expect(positionAdjustmentLabel(3, null)).toBeNull();
  });
});

describe('resultAdjustmentLabel (FR2.2)', () => {
  it('puts the position line before the incidents line', () => {
    expect(
      resultAdjustmentLabel({ originalPosition: 3, position: 5, originalIncidents: 2, incidents: 4 }),
    ).toBe('Position adjusted from 3rd to 5th. Incidents adjusted from 2 to 4.');
  });

  it('shows whichever line applies, or null when neither does', () => {
    expect(
      resultAdjustmentLabel({ originalPosition: 2, position: 1, originalIncidents: null, incidents: 4 }),
    ).toBe('Position adjusted from 2nd to 1st.');
    expect(
      resultAdjustmentLabel({ originalPosition: null, position: 6, originalIncidents: 0, incidents: 3 }),
    ).toBe('Incidents adjusted from 0 to 3.');
    expect(resultAdjustmentLabel({ position: 6, incidents: 3 })).toBeNull();
  });
});

describe('incidentsResultMessage', () => {
  it('has a message for every result code', () => {
    for (const code of INCIDENTS_RESULT_CODES) {
      const message = incidentsResultMessage(code, 'Zi Driver');
      expect(message.text.length, code).toBeGreaterThan(0);
    }
  });

  it('reports success and the scoring-issue warning for any result change', () => {
    expect(incidentsResultMessage('saved')).toEqual({ tone: 'success', text: 'Results saved.' });
    expect(incidentsResultMessage('unchanged')).toEqual({ tone: 'success', text: 'No results changed.' });
    expect(incidentsResultMessage('scoring_issue')).toEqual({
      tone: 'warning',
      text: "Results saved, but the round couldn't be scored. Check the round's results and season setup.",
    });
    expect(incidentsResultMessage('save_failed').text).toBe("Results couldn't be saved. Try again.");
  });

  it('names the refused driver when known, and reads naturally without one', () => {
    expect(incidentsResultMessage('invalid_count', 'Zi Driver').text).toContain('for Zi Driver');
    expect(incidentsResultMessage('invalid_count').text).toBe(
      'Invalid incident count. Use a whole number from 0 to 999. Nothing was saved.',
    );
    expect(incidentsResultMessage('not_in_race', 'Zi Driver').text).toMatch(/^Zi Driver is not in this race/);
    expect(incidentsResultMessage('not_in_race').text).toMatch(/^A driver is not in this race/);
    expect(incidentsResultMessage('season_locked').tone).toBe('error');
  });

  it('explains a refused position (FR4)', () => {
    expect(incidentsResultMessage('invalid_position', 'Zi Driver')).toEqual({
      tone: 'error',
      text: 'Invalid position for Zi Driver. Use a whole number from 1 to the number of drivers in the race. Nothing was saved.',
    });
    expect(incidentsResultMessage('position_taken', 'Zi Driver')).toEqual({
      tone: 'error',
      text: 'Another moved driver already holds that position for Zi Driver. Nothing was saved.',
    });
    expect(incidentsResultMessage('position_taken').text).toBe(
      'Another moved driver already holds that position. Nothing was saved.',
    );
  });

  it('accepts only known codes from the URL', () => {
    expect(isIncidentsResultCode('saved')).toBe(true);
    expect(isIncidentsResultCode('position_taken')).toBe(true);
    expect(isIncidentsResultCode('<script>')).toBe(false);
    expect(isIncidentsResultCode(null)).toBe(false);
  });
});
