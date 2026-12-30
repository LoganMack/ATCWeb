// @vitest-environment happy-dom
/**
 * The admin driver editor's page script (BR4.4, BR4.5, FR3.2): the probation pair follows the tick (today
 * filled in the site time zone, an existing date kept, untick clears and disables), a pair stored half set
 * stays editable, and Reset disables and dims its row.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  bindProbationPair,
  bindSeasonReset,
  numberHint,
  todayInSiteZone,
} from '../../src/scripts/adminDriverEdit';

function pair(checked: boolean, value: string) {
  document.body.innerHTML = `<input type="checkbox" id="c" ${checked ? 'checked' : ''} /><input type="date" id="d" value="${value}" />`;
  return {
    checkbox: document.getElementById('c') as HTMLInputElement,
    date: document.getElementById('d') as HTMLInputElement,
  };
}

function toggle(checkbox: HTMLInputElement, checked: boolean) {
  checkbox.checked = checked;
  checkbox.dispatchEvent(new Event('change'));
}

describe('probation pair', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('disables the date while unticked, and fills today when ticked', () => {
    const { checkbox, date } = pair(false, '');
    bindProbationPair(checkbox, date, false, () => '2026-12-09');
    expect(date.disabled).toBe(true);
    toggle(checkbox, true);
    expect(date.disabled).toBe(false);
    expect(date.value).toBe('2026-12-09');
  });

  it('keeps a date already typed when ticked', () => {
    const { checkbox, date } = pair(false, '2026-11-01');
    bindProbationPair(checkbox, date, true, () => '2026-12-09');
    toggle(checkbox, true);
    expect(date.value).toBe('2026-11-01');
  });

  it('clears and disables the date when unticked', () => {
    const { checkbox, date } = pair(true, '2026-11-01');
    bindProbationPair(checkbox, date, false);
    expect(date.disabled).toBe(false);
    toggle(checkbox, false);
    expect(date.value).toBe('');
    expect(date.disabled).toBe(true);
  });

  it('leaves a half-set pair editable until it is fixed (BR4.5)', () => {
    const { checkbox, date } = pair(false, '2026-11-01');
    bindProbationPair(checkbox, date, true);
    expect(date.disabled).toBe(false);
    expect(date.value).toBe('2026-11-01');
  });

  it('works out today in the league time zone, not UTC', () => {
    // 03:00 UTC on 10 December is still 9 December in New York.
    expect(todayInSiteZone(new Date('2026-12-10T03:00:00Z'))).toBe('2026-12-09');
  });
});

describe('season rows', () => {
  it('Reset disables and dims the row input, and unticking restores it', () => {
    document.body.innerHTML = `
      <li data-season-row>
        <span data-season-input><input type="number" name="number_s1" value="14" /></span>
        <input type="checkbox" name="reset_s1" data-season-reset />
      </li>`;
    const row = document.querySelector('[data-season-row]') as HTMLElement;
    bindSeasonReset(row);
    const reset = row.querySelector('[data-season-reset]') as HTMLInputElement;
    const input = row.querySelector('input[type="number"]') as HTMLInputElement;
    const wrap = row.querySelector('[data-season-input]') as HTMLElement;

    toggle(reset, true);
    expect(input.disabled).toBe(true);
    expect(wrap.classList.contains('opacity-50')).toBe(true);
    toggle(reset, false);
    expect(input.disabled).toBe(false);
    expect(wrap.classList.contains('opacity-50')).toBe(false);
  });
});

describe('car number hint', () => {
  const lookup = [
    { car_number: 7, name: 'Ann', driver_statuses: { name: 'Active' } },
    { car_number: 9, name: 'Bob', driver_statuses: { name: 'Inactive' } },
  ];

  it('says who holds a number, gold for an Inactive holder, and Available otherwise', () => {
    expect(numberHint('7', lookup)).toEqual({
      text: '#7 is in use by Ann (Active).',
      className: 'text-xs text-brand-pink',
    });
    expect(numberHint('9', lookup).className).toBe('text-xs text-brand-gold');
    expect(numberHint('3', lookup).text).toBe('Available.');
    expect(numberHint(' ', lookup).text).toBe('');
  });

  it('finds the holder of any form, repeats the number as typed, and refuses what cannot be saved', () => {
    expect(numberHint('07', lookup).text).toBe('#07 is in use by Ann (Active).');
    for (const bad of ['1000', '-1', '1.5'])
      expect(numberHint(bad, lookup).text, bad).toBe('Enter a number from 0 to 999.');
  });
});
