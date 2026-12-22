/**
 * The results page's lap chart (C4, C5, C7; FR3, BR2.2, BR2.5, BR4.4): the Results | Lap Chart tabs, the
 * chart's Gaps, Positions and Lap times views drawn as SVG, the lap strip in an expanded row, and full-admin
 * Delete. The page's lap data comes from laps.json, fetched once per address. ?view= and ?chart= live only in
 * the address bar and in the session and class links (replaceState), never in the server's cache key.
 * Colours come from theme tokens through currentColor, so both themes work.
 */
import { CLASS_BADGE_COLOR } from '../lib/classColors';
import {
  GAP_BAND,
  buildChartModel,
  formatGap,
  formatLapTime,
  lapStrip,
  type ChartModel,
  type DriverSeries,
} from '../lib/lapCharts/chartModel';
import type { DriverLaps, LapChartPayload } from '../lib/lapCharts/types';

export type ResultsView = 'results' | 'chart';
export type ChartView = 'gaps' | 'positions' | 'laps';

export interface DriverMeta {
  cust_id: number;
  name: string;
  short: string;
  className: string | null;
  car: string | null;
  start: number | null;
}

const CHART_VIEWS: readonly ChartView[] = ['gaps', 'positions', 'laps'];
const HEIGHT = 320;
const PAD = { left: 44, right: 120, top: 14, bottom: 30 };
/** Height of the "+60 s / lapped" band under the gaps plot. */
const BAND = 28;
const LAP_WIDTH = 22;
const DIM = '0.12';
/** The selected and unselected tab marker, as ResultsTabs.astro renders them. */
const TAB_ON = ['border-brand-primary', 'text-white'];
const TAB_OFF = ['border-transparent', 'text-white/50'];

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
export function withViewParams(
  href: string,
  view: ResultsView,
  chart: ChartView,
  defaultChart: ChartView,
): string {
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

function plotFor(model: ChartModel, view: ChartView): Plot {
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
    for (let p = 1; p <= count; p += count > 20 ? 5 : count > 10 ? 2 : 1)
      ticks += tick(PAD.top + (p - 1) * step, `P${p}`);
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

  // Lap times: fastest at the top, clipped laps at the 107% line.
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of model.series) {
    for (const p of s.lapTimes) {
      if (p.display === null) continue;
      lo = Math.min(lo, p.display);
      hi = Math.max(hi, p.display);
    }
  }
  if (!Number.isFinite(lo)) {
    lo = 0;
    hi = 1;
  }
  if (hi === lo) hi = lo + 1;
  const scale = (t: number) => PAD.top + ((t - lo) / (hi - lo)) * (bottom - PAD.top);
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
      return p && p.display !== null ? scale(p.display) : null;
    },
  };
}

/** The SVG for one view: a line per driver in its class colour, gold pit dots and end labels. */
export function renderChartSvg(
  model: ChartModel,
  view: ChartView,
  meta: ReadonlyMap<number, DriverMeta>,
): string {
  const plot = plotFor(model, view);
  const bottom = HEIGHT - PAD.bottom;
  let xTicks = '';
  const every = model.lapCount > 40 ? 10 : model.lapCount > 15 ? 5 : 1;
  for (let lap = plot.firstLap; lap <= model.lapCount; lap++) {
    if (lap % every !== 0 && lap !== plot.firstLap) continue;
    xTicks += `<text x="${plot.x(lap)}" y="${bottom + 18}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.45">${lap === 0 ? 'Start' : lap}</text>`;
  }
  const lines = model.series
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
      const dots = s.pitLaps
        .map((lap) => {
          const y = plot.y(s, lap);
          return y === null
            ? ''
            : `<circle cx="${plot.x(lap).toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" class="text-brand-gold" fill="currentColor"><title>Pit stop, lap ${lap}</title></circle>`;
        })
        .join('');
      const end = last
        ? `<text x="${(last.x + 6).toFixed(1)}" y="${(last.y + 3).toFixed(1)}" font-size="10" fill="currentColor">${escapeHtml(label)}</text>`
        : '';
      return (
        `<g data-series="${s.cust_id}" class="${classColour(m?.className)}" tabindex="0" role="listitem" aria-label="${escapeHtml(m?.name ?? label)}">` +
        `<title>${escapeHtml(m?.name ?? label)}</title>` +
        `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="${d}" fill="none" stroke="transparent" stroke-width="10"/>` +
        dots +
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
    '</svg>'
  );
}

