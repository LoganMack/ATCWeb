/** The Driver Consistency rows, plot, details and hidden table (FR3). Runs in Node, so nothing binds on import. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLapChartText } from '../../src/lib/lapCharts/parse';
import { LAP_FLAG, type DriverLaps } from '../../src/lib/lapCharts/types';
import type { DriverMeta } from '../../src/scripts/lapData';
import {
  consistencyRows,
  renderConsistencySvg,
  renderConsistencyTable,
  renderDetails,
  rowLabel,
  type RowOptions,
} from '../../src/scripts/driverConsistency';

/** Lap 1 is added and never counts. */
const driver = (cust_id: number, seconds: number[], flags: number[] = []): DriverLaps =>
  ({
    cust_id,
    car_number: String(cust_id),
    lap_times: [1200000, ...seconds.map((s) => Math.round(s * 10000))],
    flags: [0, ...seconds.map((_, i) => flags[i] ?? 0)],
    crossings: [],
  }) as unknown as DriverLaps;
const person = (cust_id: number, extra: Partial<DriverMeta> = {}): DriverMeta => ({
  cust_id,
  name: `Driver ${cust_id}`,
  short: `D. ${cust_id}`,
  className: 'Alpha',
  car: null,
  start: null,
  finish: cust_id,
  ...extra,
});
const ALL: RowOptions = { minFinish: 99, leadLapOnly: false, order: 'finish', classView: false };
const drivers = [
  driver(1, [92, 93, 94, 95, 96, 97]),
  driver(2, [95, 95.1, 95.2, 95.3, 95.4, 95.5]),
  driver(3, [90, 91, 92, 93, 94]),
  driver(4, [91, 92]),
];
const meta = new Map(drivers.map((d) => [d.cust_id, person(d.cust_id)]));
const ids = (options: Partial<RowOptions>, m = meta) =>
  consistencyRows(drivers, m, { ...ALL, ...options }).map((r) => r.cust_id);
const dots = (svg: string) => (svg.match(/<circle /g) ?? []).length;
const plot = (list: DriverLaps[], width = 960) =>
  renderConsistencySvg(consistencyRows(list, new Map(), ALL), width);

describe('consistencyRows', () => {
  it('keeps everyone at the start, and filters by Minimum Finish and the lead lap', () => {
    expect(ids({})).toEqual([1, 2, 3, 4]);
    expect(ids({ minFinish: 2 })).toEqual([1, 2]);
    expect(ids({ leadLapOnly: true })).toEqual([1, 2]);
    expect(ids({ minFinish: 0 })).toEqual([]);
  });

  it('orders the rows', () => {
    expect(ids({ order: 'consistent' })).toEqual([2, 3, 1, 4]);
    expect(ids({ order: 'median' })).toEqual([3, 1, 2, 4]);
  });

  it('shows only the class on screen, measured against the overall leader’s laps', () => {
    const delta = new Map([[3, person(3, { finish: 1 })]]);
    expect(ids({ classView: true }, delta)).toEqual([3]);
    expect(ids({ classView: true, leadLapOnly: true }, delta)).toEqual([]);
  });

  it('leaves out a driver with no lap that counts', () => {
    expect(consistencyRows([driver(1, [90], [LAP_FLAG.invalid])], meta, ALL)).toEqual([]);
  });
});

