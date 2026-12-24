/**
 * The results page's lap chart (C4, C5, C7; FR3, BR2.2, BR4.4): the Results | Lap Chart buttons (floated
 * beside the table when there is room), the chart's Gaps, Positions and Lap times views drawn as SVG with
 * their filters (Lead Lap Finishers Only, Minimum Finish, Seconds to Floor), pit stop labels, a driver's gap
 * and position charts in an expanded row, and full-admin Delete. The page's lap data comes from laps.json, fetched once per address. ?view= and ?chart= live only in
 * the address bar and in the session and class links (replaceState), never in the server's cache key.
 * Colours come from theme tokens through currentColor, so both themes work.
 */
import { CLASS_BADGE_COLOR } from '../lib/classColors';
import { GAP_BAND, buildChartModel, formatGap, formatLapTime, type ChartModel, type DriverSeries } from '../lib/lapCharts/chartModel';
import type { LapChartPayload } from '../lib/lapCharts/types';

export type ResultsView = 'results' | 'chart';
export type ChartView = 'gaps' | 'positions' | 'laps';

export interface DriverMeta {
  cust_id: number;
  name: string;
  short: string;
  className: string | null;
  car: string | null;
  start: number | null;
  /** Place in the table shown; older pages may not send it. */
  finish?: number;
}

/** What the chart filters leave on screen. */
export interface ChartFilters {
  /** Drivers to draw; null draws everyone. */
  visible: ReadonlySet<number> | null;
  /** Lap times view: how far below the fastest lap, in seconds, the chart floors. */
  floorSeconds: number;
}

export const DEFAULT_FLOOR_SECONDS = 10;

const CHART_VIEWS: readonly ChartView[] = ['gaps', 'positions', 'laps'];
const HEIGHT = 320;
const PAD = { left: 44, right: 120, top: 14, bottom: 30 };
/** Height of the "+60 s / lapped" band under the gaps plot. */
const BAND = 28;
const LAP_WIDTH = 22;
const DIM = '0.12';
/** The view buttons' two layouts: a row above the table, or a column floated just right of it. */
const VIEWS_INLINE = ['mt-6', 'justify-end'];
const VIEWS_FLOATING = ['absolute', 'left-full', 'top-2', 'ml-2', 'flex-col'];
/** Space the floated column keeps from the table (its ml-2). */
const VIEWS_GAP_PX = 8;

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The tab named by ?view=; anything else is Results. */
export function readView(search: string): ResultsView {
  return new URLSearchParams(search).get('view') === 'chart' ? 'chart' : 'results';
}

/** The chart view named by ?chart=, if this session offers it, else the session's default. */
export function readChartView(search: string, offered: readonly ChartView[]): ChartView {
  const asked = new URLSearchParams(search).get('chart');
  return offered.find((v) => v === asked) ?? offered[0] ?? 'laps';
}

