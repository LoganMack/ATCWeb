/**
 * The driver search box (src/scripts/driverCombobox.ts; poll voting FR6.3, NFR6): filtering by name and number,
 * the keyboard (arrows, Enter, Escape), mouse picks, and the hidden input that carries the picked id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom, type FakeDocument, type FakeElement } from './fakeDom';
import { hasUnpickedText, initDriverCombobox, matchesDriver } from '../../src/scripts/driverCombobox';

const DRIVERS = [
  { id: 'd1', number: 7, name: 'Max Racer' },
  { id: 'd2', number: 17, name: 'Ana Lima' },
  { id: 'd3', number: null, name: 'Max Power' },
];

let doc: FakeDocument;

function build(value = '') {
  const root = doc.createElement('div');
  root.setAttribute('data-driver-combobox', '');
  const input = doc.createElement('input');
  input.setAttribute('data-combobox-input', '');
  input.setAttribute('aria-expanded', 'false');
  const hidden = doc.createElement('input');
  hidden.setAttribute('data-combobox-value', '');
  hidden.value = value;
  const list = doc.createElement('ul');
  list.setAttribute('data-combobox-list', '');
  list.hidden = true;
  for (const [i, d] of DRIVERS.entries()) {
    const li = doc.createElement('li');
    li.setAttribute('id', `q-opt-${i}`);
    li.setAttribute('data-combobox-option', '');
    li.setAttribute('data-driver-id', d.id);
    const label = d.number != null ? `#${d.number} ${d.name}` : d.name;
    li.setAttribute('data-label', label);
    li.setAttribute('data-search', `${d.number ?? ''} ${d.name}`.trim().toLowerCase());
    li.textContent = label;
    list.append(li);
  }
  const empty = doc.createElement('p');
  empty.setAttribute('data-combobox-empty', '');
  empty.hidden = true;
  if (value) input.value = DRIVERS.find((d) => d.id === value) ? '#7 Max Racer' : '';
  root.append(input, hidden, list, empty);
  doc.body.append(root);
  initDriverCombobox(root as never);
  const options = list.querySelectorAll('[data-combobox-option]');
  return { root, input, hidden, list, empty, options };
}

const type = (input: FakeElement, text: string) => {
  input.value = text;
  input.dispatch('input');
};
const key = (input: FakeElement, name: string) => input.dispatch('keydown', { key: name });
const shownIds = (options: FakeElement[]) => options.filter((o) => !o.hidden).map((o) => o.dataset.driverId);

beforeEach(() => {
  doc = installFakeDom();
});
afterEach(() => vi.unstubAllGlobals());

describe('matchesDriver', () => {
  it('matches every typed word against the number and name, ignoring case and a #', () => {
    expect(matchesDriver('7 max racer', 'max')).toBe(true);
    expect(matchesDriver('7 max racer', '#7')).toBe(true);
    expect(matchesDriver('7 max racer', 'RACER max')).toBe(true);
    expect(matchesDriver('7 max racer', 'max lima')).toBe(false);
    expect(matchesDriver('7 max racer', '')).toBe(true);
  });

  it('finds a number typed in any form', () => {
    expect(matchesDriver('04 max racer', '4 max')).toBe(true);
    expect(matchesDriver('4 max racer', '#04')).toBe(true);
    expect(matchesDriver('4 max racer', '05')).toBe(false);
  });
});

describe('the driver combobox', () => {
  it('filters by name or number as you type, clearing the pick until one is chosen', () => {
    const { input, hidden, list, options } = build('d1');
    type(input, 'max');
    expect(hidden.value).toBe('');
    expect(list.hidden).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(shownIds(options)).toEqual(['d1', 'd3']);
    type(input, '17');
    expect(shownIds(options)).toEqual(['d2']);
  });

  it('says when nothing matches and keeps the list closed', () => {
    const { input, list, empty } = build();
    type(input, 'zzz');
    expect(list.hidden).toBe(true);
    expect(empty.hidden).toBe(false);
  });

  it('moves with the arrow keys, wraps around, and picks with Enter', () => {
    const { input, hidden, list, options } = build();
    type(input, 'max');
    key(input, 'ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe('q-opt-0');
    key(input, 'ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe('q-opt-2');
    expect(options[2].getAttribute('aria-selected')).toBe('true');
    key(input, 'ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe('q-opt-0');
    key(input, 'ArrowUp');
    const enter = input.dispatch('keydown', { key: 'Enter' });
    expect(enter.defaultPrevented).toBe(true);
    expect(hidden.value).toBe('d3');
    expect(input.value).toBe('Max Power');
    expect(list.hidden).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('lets Enter submit the form when the list is closed', () => {
    const { input } = build();
    expect(input.dispatch('keydown', { key: 'Enter' }).defaultPrevented).toBe(false);
  });

  it('picks a driver with the mouse', () => {
    const { input, hidden, options } = build();
    type(input, 'ana');
    options[1].dispatch('click');
    expect(hidden.value).toBe('d2');
    expect(input.value).toBe('#17 Ana Lima');
    expect(doc.activeElement).toBe(input);
  });

  it('puts back the last pick on Escape', () => {
    const { input, hidden, list } = build();
    type(input, 'ana');
    key(input, 'ArrowDown');
    key(input, 'Enter');
    type(input, 'max');
    expect(hidden.value).toBe('');
    key(input, 'Escape');
    expect(input.value).toBe('#17 Ana Lima');
    expect(hidden.value).toBe('d2');
    expect(list.hidden).toBe(true);
  });

  it('reports typed text with no pick, which the vote form stops before sending', () => {
    const { root, input } = build();
    expect(hasUnpickedText(root as never)).toBe(false);
    type(input, 'max');
    expect(hasUnpickedText(root as never)).toBe(true);
    key(input, 'ArrowDown');
    key(input, 'Enter');
    expect(hasUnpickedText(root as never)).toBe(false);
    type(input, '');
    expect(hasUnpickedText(root as never)).toBe(false);
  });

  it('binds once', () => {
    const { root, input, options } = build();
    initDriverCombobox(root as never);
    type(input, 'ana');
    options[1].dispatch('click');
    expect(root.dataset.comboboxInit).toBe('true');
  });
});