describe('renderConsistencySvg', () => {
  it('draws every used lap of a real race as a dot or an arrowhead, inside the box too', () => {
    const race = parseLapChartText(
      readFileSync('tests/fixtures/lapCharts/race-90666256-trimmed.json', 'utf8'),
    ).drivers;
    const rows = consistencyRows(race, new Map(), ALL);
    const svg = renderConsistencySvg(rows, 960);
    const used = rows.reduce((n, r) => n + r.stats.laps.length, 0);
    const arrows = (svg.match(/data-past-edge/g) ?? []).length;
    expect(rows.length).toBeGreaterThan(0);
    expect(dots(svg)).toBeLessThanOrEqual(used);
    expect(dots(svg)).toBeGreaterThanOrEqual(used - arrows * 42);
    if (arrows === 0) expect(dots(svg)).toBe(used);
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it('draws a row of dots and dashes, without a box, for a short run', () => {
    const svg = plot([driver(1, [90, 91, 92])]);
    expect(dots(svg)).toBe(3);
    expect(svg).not.toContain('height="14"');
    expect(svg.match(/>—<\/text>/g)).toHaveLength(3); // Place (not in the table), Median and Spread.
  });

  it('marks laps past the edge with one arrowhead', () => {
    const svg = plot([driver(1, [90, 90.5, 91, 91.5, 92, 92.5, 93, 93.5, 94, 150, 160])]);
    expect(dots(svg)).toBe(9);
    expect(svg.match(/data-past-edge/g)).toHaveLength(1);
    expect(svg).not.toContain('data-open-box');
  });

  it('leaves a box that runs past the edge open on the right', () => {
    // Nineteen steady drivers set the edge; the last one's box ends far beyond it.
    const field = Array.from({ length: 19 }, (_, i) => driver(i + 1, [90, 90.5, 91, 91.5, 92]));
    const svg = plot([...field, driver(20, [90, 91, 120, 121, 122])]);
    expect(svg.match(/data-open-box/g)).toHaveLength(1);
    expect(svg.match(/data-past-edge/g)).toHaveLength(1);
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it('copes with identical laps, one lap and no rows', () => {
    for (const list of [[driver(1, [90, 90, 90, 90, 90])], [driver(1, [90])], []]) {
      expect(plot(list, 309)).not.toMatch(/NaN|Infinity/);
    }
  });

  it('draws at the frame’s width, dropping Median and shortening names on a phone', () => {
    const rows = consistencyRows(drivers, meta, ALL);
    const phone = renderConsistencySvg(rows, 309);
    expect(phone).toContain('width="309"');
    expect(phone).not.toContain('MEDIAN');
    expect(phone).toContain('>D. 1</text>');
    const wide = renderConsistencySvg(rows, 960);
    expect(wide).toContain('MEDIAN');
    expect(wide).toContain('>Driver 1</text>');
  });

  it('labels the time axis at least twice, even on a phone', () => {
    const labels = (width: number) =>
      [
        ...renderConsistencySvg(consistencyRows(drivers, meta, ALL), width).matchAll(
          />(\d+:\d{2}(?:\.\d)?)<\/text>/g,
        ),
      ].map((m) => m[1]);
    for (const width of [309, 960]) {
      expect(labels(width).length, String(width)).toBeGreaterThanOrEqual(2);
      expect(new Set(labels(width)).size).toBe(labels(width).length);
    }
  });

  it('cuts a name too long for its column', () => {
    const long = new Map([[1, person(1, { short: 'M. Extraordinarily-Longname' })]]);
    const svg = renderConsistencySvg(consistencyRows([drivers[0]], long, ALL), 309);
    expect(svg).toMatch(/>M\. Extra[^<]*…<\/text>/);
  });

  it('colours by class, escapes names and labels each row for screen readers', () => {
    const odd = new Map([[1, person(1, { name: '<i>A</i>', className: 'Gamma' })]]);
    const svg = renderConsistencySvg(consistencyRows([drivers[0]], odd, ALL), 960);
    expect(svg).toContain('class="scroll-mb-20 scroll-mt-24 text-brand-pink" data-consistency-row="0"');
    expect(svg).not.toContain('<i>');
    expect(svg).toContain('role="option"');
    expect(rowLabel(consistencyRows([drivers[0]], meta, ALL)[0])).toBe(
      'Driver 1, median 1:34.500, middle half 1:33.250 to 1:35.750, spread 2.50 seconds, fastest 1:32.000, slowest 1:37.000, 6 laps used',
    );
    expect(rowLabel(consistencyRows([drivers[3]], meta, ALL)[0])).toBe(
      'Driver 4, too few laps for a box, fastest 1:31.000, slowest 1:32.000, 2 laps used',
    );
  });
});

describe('details and the hidden table', () => {
  const rows = consistencyRows(drivers, meta, ALL);

  it('lists a driver’s numbers', () => {
    const html = renderDetails(rows[0], false);
    for (const text of [
      'Driver 1',
      'Alpha',
      'finished P1',
      'Median 1:34.500',
      '1:33.250 to 1:35.750 (2.50s)',
      'Fastest 1:32.000',
      'Slowest 1:37.000',
      '6 laps used',
    ])
      expect(html).toContain(text);
    expect(renderDetails(rows[0], true)).toContain('finished P1 in class');
    expect(renderDetails(rows[3], false)).not.toContain('Median');
  });

  it('escapes the name', () => {
    expect(renderDetails({ ...rows[0], name: '<img>' }, false)).not.toContain('<img>');
  });

  it('puts every shown driver in the table, in the order drawn', () => {
    const html = renderConsistencyTable(consistencyRows(drivers, meta, { ...ALL, order: 'consistent' }));
    expect([...html.matchAll(/<th scope="row">([^<]+)</g)].map((m) => m[1])).toEqual([
      'Driver 2',
      'Driver 3',
      'Driver 1',
      'Driver 4',
    ]);
    expect(html).toContain(
      '<td>1:34.500</td><td>1:33.250</td><td>1:35.750</td><td>2.50s</td><td>1:32.000</td><td>1:37.000</td><td>6</td>',
    );
  });
});