/** `href` with ?view= and ?chart= set for the open tab; Results and the default chart view drop them. */
export function withViewParams(href: string, view: ResultsView, chart: ChartView, defaultChart: ChartView): string {
  const url = new URL(href, 'http://x');
  url.searchParams.delete('view');
  url.searchParams.delete('chart');
  if (view === 'chart') {
    url.searchParams.set('view', 'chart');
    if (chart !== defaultChart) url.searchParams.set('chart', chart);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The theme text-colour class for a driver's class, so the stroke follows currentColor. */
export function classColour(className: string | null | undefined): string {
  return (className && CLASS_BADGE_COLOR[className]) || 'text-white/70';
}

interface Plot {
  width: number;
  x: (lap: number) => number;
  /** Y for the series on a lap, or null for no point. */
  y: (series: DriverSeries, lap: number) => number | null;
  firstLap: number;
  axis: string;
}

function plotFor(model: ChartModel, view: ChartView, filters: ChartFilters): Plot {
  const firstLap = view === 'laps' ? 1 : 0;
  const lapSpan = Math.max(1, model.lapCount - firstLap);
  const width = Math.max(640, PAD.left + PAD.right + lapSpan * LAP_WIDTH);
  const plotW = width - PAD.left - PAD.right;
  const x = (lap: number) => PAD.left + ((lap - firstLap) / lapSpan) * plotW;
  const bottom = HEIGHT - PAD.bottom;
  const tick = (y: number, label: string) =>
    `<line x1="${PAD.left}" x2="${width - PAD.right}" y1="${y}" y2="${y}" stroke="currentColor" stroke-opacity="0.08"/>` +
    `<text x="${PAD.left - 6}" y="${y + 3}" text-anchor="end" font-size="10" fill="currentColor" fill-opacity="0.45">${escapeHtml(label)}</text>`;
  let ticks = '';

  if (view === 'positions') {
    const count = Math.max(1, model.series.length);
    const step = (bottom - PAD.top) / Math.max(1, count - 1);
    for (let p = 1; p <= count; p += count > 20 ? 5 : count > 10 ? 2 : 1) ticks += tick(PAD.top + (p - 1) * step, `P${p}`);
    return {
      width,
      x,
      firstLap,
      axis: ticks,
      y: (s, lap) => (s.positions[lap] == null ? null : PAD.top + ((s.positions[lap] as number) - 1) * step),
    };
  }

  if (view === 'gaps') {
    const top = PAD.top;
    const plotBottom = bottom - BAND;
    const scale = (gap: number) => top + (Math.min(gap, GAP_BAND) / GAP_BAND) * (plotBottom - top);
    for (const s of [0, 15, 30, 45, 60]) ticks += tick(scale(s * 10000), s === 0 ? 'Leader' : `+${s}s`);
    ticks +=
      `<rect x="${PAD.left}" y="${plotBottom + 4}" width="${width - PAD.left - PAD.right}" height="${BAND - 6}" fill="currentColor" fill-opacity="0.05"/>` +
      `<text x="${PAD.left + 6}" y="${plotBottom + BAND / 2 + 4}" font-size="10" fill="currentColor" fill-opacity="0.45">+60 s / lapped</text>`;
    return {
      width,
      x,
      firstLap,
      axis: ticks,
      y: (s, lap) => {
        const point = s.gaps[lap];
        if (!point || point.gap === null) return null;
        return point.band ? plotBottom + BAND / 2 + 1 : scale(point.gap);
      },
    };
  }

  // Lap times: the fastest lap shown at the top, the floor Seconds to Floor below it; slower laps sit on it.
  let lo = Infinity;
  for (const s of model.series) {
    if (filters.visible && !filters.visible.has(s.cust_id)) continue;
    for (const p of s.lapTimes) if (p.time > 0) lo = Math.min(lo, p.time);
  }
  if (!Number.isFinite(lo)) lo = 0;
  const hi = lo + Math.max(1, filters.floorSeconds) * 10000;
  const scale = (t: number) => PAD.top + ((Math.min(t, hi) - lo) / (hi - lo)) * (bottom - PAD.top);
  for (let i = 0; i <= 4; i++) {
    const t = lo + ((hi - lo) * i) / 4;
    ticks += tick(scale(t), formatLapTime(Math.round(t)));
  }
  return {
    width,
    x,
    firstLap,
    axis: ticks,
    y: (s, lap) => {
      const p = s.lapTimes[lap - 1];
      return p && p.time > 0 ? scale(p.time) : null;
    },
  };
}

/** The pit stop label: the in-lap and out-lap times added together, or N/A when either is missing. */
export function inOutLabel(series: DriverSeries, inLap: number): string {
  const inTime = series.lapTimes[inLap - 1]?.time ?? 0;
  const outTime = series.lapTimes[inLap]?.time ?? 0;
  return `In+Out Lap Time: ${inTime > 0 && outTime > 0 ? formatLapTime(inTime + outTime) : 'N/A'}`;
}

/** Drivers the filters leave in: finished no lower than minFinish, and on the lead lap when asked. */
export function visibleDrivers(
  drivers: readonly { cust_id: number; lap_times: number[] }[],
  meta: ReadonlyMap<number, DriverMeta>,
  options: { leadLapOnly: boolean; minFinish: number; leadLapCount: number },
): Set<number> {
  const keep = new Set<number>();
  for (const d of drivers) {
    const finish = meta.get(d.cust_id)?.finish;
    if (finish !== undefined && finish > options.minFinish) continue;
    if (options.leadLapOnly && d.lap_times.length < options.leadLapCount) continue;
    keep.add(d.cust_id);
  }
  return keep;
}

/** The SVG for one view: a line per driver in its class colour, gold pit dots and end labels. */
export function renderChartSvg(
  model: ChartModel,
  view: ChartView,
  meta: ReadonlyMap<number, DriverMeta>,
  filters: ChartFilters = { visible: null, floorSeconds: DEFAULT_FLOOR_SECONDS },
): string {
  const plot = plotFor(model, view, filters);
  const bottom = HEIGHT - PAD.bottom;
  let xTicks = '';
  const every = model.lapCount > 40 ? 10 : model.lapCount > 15 ? 5 : 1;
  for (let lap = plot.firstLap; lap <= model.lapCount; lap++) {
    if (lap % every !== 0 && lap !== plot.firstLap) continue;
    xTicks += `<text x="${plot.x(lap)}" y="${bottom + 18}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.45">${lap === 0 ? 'Start' : lap}</text>`;
  }
  const shown = model.series.filter((s) => !filters.visible || filters.visible.has(s.cust_id));
  // Pit dots go in their own layer above every line, so no other driver's hit line covers them.
  const dotLayer = shown
    .map((s) => {
      const dots = s.pitLaps
        .map((lap) => {
          const y = plot.y(s, lap);
          return y === null
            ? ''
            : `<circle cx="${plot.x(lap).toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="currentColor" data-pit-label="${escapeHtml(inOutLabel(s, lap))}"/>`;
        })
        .join('');
      return dots ? `<g class="text-brand-gold" data-dot-series="${s.cust_id}">${dots}</g>` : '';
    })
    .join('');
  const lines = shown
    .map((s) => {
      const m = meta.get(s.cust_id);
      const label = m?.short || (s.car_number ? `#${s.car_number}` : 'Driver');
      let d = '';
      let pen = false;
      let last: { x: number; y: number } | null = null;
      for (let lap = plot.firstLap; lap <= model.lapCount; lap++) {
        const y = plot.y(s, lap);
        if (y === null) {
          pen = false;
          continue;
        }
        const x = plot.x(lap);
        d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
        pen = true;
        last = { x, y };
      }
      const end = last
        ? `<text x="${(last.x + 6).toFixed(1)}" y="${(last.y + 3).toFixed(1)}" font-size="10" fill="currentColor">${escapeHtml(label)}</text>`
        : '';
      return (
        `<g data-series="${s.cust_id}" class="${classColour(m?.className)}" tabindex="0" role="listitem" aria-label="${escapeHtml(m?.name ?? label)}">` +
        `<title>${escapeHtml(m?.name ?? label)}</title>` +
        `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="${d}" fill="none" stroke="transparent" stroke-width="10"/>` +
        end +
        '</g>'
      );
    })
    .join('');
  return (
    `<svg viewBox="0 0 ${plot.width} ${HEIGHT}" width="${plot.width}" height="${HEIGHT}" class="block text-white" data-view="${view}" aria-hidden="true">` +
    plot.axis +
    xTicks +
    `<g role="list">${lines}</g>` +
    dotLayer +
    '</svg>'
  );
}

/** One-sentence label for the plot's role="img". */
export function chartSummary(model: ChartModel, view: ChartView, meta: ReadonlyMap<number, DriverMeta>): string {
  const what = view === 'gaps' ? 'Gap to the leader' : view === 'positions' ? 'Position' : 'Lap times';
  const names = model.series.map((s) => meta.get(s.cust_id)?.name ?? (s.car_number ? `#${s.car_number}` : 'Driver'));
  const leader = model.series.find((s) => s.positions[model.lapCount] === 1);
  const leaderName = leader ? (meta.get(leader.cust_id)?.name ?? null) : null;
  return `${what} by lap for ${names.length} drivers over ${model.lapCount} laps${leaderName ? `; ${leaderName} led at the end` : ''}. The table below lists every value.`;
}

/** The hidden table's rows: one per driver, a cell per lap, for the view shown. */
export function renderDataTable(
  model: ChartModel,
  view: ChartView,
  meta: ReadonlyMap<number, DriverMeta>,
  visible: ReadonlySet<number> | null = null,
): string {
  const first = view === 'laps' ? 1 : 0;
  const head = ['<th scope="col">Driver</th>'];
  for (let lap = first; lap <= model.lapCount; lap++) head.push(`<th scope="col">${lap === 0 ? 'Start' : `Lap ${lap}`}</th>`);
  const cell = (s: DriverSeries, lap: number): string => {
    if (view === 'positions') return s.positions[lap] == null ? '—' : `P${s.positions[lap]}`;
    if (view === 'gaps') {
      const g = s.gaps[lap];
      if (!g || g.gap === null) return '—';
      return g.gap === 0 ? 'Leader' : g.band ? `${formatGap(g.gap)} (lapped or over 60 s)` : formatGap(g.gap);
    }
    const p = s.lapTimes[lap - 1];
    return p && p.time > 0 ? formatLapTime(p.time) : '—';
  };
  const rows = model.series.filter((s) => !visible || visible.has(s.cust_id)).map((s) => {
    const name = meta.get(s.cust_id)?.name ?? (s.car_number ? `#${s.car_number}` : 'Driver');
    const cells = [];
    for (let lap = first; lap <= model.lapCount; lap++) cells.push(`<td>${escapeHtml(cell(s, lap))}</td>`);
    return `<tr><th scope="row">${escapeHtml(name)}</th>${cells.join('')}</tr>`;
  });
  const caption = view === 'gaps' ? 'Gap to the leader by lap' : view === 'positions' ? 'Positions by lap' : 'Lap times';
  return `<caption>${caption}</caption><thead><tr>${head.join('')}</tr></thead><tbody>${rows.join('')}</tbody>`;
}

const MINI = { width: 480, height: 150, left: 44, right: 10, top: 10, bottom: 22 };

/**
 * One driver's chart for an expanded row (C7): their gap to the leader, or their position, on every lap, in
 * their class colour with gold pit dots. Scales to the row's width.
 */
export function renderDriverChartSvg(
  model: ChartModel,
  custId: number,
  view: 'gaps' | 'positions',
  meta: ReadonlyMap<number, DriverMeta>,
): string | null {
  const series = model.series.find((s) => s.cust_id === custId);
  if (!series || model.lapCount === 0) return null;
  const { width, height, left, right, top, bottom } = MINI;
  const plotBottom = height - bottom;
  const x = (lap: number) => left + (lap / model.lapCount) * (width - left - right);
  let value: (lap: number) => number | null;
  let lo: number;
  let hi: number;
  let label: (v: number) => string;
  if (view === 'positions') {
    lo = 1;
    hi = Math.max(2, model.series.length);
    value = (lap) => series.positions[lap] ?? null;
    label = (v) => `P${Math.round(v)}`;
  } else {
    lo = 0;
    hi = 0;
    for (const g of series.gaps) if (g.gap !== null) hi = Math.max(hi, g.gap);
    if (hi === 0) hi = 10000;
    value = (lap) => series.gaps[lap]?.gap ?? null;
    label = (v) => (v === 0 ? 'Leader' : formatGap(v));
  }
  const y = (v: number) => top + ((v - lo) / (hi - lo)) * (plotBottom - top);
  let axis = '';
  for (const v of [lo, (lo + hi) / 2, hi]) {
    axis +=
      `<line x1="${left}" x2="${width - right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="currentColor" stroke-opacity="0.08"/>` +
      `<text x="${left - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="currentColor" fill-opacity="0.45">${escapeHtml(label(v))}</text>`;
  }
  const every = model.lapCount > 40 ? 10 : model.lapCount > 15 ? 5 : 1;
  for (let lap = 0; lap <= model.lapCount; lap += every) {
    axis += `<text x="${x(lap).toFixed(1)}" y="${height - 6}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.45">${lap === 0 ? 'Start' : lap}</text>`;
  }
  let d = '';
  let pen = false;
  for (let lap = 0; lap <= model.lapCount; lap++) {
    const v = value(lap);
    if (v === null) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${x(lap).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  }
  const dots = series.pitLaps
    .map((lap) => {
      const v = value(lap);
      return v === null
        ? ''
        : `<circle cx="${x(lap).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4" class="text-brand-gold" fill="currentColor" data-pit-label="${escapeHtml(inOutLabel(series, lap))}"/>`;
    })
    .join('');
  const what = view === 'positions' ? 'Position' : 'Gap to the leader';
  const name = meta.get(custId)?.name ?? 'This driver';
  return (
    `<svg viewBox="0 0 ${width} ${height}" class="block h-auto w-full text-white" role="img" aria-label="${escapeHtml(`${what} by lap for ${name}`)}">` +
    axis +
    `<g class="${classColour(meta.get(custId)?.className)}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${dots}</g>` +
    '</svg>'
  );
}

// ---- Page wiring ----

const cache = new Map<string, Promise<LapChartPayload>>();

/** Fetches a laps.json address once; a failure is forgotten so Retry asks again. */
export function loadLaps(url: string, fetcher: typeof fetch = fetch): Promise<LapChartPayload> {
  let pending = cache.get(url);
  if (!pending) {
    pending = fetcher(url, { headers: { Accept: 'application/json' } }).then(async (res) => {
      if (!res.ok) throw new Error(`laps.json ${res.status}`);
      return (await res.json()) as LapChartPayload;
    });
    pending.catch(() => cache.delete(url));
    cache.set(url, pending);
  }
  return pending;
}

export function clearLapCache(): void {
  cache.clear();
}

interface PanelState {
  panel: HTMLElement;
  meta: Map<number, DriverMeta>;
  offered: ChartView[];
  chart: ChartView;
  view: ResultsView;
  leadLapOnly: boolean;
  minFinish: number;
  floorSeconds: number;
}

const states = new WeakMap<HTMLElement, PanelState>();

function readMeta(panel: HTMLElement): Map<number, DriverMeta> {
  const raw = panel.querySelector('[data-lap-chart-meta]')?.textContent ?? '[]';
  try {
    const list = JSON.parse(raw) as DriverMeta[];
    return new Map(list.map((m) => [m.cust_id, m]));
  } catch {
    return new Map();
  }
}

function syncLinks(state: PanelState): void {
  const defaultChart = state.offered[0];
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-keep-view]')) {
    const href = link.getAttribute('href');
    if (href) link.setAttribute('href', withViewParams(href, state.view, state.chart, defaultChart));
  }
  // The Session and Class dropdowns navigate to their option values, so those carry the view as well.
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-keep-view]')) {
    for (const option of select.options) option.value = withViewParams(option.value, state.view, state.chart, defaultChart);
    const reset = select.getAttribute('data-filter-default');
    if (reset) select.setAttribute('data-filter-default', withViewParams(reset, state.view, state.chart, defaultChart));
  }
  const next = withViewParams(window.location.pathname + window.location.search, state.view, state.chart, defaultChart);
  window.history.replaceState(window.history.state, '', next + window.location.hash);
}

