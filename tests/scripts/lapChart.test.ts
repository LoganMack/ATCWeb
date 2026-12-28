/**
 * The lap chart scripts' pure parts (C4, C5, C7, C8; BR2.2, BR4.4): the address state, one fetch per laps.json
 * address and a retry after a failure, the SVG views and their filters, pit stop labels, a row's driver charts,
 * and the upload dialog's request bodies.
 * Runs in Node: no `document`, so the scripts bind nothing on import.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chartSummary,
  readChartView,
  renderChartSvg,
  renderDataTable,
  DEFAULT_FLOOR_SECONDS,
  DEFAULT_GAP_FLOOR_SECONDS,
  DRIVER_COLOURS,
  lineColourAttrs,
  chartGeometry,
  hoverPoint,
  nearestLap,
  valueLabel,
  inOutLabel,
  renderDriverChartSvg,
} from '../../src/scripts/lapChart';
import {
  clearLapCache,
  escapeHtml,
  loadLaps,
  visibleDrivers,
  type DriverMeta,
} from '../../src/scripts/lapData';
import { readView, withViewParams } from '../../src/scripts/resultsViews';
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
    {
      cust_id: d.cust_id,
      name: `Driver <${i}>`,
      short: `D. ${i}`,
      className: i % 2 ? 'Gamma' : 'Alpha',
      car: d.car_number,
      start: i + 1,
      finish: i + 1,
    },
  ]),
);

afterEach(() => {
  clearLapCache();
  vi.restoreAllMocks();
});

describe('address state (BR4.4)', () => {
  it('reads the tab and chart view, falling back to the session default', () => {
    expect(readView('?view=chart', ['results', 'chart'])).toBe('chart');
    expect(readView('?view=other', ['results', 'chart'])).toBe('results');
    expect(readChartView('?chart=positions', ['gaps', 'positions', 'laps'])).toBe('positions');
    expect(readChartView('?chart=positions', ['laps'])).toBe('laps');
    expect(readChartView('', ['gaps', 'positions', 'laps'])).toBe('gaps');
  });

  it('round-trips the view through a link and drops it for Results and the default chart', () => {
    const base = '/results/123?session=race-2&class=alpha';
    const chart = withViewParams(base, 'chart', 'positions', 'gaps');
    expect(chart).toBe('/results/123?session=race-2&class=alpha&view=chart&chart=positions');
    expect(readView(new URL(chart, 'http://x').search, ['results', 'chart'])).toBe('chart');
    expect(readChartView(new URL(chart, 'http://x').search, ['gaps', 'positions', 'laps'])).toBe('positions');
    expect(withViewParams(chart, 'chart', 'gaps', 'gaps')).toBe(
      '/results/123?session=race-2&class=alpha&view=chart',
    );
    expect(withViewParams(chart, 'results', 'positions', 'gaps')).toBe(base);
  });
});

describe('loadLaps', () => {
  const payload = {
    session: 'race',
    race_number: 1,
    version: 1,
    lap_count: parsed.lapCount,
    drivers: parsed.drivers,
  };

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
    await expect(loadLaps(url, fetcher as unknown as typeof fetch)).resolves.toMatchObject({
      lap_count: parsed.lapCount,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('chart rendering (C5)', () => {
  const model = buildChartModel(parsed.drivers);

  it('draws one line per driver in its class colour, with escaped labels', () => {
    for (const view of ['gaps', 'positions', 'laps'] as const) {
      const svg = renderChartSvg(model, view, meta);
      expect(svg.match(/data-series=/g), view).toHaveLength(parsed.drivers.length);
      expect(svg).toContain('class="outline-none text-brand-blue"');
      expect(svg).toContain('class="outline-none text-brand-pink"');
      expect(svg).not.toContain('Driver <0>');
      expect(svg).toContain('Driver &#60;0&#62;');
    }
    // No more "+60 s / lapped" band: the gap view has a floor like the lap times view.
    expect(renderChartSvg(model, 'gaps', meta)).not.toContain('lapped');
  });

  it('describes the chart and lists every value in the hidden table', () => {
    expect(chartSummary(model, 'positions', meta)).toMatch(/^Position by lap for 6 drivers over \d+ laps/);
    const table = renderDataTable(model, 'positions', meta);
    expect(table).toContain('<caption>Positions by lap</caption>');
    expect(table.match(/<tr><th scope="row">/g)).toHaveLength(6);
    expect(escapeHtml('"a" & <b>')).toBe('&#34;a&#34; &#38; &#60;b&#62;');
  });
});

describe('chart filters (owner feedback)', () => {
  const model = buildChartModel(parsed.drivers);
  const ids = parsed.drivers.map((d) => d.cust_id);
  const leadLapCount = Math.max(...parsed.drivers.map((d) => d.lap_times.length));

  it('keeps every driver by default, and drops drivers who finished below Minimum Finish', () => {
    expect(
      visibleDrivers(parsed.drivers, meta, { leadLapOnly: false, minFinish: ids.length, leadLapCount }).size,
    ).toBe(ids.length);
    expect([
      ...visibleDrivers(parsed.drivers, meta, { leadLapOnly: false, minFinish: 2, leadLapCount }),
    ]).toEqual(ids.slice(0, 2));
  });

  it('keeps only lead lap finishers when asked', () => {
    const short = { ...parsed.drivers[1], lap_times: parsed.drivers[1].lap_times.slice(0, -1) };
    const drivers = [parsed.drivers[0], short];
    expect([...visibleDrivers(drivers, meta, { leadLapOnly: true, minFinish: 99, leadLapCount })]).toEqual([
      ids[0],
    ]);
    expect(visibleDrivers(drivers, meta, { leadLapOnly: false, minFinish: 99, leadLapCount }).size).toBe(2);
  });

  it('draws only the visible drivers, in the chart and in the hidden table', () => {
    const visible = new Set(ids.slice(0, 2));
    const svg = renderChartSvg(model, 'gaps', meta, { visible, floorSeconds: DEFAULT_FLOOR_SECONDS });
    expect(svg.match(/data-series=/g)).toHaveLength(2);
    expect(renderDataTable(model, 'gaps', meta, visible).match(/<tr><th scope="row">/g)).toHaveLength(2);
  });

  it('floors the lap times view Seconds to Floor below the fastest lap', () => {
    const fastest = Math.min(...parsed.drivers.flatMap((d) => d.lap_times.filter((t) => t > 0)));
    const svg = renderChartSvg(model, 'laps', meta, { visible: null, floorSeconds: 5 });
    expect(DEFAULT_FLOOR_SECONDS).toBe(10);
    // The bottom tick is the fastest lap plus 5 s.
    const bottom = Math.round(fastest + 50000);
    const ms = Math.round(bottom / 10);
    const label = `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`;
    expect(svg).toContain(`>${label}</text>`);
  });
});

describe('floors, width and line hover (owner feedback, round 2)', () => {
  const model = buildChartModel(parsed.drivers);

  it('draws at the width it is given, so the chart never scrolls sideways', () => {
    expect(renderChartSvg(model, 'gaps', meta, { visible: null, width: 420 })).toContain(
      'viewBox="0 0 420 640" width="420" height="640"',
    );
    expect(chartGeometry(model, 'gaps', { visible: null, width: 100 }).width).toBe(240);
  });

  it('floors the gap view 120 s behind the leader by default', () => {
    expect(DEFAULT_GAP_FLOOR_SECONDS).toBe(120);
    const svg = renderChartSvg(model, 'gaps', meta);
    expect(svg).toContain('>+120s</text>');
    expect(renderChartSvg(model, 'gaps', meta, { visible: null, floorSeconds: 10 })).toContain(
      '>+2.5s</text>',
    );
  });

  it('runs a line past the floor off the bottom instead of flattening it, and clips it to the plot', () => {
    const plot = chartGeometry(model, 'gaps', { visible: null, floorSeconds: 1 });
    const behind = model.series.find((s) => s.gaps.some((g) => g.gap !== null && g.gap > 20000))!;
    const lap = behind.gaps.findIndex((g) => g.gap !== null && g.gap > 20000);
    expect(plot.y(behind, lap)!).toBeGreaterThan(plot.bottom + 10);
    const svg = renderChartSvg(model, 'laps', meta, { visible: null, floorSeconds: 1 });
    expect(svg).toContain('<clipPath id="lap-chart-clip">');
    expect(svg).toContain('<g clip-path="url(#lap-chart-clip)"><g role="list">');
  });

  it('snaps the pointer to the nearest lap and labels its gap, position or lap time', () => {
    const plot = chartGeometry(model, 'positions', { visible: null, width: 960 });
    expect(nearestLap(plot, plot.left - 50)).toBe(0);
    expect(nearestLap(plot, plot.x(3) + 2)).toBe(3);
    expect(nearestLap(plot, plot.right + 50)).toBe(model.lapCount);
    const s = model.series[0];
    expect(valueLabel(s, 'positions', 0)).toMatch(/^P\d+$/);
    expect(valueLabel(s, 'laps', 1)).toMatch(/^\d+:\d{2}\.\d{3}$/);
    const point = hoverPoint(plot, s, 'positions', plot.x(2), 'D. 0')!;
    expect(point.x).toBeCloseTo(plot.x(2));
    expect(point.label).toBe(`D. 0 · Lap 2 · ${valueLabel(s, 'positions', 2)}`);
  });

  it('gives no hover point below the floor', () => {
    const plot = chartGeometry(model, 'gaps', { visible: null, floorSeconds: 1 });
    const behind = model.series.find((s) => s.gaps.some((g) => g.gap !== null && g.gap > 20000))!;
    const lap = behind.gaps.findIndex((g) => g.gap !== null && g.gap > 20000);
    expect(hoverPoint(plot, behind, 'gaps', plot.x(lap), 'x')).toBeNull();
  });

  it('carries a hover dot on the chart and on a row chart, which has a wide hit line', () => {
    expect(renderChartSvg(model, 'gaps', meta)).toContain('data-hover-dot');
    const row = renderDriverChartSvg(model, parsed.drivers[0].cust_id, 'gaps', meta)!;
    expect(row).toContain('data-hover-dot');
    expect(row).toContain('stroke="transparent" stroke-width="10"');
  });
});

describe('line colours, outline and height (owner feedback, round 3)', () => {
  const model = buildChartModel(parsed.drivers);
  const m = (finish: number, extra: Partial<DriverMeta> = {}): DriverMeta => ({
    cust_id: 1,
    name: 'A',
    short: 'A',
    className: 'Alpha',
    car: null,
    start: null,
    finish,
    ...extra,
  });

  it('colours by class by default', () => {
    expect(lineColourAttrs(m(5), 'class')).toEqual({ cls: 'text-brand-blue', color: null });
  });

  it('colours by team from its primary colour, and greys a driver without one', () => {
    expect(lineColourAttrs(m(5, { teamColour: '#AB12CD' }), 'team')).toEqual({ cls: '', color: '#ab12cd' });
    expect(lineColourAttrs(m(5, { teamColour: null }), 'team')).toEqual({
      cls: 'text-white/50',
      color: null,
    });
    expect(lineColourAttrs(m(5, { teamColour: 'red"onload' }), 'team').color).toBeNull();
  });

  it('colours by driver from finishing place: gold, silver, bronze, then 57 distinct colours', () => {
    expect(['class', 'class', 'class'].map((_, i) => lineColourAttrs(m(i + 1), 'driver').cls)).toEqual([
      'text-brand-gold',
      'text-brand-silver',
      'text-brand-bronze',
    ]);
    expect(DRIVER_COLOURS).toHaveLength(60);
    expect(new Set(DRIVER_COLOURS.slice(3)).size).toBe(57);
    expect(lineColourAttrs(m(4), 'driver')).toEqual({ cls: '', color: DRIVER_COLOURS[3] });
    expect(lineColourAttrs(m(60), 'driver').color).toBe(DRIVER_COLOURS[59]);
  });

  it('puts the colour on each line, drops the focus outline and draws twice as tall', () => {
    const svg = renderChartSvg(model, 'gaps', meta, { visible: null, lineColour: 'driver' });
    expect(svg).toContain(`class="outline-none" color="${DRIVER_COLOURS[3]}"`);
    expect(svg).toContain('class="outline-none text-brand-gold"');
    expect(svg).toContain('height="640"');
    const row = renderDriverChartSvg(model, parsed.drivers[0].cust_id, 'gaps', meta, 'driver')!;
    expect(row).toContain('class="text-brand-gold" data-series=');
  });
});

describe('pit stop labels (owner feedback)', () => {
  const series = {
    cust_id: 1,
    car_number: '1',
    positions: [],
    gaps: [],
    pitLaps: [2],
    best: 900000,
    lapTimes: [
      { lap: 1, time: 900000, display: 900000, clipped: false },
      { lap: 2, time: 1200000, display: 963000, clipped: true },
      { lap: 3, time: 1100000, display: 963000, clipped: true },
      { lap: 4, time: -1, display: null, clipped: false },
    ],
  };

  it('adds the in-lap and out-lap times together', () => {
    expect(inOutLabel(series, 2)).toBe('In+Out Lap Time: 3:50.000');
  });

  it('says N/A when either lap has no time', () => {
    expect(inOutLabel(series, 3)).toBe('In+Out Lap Time: N/A');
    expect(inOutLabel(series, 4)).toBe('In+Out Lap Time: N/A');
  });

  it('puts the label on the chart’s pit dots instead of a title', () => {
    // The trimmed fixture has no stops, so the first driver pits on lap 3 (the pitted flag is 2).
    const pitted = parsed.drivers.map((d, i) =>
      i === 0 ? { ...d, flags: d.flags.map((f, lap) => (lap === 2 ? f | 2 : f)) } : d,
    );
    const model = buildChartModel(pitted);
    const svg = renderChartSvg(model, 'gaps', meta);
    expect(model.series[0].pitLaps).toEqual([3]);
    expect(svg).toContain('data-pit-label="In+Out Lap Time: ');
    // Drawn after every line, so no driver's wide hit line covers a dot.
    expect(svg.indexOf('data-pit-label')).toBeGreaterThan(svg.lastIndexOf('data-series='));
    expect(svg).not.toContain('<title>Pit stop');
  });
});

describe('a row’s driver charts (C7, owner feedback)', () => {
  const model = buildChartModel(parsed.drivers);
  const id = parsed.drivers[0].cust_id;

  it('draws the driver’s gap and position lines across the row', () => {
    const gaps = renderDriverChartSvg(model, id, 'gaps', meta)!;
    const positions = renderDriverChartSvg(model, id, 'positions', meta)!;
    expect(gaps).toContain('aria-label="Gap to the leader by lap for Driver &#60;0&#62;"');
    expect(positions).toContain('>P1</text>');
    for (const svg of [gaps, positions]) {
      expect(svg).toContain('class="block h-auto w-full text-white"');
      expect(svg.match(/<path /g)).toHaveLength(2);
    }
  });

  it('draws nothing for a driver without laps', () => {
    expect(renderDriverChartSvg(model, -1, 'gaps', meta)).toBeNull();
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
    expect(save).toMatchObject({
      intent: 'save',
      subsession_id: -42,
      session: 'race',
      race_number: 2,
      source_subsession_id: parsed.subsessionId,
    });
    expect(save.record).toHaveLength(parsed.drivers.length);
    expect(saveLabel(0)).toBe('Save lap charts');
    expect(saveLabel(1)).toBe('Save 1 lap chart');
    expect(saveLabel(3)).toBe('Save 3 lap charts');
  });

  it('says when a file replaces a chart or shares its session with another file', () => {
    const options = roundTargets(7, [{ key: 'race-1', label: 'Race 1', hasChart: true }]);
    const row: UploadRow = {
      name: 'a.json',
      parsed,
      error: null,
      options,
      chosen: '7:race:1',
      include: true,
      status: 'ready',
      message: null,
    };
    expect(rowNote(row, false, undefined)).toMatch(/drivers · \d+ laps · replaces existing$/);
    expect(rowNote(row, true, undefined)).toMatch(/another file has this session$/);
    expect(rowNote({ ...row, chosen: null }, false, 'no-results')).toMatch(/this round has no results yet$/);
  });
});
