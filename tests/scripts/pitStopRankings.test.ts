/** The Pit Stop Rankings rows (FR2.1, FR2.5 to FR2.8, FR4.1). Runs in Node, so nothing binds on import. */
import { describe, expect, it } from 'vitest';
import { LAP_FLAG, type DriverLaps } from '../../src/lib/lapCharts/types';
import type { DriverMeta } from '../../src/scripts/lapData';
import { renderPitRows, stopsShown } from '../../src/scripts/pitStopRankings';

const PIT = LAP_FLAG.pitted;
const driver = (cust_id: number, times: number[], flags: number[]): DriverLaps =>
  ({ cust_id, car_number: String(cust_id), lap_times: times, flags, crossings: [] }) as unknown as DriverLaps;
const person = (cust_id: number, finish: number, extra: Partial<DriverMeta> = {}): DriverMeta => ({
  cust_id,
  name: `Driver ${cust_id}`,
  short: `D. ${cust_id}`,
  className: 'Alpha',
  car: null,
  start: null,
  finish,
  href: `/drivers/${cust_id}`,
  ...extra,
});

const drivers = [
  driver(1, [900000, 1017640, 1297730, 900000, 1000000, 1300000], [0, PIT, PIT, 0, PIT, PIT]),
  driver(2, [900000, 1000000, 1200000], [0, PIT, PIT]),
  driver(3, [900000, 900000], [0, 0]),
];
const meta = new Map([person(1, 1), person(2, 2), person(3, 3)].map((m) => [m.cust_id, m]));
const rowsOf = (html: string) => html.match(/<tr [\s\S]*?<\/tr>/g) ?? [];

describe('stopsShown', () => {
  it('lists every stop in the race, two rows for a two-stop driver', () => {
    expect(stopsShown(drivers, meta, false).map((s) => [s.rank, s.cust_id])).toEqual([
      [1, 2],
      [2, 1],
      [3, 1],
    ]);
  });

  it('ranks from 1 within the class shown', () => {
    const alpha = new Map([[1, person(1, 1)]]);
    expect(stopsShown(drivers, alpha, true).map((s) => [s.rank, s.cust_id])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    // Every class: a driver the page doesn't list still counts.
    expect(stopsShown(drivers, alpha, false)).toHaveLength(3);
  });

  it('gives nothing when nobody stopped', () => {
    expect(renderPitRows(stopsShown([drivers[2]], meta, false), meta)).toBe('');
  });
});

describe('renderPitRows', () => {
  const rows = rowsOf(renderPitRows(stopsShown(drivers, meta, false), meta));

  it('shows the lap, both times and the total', () => {
    expect(rows).toHaveLength(3);
    for (const text of ['>2</td>', '1:41.764', '2:09.773', '3:51.537', 'Lap 2</span>'])
      expect(rows[2]).toContain(text);
  });

  it('prints every rank and colours the top three', () => {
    expect(rows[0]).toMatch(/text-brand-gold">1</);
    expect(rows[1]).toMatch(/text-brand-silver">2</);
    expect(rows[2]).toMatch(/text-brand-bronze">3</);
  });

  it('links a name to the driver’s page, and leaves a hidden driver’s stand-in name as text', () => {
    expect(rows[0]).toContain('<a href="/drivers/2" class="driver-link"');
    const hidden = new Map([
      [2, person(2, 2, { name: 'Hidden Driver', short: 'Hidden Driver', href: null })],
    ]);
    const html = renderPitRows(stopsShown([drivers[1]], hidden, false), hidden);
    expect(html).toContain('Hidden Driver');
    expect(html).not.toContain('<a ');
  });

  it('escapes names, and falls back to the car number without one', () => {
    const odd = new Map([[2, person(2, 2, { name: '<b>X</b>', short: '"X"' })]]);
    const html = renderPitRows(stopsShown([drivers[1]], odd, false), odd);
    expect(html).not.toContain('<b>');
    expect(html).toContain('&#60;b&#62;X');
    expect(renderPitRows(stopsShown([drivers[1]], new Map(), false), new Map())).toContain('#2');
  });
});