/** True when a column this wide fits between the anchor's right edge and the window's. */
export function fitsBeside(anchorRight: number, viewportWidth: number, columnWidth: number): boolean {
  return viewportWidth - anchorRight >= columnWidth + VIEWS_GAP_PX;
}

/** Floats the Results | Lap Chart buttons beside the table when they fit there, else puts them above it. */
function placeViewButtons(): void {
  const tabs = document.querySelector<HTMLElement>('[data-results-tabs]');
  const anchor = tabs?.closest<HTMLElement>('[data-results-views-anchor]');
  if (!tabs || !anchor) return;
  // Measured floating; nothing paints until this returns.
  tabs.classList.remove(...VIEWS_INLINE);
  tabs.classList.add(...VIEWS_FLOATING);
  const wide = typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 640px)').matches;
  const floating = wide && fitsBeside(anchor.getBoundingClientRect().right, document.documentElement.clientWidth, tabs.offsetWidth);
  if (!floating) {
    tabs.classList.remove(...VIEWS_FLOATING);
    tabs.classList.add(...VIEWS_INLINE);
  }
  tabs.setAttribute('aria-orientation', floating ? 'vertical' : 'horizontal');
}

function selectTab(state: PanelState, view: ResultsView, focus = false): void {
  state.view = view;
  const results = document.getElementById('results-panel-results');
  for (const tab of document.querySelectorAll<HTMLElement>('[data-results-tab]')) {
    const on = tab.dataset.resultsTab === view;
    tab.setAttribute('aria-selected', String(on));
    tab.setAttribute('tabindex', on ? '0' : '-1');
    if (on) tab.setAttribute('data-active', 'true');
    else tab.removeAttribute('data-active');
    if (on && focus) tab.focus();
  }
  if (results) results.hidden = view !== 'results';
  state.panel.hidden = view !== 'chart';
  if (view === 'chart') void draw(state);
  syncLinks(state);
}