/** One-sentence label for the plot's role="img". */
export function chartSummary(
  model: ChartModel,
  view: ChartView,
  meta: ReadonlyMap<number, DriverMeta>,
): string {
  const what = view === 'gaps' ? 'Gap to the leader' : view === 'positions' ? 'Position' : 'Lap times';
  const names = model.series.map(
    (s) => meta.get(s.cust_id)?.name ?? (s.car_number ? `#${s.car_number}` : 'Driver'),
  );
  const leader = model.series.find((s) => s.positions[model.lapCount] === 1);
  const leaderName = leader ? (meta.get(leader.cust_id)?.name ?? null) : null;
  return `${what} by lap for ${names.length} drivers over ${model.lapCount} laps${leaderName ? `; ${leaderName} led at the end` : ''}. The table below lists every value.`;
}

/** The hidden table's rows: one per driver, a cell per lap, for the view shown. */
export function renderDataTable(
  model: ChartModel,
  view: ChartView,
  meta: ReadonlyMap<number, DriverMeta>,
): string {
  const first = view === 'laps' ? 1 : 0;
  const head = ['<th scope="col">Driver</th>'];
  for (let lap = first; lap <= model.lapCount; lap++)
    head.push(`<th scope="col">${lap === 0 ? 'Start' : `Lap ${lap}`}</th>`);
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
  const rows = model.series.map((s) => {
    const name = meta.get(s.cust_id)?.name ?? (s.car_number ? `#${s.car_number}` : 'Driver');
    const cells = [];
    for (let lap = first; lap <= model.lapCount; lap++) cells.push(`<td>${escapeHtml(cell(s, lap))}</td>`);
    return `<tr><th scope="row">${escapeHtml(name)}</th>${cells.join('')}</tr>`;
  });
  const caption =
    view === 'gaps' ? 'Gap to the leader by lap' : view === 'positions' ? 'Positions by lap' : 'Lap times';
  return `<caption>${caption}</caption><thead><tr>${head.join('')}</tr></thead><tbody>${rows.join('')}</tbody>`;
}

const STRIP_CLASS: Record<string, string> = {
  best: 'text-brand-blue',
  pit: 'text-brand-gold',
  contact: 'text-brand-pink',
  off: 'text-brand-pink',
  normal: 'text-white/40',
  none: 'text-white/10',
};

