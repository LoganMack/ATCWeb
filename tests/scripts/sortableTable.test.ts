/**
 * The shared sorter's comparison (src/scripts/sortable-table.ts; BR2.3): cells marked data-sort-missing stay
 * after every other row in both directions, and tables without the mark sort as before.
 */
import { describe, expect, it } from 'vitest';
import { compareSortEntries, sortWithinSections, type SortEntry } from '../../src/scripts/sortable-table';

const present = (value: string | number): SortEntry => ({ value, missing: false });
const missing = (label: string): SortEntry => ({ value: label, missing: true });

function sorted(entries: SortEntry[], dir: number): (string | number)[] {
  return [...entries].sort((a, b) => compareSortEntries(a, b, dir)).map((e) => e.value);
}

describe('compareSortEntries', () => {
  const rows = [present(3), missing('a'), present(1), missing('b'), present(2)];

  it('puts missing rows last when sorting ascending', () => {
    expect(sorted(rows, 1)).toEqual([1, 2, 3, 'a', 'b']);
  });

  it('keeps missing rows last when sorting descending', () => {
    expect(sorted(rows, -1)).toEqual([3, 2, 1, 'a', 'b']);
  });

  it('keeps two missing rows in their current order either way', () => {
    expect(compareSortEntries(missing('x'), missing('y'), 1)).toBe(0);
    expect(compareSortEntries(missing('x'), missing('y'), -1)).toBe(0);
  });

  it('sorts unmarked values exactly as before, empty values included', () => {
    const plain = [present(''), present(10), present(2)];
    expect(sorted(plain, 1)).toEqual(['', 2, 10]);
    expect(sorted(plain, -1)).toEqual([10, 2, '']);
  });

  // History > Incidents (pace-numbers-awards FR2, BR2.1-BR2.3): Season and Involved carry numeric sort values.
  it('sorts the Season column by season number, so ATC9 comes before ATC10 (FR2.2)', () => {
    const seasons = [
      { label: 'ATC10', entry: present(10) },
      { label: 'ATC9', entry: present(9) },
      { label: '—', entry: present(-1) },
      { label: 'ATC2', entry: present(2) },
    ];
    const asc = [...seasons].sort((a, b) => compareSortEntries(a.entry, b.entry, 1)).map((s) => s.label);
    expect(asc).toEqual(['—', 'ATC2', 'ATC9', 'ATC10']);
    const desc = [...seasons].sort((a, b) => compareSortEntries(a.entry, b.entry, -1)).map((s) => s.label);
    expect(desc).toEqual(['ATC10', 'ATC9', 'ATC2', '—']);
  });

  it('sorts the Involved column by the number of cars, not the cell text (FR2.1)', () => {
    // As text, "#12, #44" would come before "#3"; by count, one car comes before two and three.
    const involved = [
      { text: '#12, #44', entry: present(2) },
      { text: '#3', entry: present(1) },
      { text: '—', entry: present(0) },
      { text: '#7, #8, #9', entry: present(3) },
    ];
    const asc = [...involved].sort((a, b) => compareSortEntries(a.entry, b.entry, 1)).map((i) => i.text);
    expect(asc).toEqual(['—', '#3', '#12, #44', '#7, #8, #9']);
  });

  it('keeps tied rows in their default (newest-first) order both ways (FR2.3)', () => {
    const rows = [
      { id: 'newest', entry: present(2) },
      { id: 'other', entry: present(1) },
      { id: 'older', entry: present(2) },
      { id: 'oldest', entry: present(2) },
    ];
    const ids = (dir: number) =>
      [...rows].sort((a, b) => compareSortEntries(a.entry, b.entry, dir)).map((r) => r.id);
    expect(ids(1)).toEqual(['other', 'newest', 'older', 'oldest']);
    expect(ids(-1)).toEqual(['newest', 'older', 'oldest', 'other']);
  });

  it('compares text values alphabetically', () => {
    expect(sorted([present('gamma'), present('alpha'), present('delta')], 1)).toEqual([
      'alpha',
      'delta',
      'gamma',
    ]);
  });
});

// Pace Analysis (pace-numbers-awards C6): the "Too few races" divider is a fixed row between two sections.
describe('sortWithinSections', () => {
  type Row = { id: string; entry: SortEntry; fixed?: boolean };
  const row = (id: string, value: number | null): Row => ({
    id,
    entry: value === null ? missing(id) : present(value),
  });
  const divider: Row = { id: '--', entry: present(0), fixed: true };
  const rows = [row('a', 99), row('b', 98.5), row('c', null), divider, row('d', 97), row('e', null), row('f', 99.5)];
  const ids = (dir: number) =>
    sortWithinSections(
      rows,
      (r) => r.fixed === true,
      (a, b) => compareSortEntries(a.entry, b.entry, dir),
    ).map((r) => r.id);

  it('keeps the divider between the sections and sorts each section on its own', () => {
    expect(ids(1)).toEqual(['b', 'a', 'c', '--', 'd', 'f', 'e']);
    expect(ids(-1)).toEqual(['a', 'b', 'c', '--', 'f', 'd', 'e']);
  });

  it('keeps missing values last within each section both ways', () => {
    for (const dir of [1, -1]) {
      const order = ids(dir);
      expect(order.indexOf('c'), String(dir)).toBe(order.indexOf('--') - 1);
      expect(order.at(-1), String(dir)).toBe('e');
    }
  });

  it('is a plain sort when there is no fixed row, and keeps a divider at the top in place', () => {
    const plain = [row('x', 2), row('y', 1)];
    expect(sortWithinSections(plain, () => false, (a, b) => compareSortEntries(a.entry, b.entry, 1)).map((r) => r.id)).toEqual(['y', 'x']);
    const top = [divider, row('x', 2), row('y', 1)];
    expect(
      sortWithinSections(top, (r) => r.fixed === true, (a, b) => compareSortEntries(a.entry, b.entry, 1)).map((r) => r.id),
    ).toEqual(['--', 'y', 'x']);
  });
});