/** Shows Seconds to Floor only on the Lap times view. */
function syncFilterControls(state: PanelState): void {
  for (const el of state.panel.querySelectorAll<HTMLElement>('[data-chart-laps-only]')) {
    const on = state.chart === 'laps';
    el.classList.toggle('hidden', !on);
    el.classList.toggle('flex', on);
  }
}

function showError(panel: HTMLElement, on: boolean): void {
  const error = panel.querySelector<HTMLElement>('[data-lap-chart-error]');
  // `flex` would beat the hidden attribute, so the box is toggled with classes.
  error?.classList.toggle('hidden', !on);
  error?.classList.toggle('flex', on);
}

/** The panel's chart model, for the class shown. */
function modelFor(state: PanelState, data: LapChartPayload): ChartModel {
  const only = state.panel.dataset.classKey === 'all' ? null : new Set(state.meta.keys());
  const starts = new Map<number, number>();
  for (const m of state.meta.values()) if (m.start !== null) starts.set(m.cust_id, m.start);
  return buildChartModel(data.drivers, { onlyCustIds: only, startPositions: starts });
}

async function draw(state: PanelState): Promise<void> {
  const { panel } = state;
  const plot = panel.querySelector<HTMLElement>('[data-lap-chart-plot]');
  const skeleton = panel.querySelector<HTMLElement>('[data-lap-chart-skeleton]');
  const table = panel.querySelector<HTMLTableElement>('[data-lap-chart-table]');
  if (!plot || !panel.dataset.src) return;
  showError(panel, false);
  if (!plot.hasChildNodes()) skeleton?.classList.remove('hidden');
  try {
    const data = await loadLaps(panel.dataset.src);
    const model = modelFor(state, data);
    // The lead lap is the overall leader's, whichever class is shown.
    const leadLapCount = data.drivers.reduce((m, d) => Math.max(m, d.lap_times.length), 0);
    const visible = visibleDrivers(data.drivers, state.meta, {
      leadLapOnly: state.leadLapOnly,
      minFinish: state.minFinish,
      leadLapCount,
    });
    const filters: ChartFilters = { visible, floorSeconds: state.floorSeconds };
    plot.innerHTML =
      renderChartSvg(model, state.chart, state.meta, filters) +
      '<div data-pit-tooltip role="tooltip" class="pointer-events-none absolute z-10 hidden w-max rounded-md bg-brand-ink px-2 py-1 text-[11px] font-semibold text-white shadow-lg ring-1 ring-white/15"></div>';
    plot.setAttribute('aria-label', chartSummary(model, state.chart, state.meta));
    plot.classList.remove('hidden');
    if (table) table.innerHTML = renderDataTable(model, state.chart, state.meta, visible);
  } catch (err) {
    console.error('Failed to load the lap chart:', err);
    plot.classList.add('hidden');
    showError(panel, true);
  } finally {
    skeleton?.classList.add('hidden');
  }
}