/** The expanded row's strip: one bar per lap, taller meaning faster (C7). */
export function renderStripSvg(driver: DriverLaps): string {
  const bars = lapStrip(driver);
  const barW = 8;
  const gap = 2;
  const h = 44;
  const width = Math.max(1, bars.length * (barW + gap));
  const rects = bars
    .map((b, i) => {
      const barH = b.display === null ? 3 : Math.max(3, b.height * h);
      const notes = [
        b.kind === 'pit' ? 'pit stop' : '',
        b.kind === 'contact' ? 'contact' : '',
        b.kind === 'off' ? 'off track' : '',
        b.clipped ? 'slow lap, cut short' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const title = `Lap ${b.lap}: ${b.time > 0 ? formatLapTime(b.time) : 'no time'}${notes ? ` · ${notes}` : ''}${b.kind === 'best' ? ' · best' : ''}`;
      const opacity = b.kind === 'off' ? ' fill-opacity="0.5"' : '';
      return `<rect x="${i * (barW + gap)}" y="${(h - barH).toFixed(1)}" width="${barW}" height="${barH.toFixed(1)}" rx="1" class="${STRIP_CLASS[b.kind]}" fill="currentColor"${opacity}><title>${escapeHtml(title)}</title></rect>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${width} ${h}" width="${width}" height="${h}" role="img" aria-label="Lap times for each lap, taller is faster">${rects}</svg>`;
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
    for (const option of select.options)
      option.value = withViewParams(option.value, state.view, state.chart, defaultChart);
    const reset = select.getAttribute('data-filter-default');
    if (reset)
      select.setAttribute(
        'data-filter-default',
        withViewParams(reset, state.view, state.chart, defaultChart),
      );
  }
  const next = withViewParams(
    window.location.pathname + window.location.search,
    state.view,
    state.chart,
    defaultChart,
  );
  window.history.replaceState(window.history.state, '', next + window.location.hash);
}

function selectTab(state: PanelState, view: ResultsView, focus = false): void {
  state.view = view;
  const results = document.getElementById('results-panel-results');
  for (const tab of document.querySelectorAll<HTMLElement>('[data-results-tab]')) {
    const on = tab.dataset.resultsTab === view;
    tab.setAttribute('aria-selected', String(on));
    tab.setAttribute('tabindex', on ? '0' : '-1');
    tab.classList.remove(...(on ? TAB_OFF : TAB_ON));
    tab.classList.add(...(on ? TAB_ON : TAB_OFF));
    if (on && focus) tab.focus();
  }
  if (results) results.hidden = view !== 'results';
  state.panel.hidden = view !== 'chart';
  if (view === 'chart') void draw(state);
  syncLinks(state);
}

async function draw(state: PanelState): Promise<void> {
  const { panel } = state;
  const plot = panel.querySelector<HTMLElement>('[data-lap-chart-plot]');
  const skeleton = panel.querySelector<HTMLElement>('[data-lap-chart-skeleton]');
  const error = panel.querySelector<HTMLElement>('[data-lap-chart-error]');
  const table = panel.querySelector<HTMLTableElement>('[data-lap-chart-table]');
  if (!plot || !panel.dataset.src) return;
  if (error) error.hidden = true;
  if (!plot.hasChildNodes()) skeleton?.classList.remove('hidden');
  try {
    const data = await loadLaps(panel.dataset.src);
    const only = panel.dataset.classKey === 'all' ? null : new Set(state.meta.keys());
    const starts = new Map<number, number>();
    for (const m of state.meta.values()) if (m.start !== null) starts.set(m.cust_id, m.start);
    const model = buildChartModel(data.drivers, { onlyCustIds: only, startPositions: starts });
    plot.innerHTML = renderChartSvg(model, state.chart, state.meta);
    plot.setAttribute('aria-label', chartSummary(model, state.chart, state.meta));
    plot.classList.remove('hidden');
    if (table) table.innerHTML = renderDataTable(model, state.chart, state.meta);
  } catch (err) {
    console.error('Failed to load the lap chart:', err);
    plot.classList.add('hidden');
    if (error) error.hidden = false;
  } finally {
    skeleton?.classList.add('hidden');
  }
}

function highlight(svg: SVGElement | null, custId: string | null): void {
  if (!svg) return;
  for (const g of svg.querySelectorAll<SVGGElement>('[data-series]')) {
    g.style.opacity = custId === null || g.dataset.series === custId ? '' : DIM;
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
  };
  states.set(panel, state);

  for (const button of panel.querySelectorAll<HTMLElement>('[data-lap-chart-view]')) {
    const on = button.dataset.lapChartView === state.chart;
    button.setAttribute('aria-pressed', String(on));
    if (on) button.setAttribute('data-active', 'true');
    else button.removeAttribute('data-active');
  }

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
      void draw(state);
      syncLinks(state);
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

async function drawStrip(mount: HTMLElement): Promise<void> {
  const panel = document.querySelector<HTMLElement>('[data-lap-chart]');
  const plot = mount.querySelector<HTMLElement>('[data-lap-strip-plot]');
  const custId = Number(mount.dataset.custId);
  if (!panel?.dataset.src || !plot) return;
  try {
    const data = await loadLaps(panel.dataset.src);
    const driver = data.drivers.find((d) => d.cust_id === custId);
    plot.innerHTML = driver
      ? renderStripSvg(driver)
      : '<p class="text-white/40">No laps for this driver.</p>';
  } catch (err) {
    console.error('Failed to load the lap strip:', err);
    plot.innerHTML = '<p class="text-white/40">Couldn’t load the laps.</p>';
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
    window.location.replace(
      withViewParams(window.location.pathname + window.location.search, 'results', 'gaps', 'gaps'),
    );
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
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const state = currentState();
    if (!state) return;
    e.preventDefault();
    const next =
      e.key === 'Home'
        ? 'results'
        : e.key === 'End'
          ? 'chart'
          : tab.dataset.resultsTab === 'chart'
            ? 'results'
            : 'chart';
    selectTab(state, next, true);
  });

  document.addEventListener('row:expand', (e) => {
    const mount = (e.target as HTMLElement).querySelector?.<HTMLElement>('[data-lap-strip]');
    if (mount) void drawStrip(mount);
  });
}

// Bound now and on every astro:page-load, which the fragment loader dispatches after inserting the fragment.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initLapCharts();
  document.addEventListener('astro:page-load', initLapCharts);
}
