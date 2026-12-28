// @vitest-environment happy-dom
/** The two real graphs in their fullscreen boxes: drawn at the box's height, saved as an image, never blank. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChartImage } from '../../src/scripts/chartImage';

const downloadChart = vi.hoisted(() => vi.fn<(image: ChartImage, title: string) => Promise<void>>());
vi.mock('../../src/scripts/chartImage', async (original) => ({
  ...(await original<typeof import('../../src/scripts/chartImage')>()),
  downloadChart,
}));
import { initDriverConsistency, rowHeightFor } from '../../src/scripts/driverConsistency';
import { initLapCharts } from '../../src/scripts/lapChart';
import { clearLapCache } from '../../src/scripts/lapData';
import { parseLapChartText } from '../../src/lib/lapCharts/parse';

const laps = parseLapChartText(readFileSync('tests/fixtures/lapCharts/race-90666256-trimmed.json', 'utf8'));
const meta = laps.drivers.map((d, i) => ({
  cust_id: d.cust_id,
  name: `Driver ${i}`,
  short: `D. ${i}`,
  className: 'Alpha',
  car: d.car_number,
  start: i + 1,
  finish: i + 1,
}));

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const openButton = () => $<HTMLButtonElement>('[data-chart-fullscreen-open]');
const box = `<dialog data-chart-fullscreen data-context="ATC18"><h2 data-chart-fullscreen-title></h2>
  <button data-chart-download></button><button data-chart-fullscreen-exit></button>
  <p data-chart-download-error hidden></p><div data-chart-fullscreen-body></div></dialog>`;
const metaScript = `<script type="application/json" data-lap-chart-meta>${JSON.stringify(meta)}</script>`;

const graphs = [
  {
    name: 'Lap Chart',
    view: 'chart',
    component: 'LapChartPanel',
    frame: 'data-lap-chart-frame',
    plot: '[data-lap-chart-plot]',
    retry: '[data-lap-chart-retry]',
    init: initLapCharts,
    html: `<section data-lap-chart data-src="/laps.json" data-kind="race" data-class-key="all">${metaScript}
      <button data-chart-fullscreen-open disabled></button>
      <div data-lap-chart-frame><div data-lap-chart-skeleton></div><div data-lap-chart-plot class="hidden"></div></div>
      <div data-lap-chart-error class="hidden"><button data-lap-chart-retry></button></div>
      <table data-lap-chart-table></table>${box}</section>`,
  },
  {
    name: 'Driver Consistency',
    view: 'consistency',
    component: 'ConsistencyPanel',
    frame: 'data-consistency-frame',
    plot: '[data-consistency-plot]',
    retry: '[data-view-retry]',
    init: initDriverConsistency,
    html: `${metaScript}<section data-consistency data-src="/laps.json" data-class-key="all">
      <button data-chart-fullscreen-open disabled></button>
      <div data-view-part="loading"></div>
      <div data-view-part="ready" class="hidden"><div data-consistency-frame><div data-consistency-plot></div>
        <div data-consistency-details></div><p data-consistency-empty></p></div>
        <table data-consistency-table></table></div>
      <div data-view-part="error" class="hidden"><button data-view-retry></button></div>${box}</section>`,
  },
];

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const svgHeight = (svg: string) => Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg)?.[1]);

beforeEach(() => {
  clearLapCache();
  downloadChart.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(graphs)('$name', ({ name, view, component, frame, plot, retry, init, html }) => {
  const show = () => {
    document.body.innerHTML = `<button data-results-tab="${view}" aria-selected="true"></button>${html}`;
    Object.defineProperty($('[data-chart-fullscreen-body]'), 'clientHeight', { value: 901 });
    init();
  };
  const drawn = () => vi.waitFor(() => expect($(`${plot} svg`)).not.toBeNull());

  it('has the button, the frame and the box in its panel', () => {
    const source = readFileSync(`src/components/${component}.astro`, 'utf8');
    expect(source).toContain('<ChartFullscreenButton testId=');
    expect(source).toContain('<ChartFullscreen context={context} testId=');
    expect(source).toContain(frame);
  });

  it('is drawn again for the box, and as it was on the page after closing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => respond(laps)),
    );
    show();
    await drawn();
    const onPage = svgHeight($(plot).innerHTML);
    openButton().click();
    await vi.waitFor(() => expect(svgHeight($(plot).innerHTML)).not.toBe(onPage));
    expect($('dialog').contains($(plot))).toBe(true);
    $('[data-chart-fullscreen-exit]').click();
    await vi.waitFor(() => expect(svgHeight($(plot).innerHTML)).toBe(onPage));
    expect($('dialog').contains($(plot))).toBe(false);
  });

  it('saves its own drawing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => respond(laps)),
    );
    show();
    await drawn();
    openButton().click();
    $('[data-chart-download]').click();
    await vi.waitFor(() => expect(downloadChart).toHaveBeenCalledTimes(1));
    const [image, title] = downloadChart.mock.calls[0];
    expect(title).toContain(name);
    expect(image.svg).toContain('<svg');
    expect(svgHeight(image.svg)).toBeCloseTo(image.height, 0);
  });

  it('can only be opened once the graph is drawn', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetcher = vi.fn().mockResolvedValueOnce(respond({}, 500));
    fetcher.mockImplementation(async () => respond(laps));
    vi.stubGlobal('fetch', fetcher);
    show();
    expect(openButton().disabled).toBe(true);
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(openButton().disabled).toBe(true);
    $(retry).click();
    await drawn();
    expect(openButton().disabled).toBe(false);
  });
});

describe('rowHeightFor', () => {
  it('fills the height within what stays readable', () => {
    expect(rowHeightFor(20, 636)).toBe(30);
    expect(rowHeightFor(60, 400)).toBeCloseTo(18.2);
    expect(rowHeightFor(3, 900)).toBeCloseTo(44.8);
    expect(rowHeightFor(0, 900)).toBeCloseTo(44.8);
  });
});