function highlight(svg: SVGElement | null, custId: string | null): void {
  if (!svg) return;
  for (const g of svg.querySelectorAll<SVGGElement>('[data-series]')) {
    g.style.opacity = custId === null || g.dataset.series === custId ? '' : DIM;
  }
  for (const g of svg.querySelectorAll<SVGGElement>('[data-dot-series]')) {
    g.style.opacity = custId === null || g.dataset.dotSeries === custId ? '' : DIM;
  }
}

/** Shows a pit dot's In+Out label beside it, inside the plot's box (its nearest positioned ancestor). */
function showPitLabel(dot: SVGCircleElement | null): void {
  const box = dot?.closest<HTMLElement>('[data-lap-chart-plot], [data-driver-chart]');
  const tip = box?.querySelector<HTMLElement>('[data-pit-tooltip]');
  if (!tip || !box || !dot) return;
  tip.textContent = dot.dataset.pitLabel ?? '';
  const dotBox = dot.getBoundingClientRect();
  const frame = box.getBoundingClientRect();
  const x = dotBox.left + dotBox.width / 2 - frame.left;
  const y = dotBox.top - frame.top;
  tip.classList.remove('hidden');
  tip.style.left = `${Math.max(0, Math.min(x - tip.offsetWidth / 2, frame.width - tip.offsetWidth))}px`;
  // Above the dot, or under it near the top edge.
  tip.style.top = `${y > tip.offsetHeight + 8 ? y - tip.offsetHeight - 6 : y + dotBox.height + 6}px`;
}

