/**
 * The lap chart scripts' pure parts (C4, C5, C7, C8; BR2.2, BR4.4): the address state, one fetch per laps.json
 * address and a retry after a failure, the SVG views, the lap strip and the upload dialog's request bodies.
 * Runs in Node: no `document`, so the scripts bind nothing on import.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chartSummary,
  clearLapCache,
  escapeHtml,
  loadLaps,
  readChartView,
  readView,
  renderChartSvg,
  renderDataTable,
  renderStripSvg,
  withViewParams,
  type DriverMeta,
} from '../../src/scripts/lapChart';
import {
  buildMatchBody,
  buildSaveBody,
  roundTargets,
  rowNote,
  saveLabel,
  type UploadRow,
} from '../../src/scripts/lapChartUpload';
import { buildChartModel } from '../../src/lib/lapCharts/chartModel';
import { parseLapChartText } from '../../src/lib/lapCharts/parse';

const FIXTURE = readFileSync('tests/fixtures/lapCharts/race-90666256-trimmed.json', 'utf8');
const parsed = parseLapChartText(FIXTURE);
const meta = new Map<number, DriverMeta>(
  parsed.drivers.map((d, i) => [
    d.cust_id,
    { cust_id: d.cust_id, name: `Driver <${i}>`, short: `D. ${i}`, className: i % 2 ? 'Gamma' : 'Alpha', car: d.car_number, start: i + 1 },
  ]),
);

afterEach(() => {
  clearLapCache();
  vi.restoreAllMocks();
});

describe('address state (BR4.4)', () => {
  it('reads the tab and chart view, falling back to the session default', () => {
    expect(readView('?view=chart')).toBe('chart');
    expect(readView('?view=other')).toBe('results');
    expect(readChartView('?chart=positions', ['gaps', 'positions', 'laps'])).toBe('positions');
    expect(readChartView('?chart=positions', ['laps'])).toBe('laps');
    expect(readChartView('', ['gaps', 'positions', 'laps'])).toBe('gaps');
  });

  it('round-trips the view through a link and drops it for Results and the default chart', () => {
    const base = '/results/123?session=race-2&class=alpha';
    const chart = withViewParams(base, 'chart', 'positions', 'gaps');
    expect(chart).toBe('/results/123?session=race-2&class=alpha&view=chart&chart=positions');
    expect(readView(new URL(chart, 'http://x').search)).toBe('chart');
    expect(readChartView(new URL(chart, 'http://x').search, ['gaps', 'positions', 'laps'])).toBe('positions');
    expect(withViewParams(chart, 'chart', 'gaps', 'gaps')).toBe('/results/123?session=race-2&class=alpha&view=chart');
    expect(withViewParams(chart, 'results', 'positions', 'gaps')).toBe(base);
  });
});

describe('loadLaps', () => {
  const payload = { session: 'race', race_number: 1, version: 1, lap_count: parsed.lapCount, drivers: parsed.drivers };

  it('fetches each address once', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const [a, b] = await Promise.all([
      loadLaps('/results/1/laps.json?session=race-1&v=1-1', fetcher as unknown as typeof fetch),
      loadLaps('/results/1/laps.json?session=race-1&v=1-1', fetcher as unknown as typeof fetch),
    ]);
    expect(a).toBe(b);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await loadLaps('/results/1/laps.json?session=race-1&v=2-5', fetcher as unknown as typeof fetch);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('forgets a failed load, so Retry asks again', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));
    const url = '/results/1/laps.json?session=race-1&v=1-1';
    await expect(loadLaps(url, fetcher as unknown as typeof fetch)).rejects.toThrow('laps.json 500');
    await expect(loadLaps(url, fetcher as unknown as typeof fetch)).resolves.toMatchObject({ lap_count: parsed.lapCount });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('chart rendering (C5)', () => {
  const model = buildChartModel(parsed.drivers);

  it('draws one line per driver in its class colour, with escaped labels', () => {
    for (const view of ['gaps', 'positions', 'laps'] as const) {
      const svg = renderChartSvg(model, view, meta);
      expect(svg.match(/data-series=/g), view).toHaveLength(parsed.drivers.length);
      expect(svg).toContain('class="text-brand-blue"');
      expect(svg).toContain('class="text-brand-pink"');
      expect(svg).not.toContain('Driver <0>');
      expect(svg).toContain('Driver &#60;0&#62;');
    }
    expect(renderChartSvg(model, 'gaps', meta)).toContain('+60 s / lapped');
  });

  it('describes the chart and lists every value in the hidden table', () => {
    expect(chartSummary(model, 'positions', meta)).toMatch(/^Position by lap for 6 drivers over \d+ laps/);
    const table = renderDataTable(model, 'positions', meta);
    expect(table).toContain('<caption>Positions by lap</caption>');
    expect(table.match(/<tr><th scope="row">/g)).toHaveLength(6);
    expect(escapeHtml('"a" & <b>')).toBe('&#34;a&#34; &#38; &#60;b&#62;');
  });
});

describe('lap strip (C7)', () => {
  it('draws a bar per lap with a title naming the lap and its time', () => {
    const driver = parsed.drivers[0];
    const svg = renderStripSvg(driver);
    expect(svg.match(/<rect /g)).toHaveLength(driver.lap_times.length);
    expect(svg).toMatch(/<title>Lap 1: \d+:\d{2}\.\d{3}/);
    expect(svg).toContain('class="text-brand-blue"');
  });
});

describe('upload dialog requests (C8)', () => {
  it('builds the match and save bodies, and labels the Save button', () => {
    const match = JSON.parse(buildMatchBody([parsed], -42));
    expect(match).toMatchObject({ intent: 'match', round: -42 });
    expect(match.files[0].subsession_id).toBe(parsed.subsessionId);
    expect(JSON.parse(buildMatchBody([parsed], null))).not.toHaveProperty('round');
    const [target] = roundTargets(-42, [{ key: 'race-2', label: 'Race 2', hasChart: true }]);
    expect(target).toMatchObject({ subsessionId: -42, session: 'race', raceNumber: 2 });
    const save = JSON.parse(buildSaveBody(parsed, target));
    expect(save).toMatchObject({ intent: 'save', subsession_id: -42, session: 'race', race_number: 2, source_subsession_id: parsed.subsessionId });
    expect(save.record).toHaveLength(parsed.drivers.length);
    expect(saveLabel(0)).toBe('Save lap charts');
    expect(saveLabel(1)).toBe('Save 1 lap chart');
    expect(saveLabel(3)).toBe('Save 3 lap charts');
  });

  it('says when a file replaces a chart or shares its session with another file', () => {
    const options = roundTargets(7, [{ key: 'race-1', label: 'Race 1', hasChart: true }]);
    const row: UploadRow = { name: 'a.json', parsed, error: null, options, chosen: '7:race:1', include: true, status: 'ready', message: null };
    expect(rowNote(row, false, undefined)).toMatch(/drivers · \d+ laps · replaces existing$/);
    expect(rowNote(row, true, undefined)).toMatch(/another file has this session$/);
    expect(rowNote({ ...row, chosen: null }, false, 'no-results')).toMatch(/this round has no results yet$/);
  });
});