function hidePitLabels(root: ParentNode): void {
  for (const tip of root.querySelectorAll<HTMLElement>('[data-pit-tooltip]')) tip.classList.add('hidden');
}

/** Reads a stepper's number, clamped to its min and max. */
function stepperValue(input: HTMLInputElement, fallback: number): number {
  const min = Number(input.min) || 1;
  const max = input.max ? Number(input.max) : Infinity;
  const n = Math.floor(Number(input.value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function readFilters(state: PanelState): void {
  const { panel } = state;
  state.leadLapOnly = panel.querySelector<HTMLInputElement>('[data-chart-lead-lap]')?.checked ?? false;
  const min = panel.querySelector<HTMLInputElement>('[data-chart-stepper="min-finish"] [data-chart-stepper-input]');
  if (min) {
    state.minFinish = stepperValue(min, Number(min.max) || Infinity);
    min.value = String(state.minFinish);
  }
  const floor = panel.querySelector<HTMLInputElement>('[data-chart-stepper="floor"] [data-chart-stepper-input]');
  if (floor) {
    state.floorSeconds = stepperValue(floor, DEFAULT_FLOOR_SECONDS);
    floor.value = String(state.floorSeconds);
  }
}

function bindPanel(panel: HTMLElement): void {
  if (panel.hasAttribute('data-lap-chart-init')) return;
  panel.setAttribute('data-lap-chart-init', '');
  const offered = (panel.dataset.kind === 'race' ? CHART_VIEWS : (['laps'] as ChartView[])).slice();
  const state: PanelState = {
    panel,
    meta: readMeta(panel),
    offered,
    chart: readChartView(window.location.search, offered),
    view: readView(window.location.search),
    leadLapOnly: false,
    minFinish: Infinity,
    floorSeconds: DEFAULT_FLOOR_SECONDS,
  };
  states.set(panel, state);
  readFilters(state);

  for (const button of panel.querySelectorAll<HTMLElement>('[data-lap-chart-view]')) {
    const on = button.dataset.lapChartView === state.chart;
    button.setAttribute('aria-pressed', String(on));
    if (on) button.setAttribute('data-active', 'true');
    else button.removeAttribute('data-active');
  }
  syncFilterControls(state);

  panel.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const viewButton = target.closest<HTMLElement>('[data-lap-chart-view]');
    if (viewButton) {
      state.chart = viewButton.dataset.lapChartView as ChartView;
      for (const b of panel.querySelectorAll<HTMLElement>('[data-lap-chart-view]')) {
        const on = b === viewButton;
        b.setAttribute('aria-pressed', String(on));
        if (on) b.setAttribute('data-active', 'true');
        else b.removeAttribute('data-active');
      }
      syncFilterControls(state);
      void draw(state);
      syncLinks(state);
      return;
    }
    const step = target.closest<HTMLElement>('[data-chart-step]');
    if (step) {
      const input = step.closest('[data-chart-stepper]')?.querySelector<HTMLInputElement>('[data-chart-stepper-input]');
      if (input) {
        input.value = String((Math.floor(Number(input.value)) || 0) + Number(step.dataset.chartStep));
        readFilters(state);
        void draw(state);
      }
      return;
    }
    if (target.closest('[data-lap-chart-retry]')) return void draw(state);
    const series = target.closest<SVGGElement>('[data-series]');
    const svg = panel.querySelector<SVGElement>('[data-lap-chart-plot] svg');
    if (series && svg) {
      const pinned = svg.dataset.pinned === series.dataset.series ? null : (series.dataset.series ?? null);
      if (pinned) svg.dataset.pinned = pinned;
      else delete svg.dataset.pinned;
      highlight(svg, pinned);
    }
  });
  panel.addEventListener('change', (e) => {
    const target = e.target as HTMLElement;
    if (target.matches('[data-chart-lead-lap], [data-chart-stepper-input]')) {
      readFilters(state);
      void draw(state);
    }
  });
  const plot = panel.querySelector<HTMLElement>('[data-lap-chart-plot]');
  const onEnter = (e: Event) => {
    const series = (e.target as Element).closest?.<SVGGElement>('[data-series]');
    if (series) highlight(plot?.querySelector('svg') ?? null, series.dataset.series ?? null);
  };
  const onLeave = () => {
    const svg = plot?.querySelector<SVGElement>('svg') ?? null;
    highlight(svg, svg?.dataset.pinned ?? null);
  };
  plot?.addEventListener('pointerover', onEnter);
  plot?.addEventListener('focusin', onEnter);
  plot?.addEventListener('pointerleave', onLeave);
  plot?.addEventListener('focusout', onLeave);

  if (state.view === 'chart') selectTab(state, 'chart');
}

function currentState(): PanelState | null {
  const panel = document.querySelector<HTMLElement>('[data-lap-chart]');
  return panel ? (states.get(panel) ?? null) : null;
}

/** An expanded row's gap and position charts for its driver. */
async function drawDriverCharts(mount: HTMLElement): Promise<void> {
  const state = currentState();
  const custId = Number(mount.dataset.custId);
  if (!state?.panel.dataset.src) return;
  const boxes = mount.querySelectorAll<HTMLElement>('[data-driver-chart]');
  try {
    const data = await loadLaps(state.panel.dataset.src);
    const model = modelFor(state, data);
    for (const box of boxes) {
      const view = box.dataset.driverChart === 'positions' ? 'positions' : 'gaps';
      const svg = renderDriverChartSvg(model, custId, view, state.meta);
      box.classList.add('relative');
      box.innerHTML = svg
        ? svg +
          '<div data-pit-tooltip role="tooltip" class="pointer-events-none absolute z-10 hidden w-max rounded-md bg-brand-ink px-2 py-1 text-[11px] font-semibold text-white shadow-lg ring-1 ring-white/15"></div>'
        : '<p class="text-white/40">No laps for this driver.</p>';
    }
  } catch (err) {
    console.error('Failed to load the driver charts:', err);
    for (const box of boxes) box.innerHTML = '<p class="text-white/40">Couldn’t load the laps.</p>';
  }
}

async function confirmDelete(dialog: HTMLDialogElement): Promise<void> {
  const error = dialog.querySelector<HTMLElement>('[data-lap-chart-delete-error]');
  const confirm = dialog.querySelector<HTMLButtonElement>('[data-lap-chart-delete-confirm]');
  if (confirm) confirm.disabled = true;
  try {
    const res = await fetch(dialog.dataset.api ?? '', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        intent: 'delete',
        subsession_id: Number(dialog.dataset.subsessionId),
        session: dialog.dataset.session,
        race_number: Number(dialog.dataset.raceNumber),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !body.ok) throw new Error(body.error ?? 'Couldn’t delete the lap chart — try again.');
    window.location.replace(withViewParams(window.location.pathname + window.location.search, 'results', 'gaps', 'gaps'));
  } catch (err) {
    if (error) {
      error.textContent = err instanceof Error ? err.message : 'Couldn’t delete the lap chart — try again.';
      error.hidden = false;
    }
    if (confirm) confirm.disabled = false;
  }
}

let documentBound = false;

export function initLapCharts(): void {
  for (const panel of document.querySelectorAll<HTMLElement>('[data-lap-chart]')) bindPanel(panel);
  placeViewButtons();
  if (documentBound) return;
  documentBound = true;

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const tab = target.closest<HTMLElement>('[data-results-tab]');
    if (tab) {
      const state = currentState();
      if (!state) return;
      e.preventDefault();
      selectTab(state, tab.dataset.resultsTab === 'chart' ? 'chart' : 'results');
      return;
    }
    if (target.closest('[data-open-lap-chart-delete]')) {
      document.querySelector<HTMLDialogElement>('[data-lap-chart-delete-dialog]')?.showModal();
      return;
    }
    const dialog = target.closest<HTMLDialogElement>('[data-lap-chart-delete-dialog]');
    if (dialog && target.closest('[data-lap-chart-delete-cancel]')) dialog.close();
    if (dialog && target.closest('[data-lap-chart-delete-confirm]')) void confirmDelete(dialog);
  });

  document.addEventListener('keydown', (e) => {
    const tab = (e.target as HTMLElement).closest?.<HTMLElement>('[data-results-tab]');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const state = currentState();
    if (!state) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 'results' : e.key === 'End' ? 'chart' : tab.dataset.resultsTab === 'chart' ? 'results' : 'chart';
    selectTab(state, next, true);
  });

  // Pit stop labels, on the panel's chart and on a row's driver charts.
  document.addEventListener('pointerover', (e) => {
    const dot = (e.target as Element).closest?.<SVGCircleElement>('circle[data-pit-label]') ?? null;
    if (dot) showPitLabel(dot);
    else hidePitLabels(document);
  });

  document.addEventListener('row:expand', (e) => {
    const mount = (e.target as HTMLElement).querySelector?.<HTMLElement>('[data-lap-strip]');
    if (mount) void drawDriverCharts(mount);
  });

  window.addEventListener('resize', placeViewButtons);
}

// Bound now and on every astro:page-load, which the fragment loader dispatches after inserting the fragment.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initLapCharts();
  document.addEventListener('astro:page-load', initLapCharts);
}
