/**
 * The results page's lap chart (C4, C5, C7; FR3, BR4.4): the Results | Lap Chart buttons, the Gaps, Positions
 * and Lap times graphs drawn as SVG at the frame's width (never a sideways scroll) with their filters, hover
 * labels for pit stops and the nearest lap on a line, a driver's charts in an expanded row, and full-admin
 * Delete. laps.json is fetched once per address. ?view= and ?chart= live only in the address bar and the
 * session and class links, never in the server's cache key. Colours follow theme tokens via currentColor.
 */
import { CLASS_BADGE_COLOR } from '../lib/classColors';
import { buildChartModel, formatGap, formatLapTime, type ChartModel, type DriverSeries } from '../lib/lapCharts/chartModel';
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
  /** The team raced for and its primary colour (#rrggbb), for Line Color by Team. */
  team?: string | null;
  teamColour?: string | null;
}

/** Line Color: the driver's class colour (default), their team's primary colour, or one colour per finishing place. */
export type LineColour = 'class' | 'team' | 'driver';
const LINE_COLOURS: readonly LineColour[] = ['class', 'team', 'driver'];

/**
 * By Driver colours, one per finishing place up to the 60-car grid, the same in every race: gold, silver and
 * bronze (theme tokens) for the podium, then 57 hues spread by the golden angle so neighbours differ.
 */
export const DRIVER_COLOURS: readonly string[] = Array.from({ length: 60 }, (_, i) => {
  if (i < 3) return '';
  const hue = Math.round((200 + i * 137.508) % 360);
  return `hsl(${hue} ${68 + (i % 3) * 10}% ${52 + (i % 2) * 12}%)`;
});
const PODIUM_CLASSES = ['text-brand-gold', 'text-brand-silver', 'text-brand-bronze'];
const HEX = /^#[0-9a-f]{6}$/i;

/** The colour attributes for a driver's line: a theme class, or an SVG `color` (which sets currentColor). */
export function lineColourAttrs(m: DriverMeta | undefined, mode: LineColour): { cls: string; color: string | null } {
  if (mode === 'team') {
    const hex = m?.teamColour ?? null;
    return hex && HEX.test(hex) ? { cls: '', color: hex.toLowerCase() } : { cls: 'text-white/50', color: null };
  }
  if (mode === 'driver' && m?.finish) {
    const i = (m.finish - 1) % DRIVER_COLOURS.length;
    return i < 3 ? { cls: PODIUM_CLASSES[i], color: null } : { cls: '', color: DRIVER_COLOURS[i] };
  }
  return { cls: classColour(m?.className), color: null };
}

/** The line colour as attribute text for a <g>, with extra classes. */
function colourAttrText(m: DriverMeta | undefined, mode: LineColour, extra = ''): string {
  const { cls, color } = lineColourAttrs(m, mode);
  return ` class="${[extra, cls].filter(Boolean).join(' ')}"${color ? ` color="${escapeHtml(color)}"` : ''}`;
}

/** What the chart filters leave on screen. */
export interface ChartFilters {
  /** Drivers to draw; null draws everyone. */
  visible: ReadonlySet<number> | null;
  /** Gaps and Lap times: how many seconds below the top the chart's floor sits; lines past it run off. */
  floorSeconds?: number;
  /** Pixel width to draw at (the frame's width); the chart never scrolls sideways. */
  width?: number;
  /** How lines are coloured; by class when left out. */
  lineColour?: LineColour;
}

/** Seconds to Floor defaults: 10 s below the fastest lap, 120 s behind the leader. */
export const DEFAULT_FLOOR_SECONDS = 10;
export const DEFAULT_GAP_FLOOR_SECONDS = 120;
export type FloorView = 'gaps' | 'laps';

export function defaultFloor(view: ChartView): number {
  return view === 'gaps' ? DEFAULT_GAP_FLOOR_SECONDS : DEFAULT_FLOOR_SECONDS;
}

const CHART_VIEWS: readonly ChartView[] = ['gaps', 'positions', 'laps'];
const HEIGHT = 640;
const PAD = { left: 52, top: 14, bottom: 30 };
/** Room for the end-of-line names: less on a phone. */
const padRight = (width: number) => (width < 560 ? 64 : 120);
const DEFAULT_WIDTH = 960;
const MIN_WIDTH = 240;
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

export interface Plot {
  width: number;
  x: (lap: number) => number;
  /** Y for the series on a lap (below `bottom` when past the floor), or null for no point. */
  y: (series: DriverSeries, lap: number) => number | null;
  firstLap: number;
  lapCount: number;
  /** The plot area: lines are clipped to it, so a line past the floor runs off the bottom. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  axis: string;
}

/** Seconds as an axis label: whole seconds, or one decimal when the step needs it. */
function secondsLabel(tenThousandths: number): string {
  const sec = tenThousandths / 10000;
  return Number.isInteger(sec) ? String(sec) : sec.toFixed(1);
}

/** The geometry of one graph at a width: its axes and where each driver's point on each lap sits. */
export function chartGeometry(model: ChartModel, view: ChartView, filters: ChartFilters = { visible: null }): Plot {
  const firstLap = view === 'laps' ? 1 : 0;
  const lapSpan = Math.max(1, model.lapCount - firstLap);
  const width = Math.max(MIN_WIDTH, Math.round(filters.width ?? DEFAULT_WIDTH));
  const left = PAD.left;
  const right = width - padRight(width);
  const top = PAD.top;
  const bottom = HEIGHT - PAD.bottom;
  const x = (lap: number) => left + ((lap - firstLap) / lapSpan) * (right - left);
  const tick = (y: number, label: string) =>
    `<line x1="${left}" x2="${right}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.08"/>` +
    `<text x="${left - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="currentColor" fill-opacity="0.45">${escapeHtml(label)}</text>`;
  const base = { width, x, firstLap, lapCount: model.lapCount, left, right, top, bottom };
  let ticks = '';

  if (view === 'positions') {
    const count = Math.max(1, model.series.length);
    const step = (bottom - top) / Math.max(1, count - 1);
    for (let p = 1; p <= count; p += count > 20 ? 5 : count > 10 ? 2 : 1) ticks += tick(top + (p - 1) * step, `P${p}`);
    return {
      ...base,
      axis: ticks,
      y: (s, lap) => (s.positions[lap] == null ? null : top + ((s.positions[lap] as number) - 1) * step),
    };
  }

  const floor = Math.max(1, filters.floorSeconds ?? defaultFloor(view)) * 10000;

  if (view === 'gaps') {
    // The leader on top, the floor Seconds to Floor behind; lapped and far-behind drivers run off the bottom.
    const scale = (gap: number) => top + (gap / floor) * (bottom - top);
    for (let i = 0; i <= 4; i++) {
      const gap = (floor * i) / 4;
      ticks += tick(scale(gap), i === 0 ? 'Leader' : `+${secondsLabel(gap)}s`);
    }
    return {
      ...base,
      axis: ticks,
      y: (s, lap) => {
        const point = s.gaps[lap];
        return !point || point.gap === null ? null : scale(point.gap);
      },
    };
  }

  // Lap times: the fastest lap shown at the top, the floor Seconds to Floor slower; slower laps run off it.
  let lo = Infinity;
  for (const s of model.series) {
    if (filters.visible && !filters.visible.has(s.cust_id)) continue;
    for (const p of s.lapTimes) if (p.time > 0) lo = Math.min(lo, p.time);
  }
  if (!Number.isFinite(lo)) lo = 0;
  const scale = (t: number) => top + ((t - lo) / floor) * (bottom - top);
  for (let i = 0; i <= 4; i++) {
    const t = lo + (floor * i) / 4;
    ticks += tick(scale(t), formatLapTime(Math.round(t)));
  }
  return {
    ...base,
    axis: ticks,
    y: (s, lap) => {
      const p = s.lapTimes[lap - 1];
      return p && p.time > 0 ? scale(p.time) : null;
    },
  };
}

/** The lap whose point is nearest an x in the chart's own units. */
export function nearestLap(plot: Pick<Plot, 'x' | 'firstLap' | 'lapCount' | 'left' | 'right'>, svgX: number): number {
  const span = Math.max(1, plot.lapCount - plot.firstLap);
  const lap = Math.round(plot.firstLap + ((svgX - plot.left) / (plot.right - plot.left)) * span);
  return Math.max(plot.firstLap, Math.min(plot.lapCount, lap));
}

/** A line's value on a lap, as its hover label shows it: the gap, the position or the lap time. */
export function valueLabel(series: DriverSeries, view: ChartView, lap: number): string | null {
  if (view === 'positions') return series.positions[lap] == null ? null : `P${series.positions[lap]}`;
  if (view === 'gaps') {
    const g = series.gaps[lap]?.gap;
    return g == null ? null : g === 0 ? 'Leader' : formatGap(g);
  }
  const p = series.lapTimes[lap - 1];
  return p && p.time > 0 ? formatLapTime(p.time) : null;
}

/** "Name · Lap 12 · +4.213" for the point nearest svgX on a line, or null off the plot or without a value. */
export function hoverPoint(
  plot: Plot,
  series: DriverSeries,
  view: ChartView,
  svgX: number,
  name: string,
): { x: number; y: number; label: string } | null {
  const lap = nearestLap(plot, svgX);
  const y = plot.y(series, lap);
  const value = valueLabel(series, view, lap);
  if (y === null || value === null || y < plot.top - 4 || y > plot.bottom + 4) return null;
  return { x: plot.x(lap), y, label: `${name} · ${lap === 0 ? 'Start' : `Lap ${lap}`} · ${value}` };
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
  filters: ChartFilters = { visible: null },
): string {
  const plot = chartGeometry(model, view, filters);
  const bottom = plot.bottom;
  let xTicks = '';
  const every = model.lapCount > 40 ? 10 : model.lapCount > 15 ? 5 : 1;
  for (let lap = plot.firstLap; lap <= model.lapCount; lap++) {
    if (lap % every !== 0 && lap !== plot.firstLap) continue;
    xTicks += `<text x="${plot.x(lap).toFixed(1)}" y="${bottom + 18}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.45">${lap === 0 ? 'Start' : lap}</text>`;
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
        // No focus outline: a clicked line stays highlighted, and keyboard focus highlights it the same way.
        `<g data-series="${s.cust_id}"${colourAttrText(m, filters.lineColour ?? 'class', 'outline-none')} tabindex="0" role="listitem" aria-label="${escapeHtml(m?.name ?? label)}">` +
        `<title>${escapeHtml(m?.name ?? label)}</title>` +
        `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="${d}" fill="none" stroke="transparent" stroke-width="10"/>` +
        end +
        '</g>'
      );
    })
    .join('');
  // Lines, names and pit dots are clipped to the plot area (with room for a stroke at the edges), so a line
  // past the floor runs off the bottom instead of flattening onto it.
  const clip = `<clipPath id="lap-chart-clip"><rect x="0" y="${plot.top - 4}" width="${plot.width}" height="${plot.bottom - plot.top + 8}"/></clipPath>`;
  return (
    `<svg viewBox="0 0 ${plot.width} ${HEIGHT}" width="${plot.width}" height="${HEIGHT}" class="block max-w-full text-white" data-view="${view}" aria-hidden="true">` +
    `<defs>${clip}</defs>` +
    plot.axis +
    xTicks +
    `<g clip-path="url(#lap-chart-clip)"><g role="list">${lines}</g>${dotLayer}</g>` +
    HOVER_DOT +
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

/** The hover label box for pit stops and line points; lapChart.ts fills and places it. */
const TOOLTIP =
  '<div data-chart-tooltip role="tooltip" class="pointer-events-none absolute z-10 hidden w-max rounded-md bg-brand-ink px-2 py-1 text-[11px] font-semibold text-white shadow-lg ring-1 ring-white/15"></div>';

/** The dot that marks the nearest point on a hovered line; lapChart.ts moves and colours it. */
const HOVER_DOT = '<circle data-hover-dot r="5" fill="currentColor" class="hidden" pointer-events="none"/>';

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
  lineColour: LineColour = 'class',
): string | null {
  const series = model.series.find((s) => s.cust_id === custId);
  if (!series || model.lapCount === 0) return null;
  const g = driverChartGeometry(model, series, view);
  const { width, height, left, right } = MINI;
  let axis = '';
  for (const v of [g.lo, (g.lo + g.hi) / 2, g.hi]) {
    const y = g.y(v).toFixed(1);
    axis +=
      `<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="currentColor" stroke-opacity="0.08"/>` +
      `<text x="${left - 6}" y="${(g.y(v) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="currentColor" fill-opacity="0.45">${escapeHtml(g.axisLabel(v))}</text>`;
  }
  const every = model.lapCount > 40 ? 10 : model.lapCount > 15 ? 5 : 1;
  for (let lap = 0; lap <= model.lapCount; lap += every) {
    axis += `<text x="${g.x(lap).toFixed(1)}" y="${height - 6}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.45">${lap === 0 ? 'Start' : lap}</text>`;
  }
  let d = '';
  let pen = false;
  for (let lap = 0; lap <= model.lapCount; lap++) {
    const y = g.plot.y(series, lap);
    if (y === null) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${g.x(lap).toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  }
  const dots = series.pitLaps
    .map((lap) => {
      const y = g.plot.y(series, lap);
      return y === null
        ? ''
        : `<circle cx="${g.x(lap).toFixed(1)}" cy="${y.toFixed(1)}" r="4" class="text-brand-gold" fill="currentColor" data-pit-label="${escapeHtml(inOutLabel(series, lap))}"/>`;
    })
    .join('');
  const what = view === 'positions' ? 'Position' : 'Gap to the leader';
  const name = meta.get(custId)?.name ?? 'This driver';

  return (
    `<svg viewBox="0 0 ${width} ${height}" class="block h-auto w-full text-white" role="img" aria-label="${escapeHtml(`${what} by lap for ${name}`)}">` +
    axis +
    `<g${colourAttrText(meta.get(custId), lineColour)} data-series="${custId}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="${d}" fill="none" stroke="transparent" stroke-width="10"/></g>` +
    dots +
    HOVER_DOT +
    '</svg>'
  );
}

/** A row chart's scale: its own range (P1 to the last place, or the leader to the driver's largest gap). */
export function driverChartGeometry(
  model: ChartModel,
  series: DriverSeries,
  view: 'gaps' | 'positions',
): { plot: Plot; x: (lap: number) => number; y: (v: number) => number; lo: number; hi: number; axisLabel: (v: number) => string } {
  const { width, height, left, right, top, bottom } = MINI;
  const plotBottom = height - bottom;
  const x = (lap: number) => left + (lap / Math.max(1, model.lapCount)) * (width - left - right);
  let lo = 0;
  let hi = 0;
  if (view === 'positions') {
    lo = 1;
    hi = Math.max(2, model.series.length);
  } else {
    for (const g of series.gaps) if (g.gap !== null) hi = Math.max(hi, g.gap);
    if (hi === 0) hi = 10000;
  }
  const y = (v: number) => top + ((v - lo) / (hi - lo)) * (plotBottom - top);
  const plot: Plot = {
    width,
    x,
    firstLap: 0,
    lapCount: model.lapCount,
    left,
    right: width - right,
    top,
    bottom: plotBottom,
    axis: '',
    y: (s, lap) => {
      const v = view === 'positions' ? s.positions[lap] : s.gaps[lap]?.gap;
      return v == null ? null : y(v);
    },
  };
  const axisLabel = (v: number) => (view === 'positions' ? `P${Math.round(v)}` : v === 0 ? 'Leader' : formatGap(v));
  return { plot, x, y, lo, hi, axisLabel };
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
  /** Seconds to Floor, kept apart for Gaps and Lap times. */
  floor: Record<FloorView, number>;
  /** The width the chart was last drawn at, so a resize redraws only when it changed. */
  drawnWidth: number;
  lineColour: LineColour;
  /** Drivers unticked in the list under the chart: never drawn, whatever the filters say. */
  unticked: Set<number>;
}

/** Each drawn chart's lookup from a line and a pointer x to the nearest point and its label. */
type HoverLookup = (custId: number, svgX: number) => { x: number; y: number; label: string } | null;
const hoverLookups = new WeakMap<SVGSVGElement, HoverLookup>();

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
/** Shows Seconds to Floor on Gaps and Lap times, holding that graph's own value. */
function syncFilterControls(state: PanelState): void {
  const graph = state.panel.querySelector<HTMLSelectElement>('[data-lap-chart-graph]');
  if (graph) graph.value = state.chart;
  const hasFloor = state.chart !== 'positions';
  for (const el of state.panel.querySelectorAll<HTMLElement>('[data-chart-has-floor]')) {
    el.classList.toggle('hidden', !hasFloor);
    el.classList.toggle('flex', hasFloor);
  }
  const floor = state.panel.querySelector<HTMLInputElement>('[data-chart-stepper="floor"] [data-chart-stepper-input]');
  if (floor && hasFloor) floor.value = String(state.floor[state.chart as FloorView]);
}

/** The chart frame's width, for drawing without a sideways scroll. */
function frameWidth(panel: HTMLElement): number {
  return panel.querySelector<HTMLElement>('[data-lap-chart-frame]')?.clientWidth || 0;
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
    for (const id of state.unticked) visible.delete(id);
    const width = frameWidth(panel) || undefined;
    const filters: ChartFilters = {
      visible,
      lineColour: state.lineColour,
      floorSeconds: state.chart === 'positions' ? undefined : state.floor[state.chart],
      width,
    };
    plot.innerHTML = renderChartSvg(model, state.chart, state.meta, filters) + TOOLTIP;
    state.drawnWidth = width ?? 0;
    const svg = plot.querySelector('svg');
    if (svg) {
      const geometry = chartGeometry(model, state.chart, filters);
      const view = state.chart;
      hoverLookups.set(svg, (custId, svgX) => {
        const series = model.series.find((s) => s.cust_id === custId);
        if (!series || (visible && !visible.has(custId))) return null;
        const m = state.meta.get(custId);
        return hoverPoint(geometry, series, view, svgX, m?.short || (series.car_number ? `#${series.car_number}` : 'Driver'));
      });
    }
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

/** Shows a label above an anchor (a pit dot or the hover dot), inside its chart box. */
function showLabel(anchor: Element, text: string): void {
  const box = anchor.closest<HTMLElement>('[data-lap-chart-plot], [data-driver-chart]');
  const tip = box?.querySelector<HTMLElement>('[data-chart-tooltip]');
  if (!tip || !box) return;
  tip.textContent = text;
  const dotBox = anchor.getBoundingClientRect();
  const frame = box.getBoundingClientRect();
  const x = dotBox.left + dotBox.width / 2 - frame.left;
  const y = dotBox.top - frame.top;
  tip.classList.remove('hidden');
  tip.style.left = `${Math.max(0, Math.min(x - tip.offsetWidth / 2, frame.width - tip.offsetWidth))}px`;
  // Above the dot, or under it near the top edge.
  tip.style.top = `${y > tip.offsetHeight + 8 ? y - tip.offsetHeight - 6 : y + dotBox.height + 6}px`;
}

let labelShown = false;

function hideLabels(): void {
  if (!labelShown) return;
  labelShown = false;
  for (const tip of document.querySelectorAll<HTMLElement>('[data-chart-tooltip]')) tip.classList.add('hidden');
  for (const dot of document.querySelectorAll<SVGCircleElement>('circle[data-hover-dot]')) dot.setAttribute('class', 'hidden');
}

/** Pit dots show their In+Out time; anywhere else on a line shows the nearest lap's value with a dot. */
function onChartPointer(e: PointerEvent): void {
  const target = e.target as Element | null;
  const pit = target?.closest?.<SVGCircleElement>('circle[data-pit-label]');
  if (pit) {
    hideLabels();
    showLabel(pit, pit.dataset.pitLabel ?? '');
    labelShown = true;
    return;
  }
  const line = target?.closest?.<SVGGElement>('[data-series]');
  const svg = line?.ownerSVGElement ?? null;
  const lookup = svg ? hoverLookups.get(svg) : undefined;
  const ctm = svg?.getScreenCTM();
  if (!line || !svg || !lookup || !ctm) return hideLabels();
  const svgX = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()).x;
  const point = lookup(Number(line.dataset.series), svgX);
  const dot = svg.querySelector<SVGCircleElement>('circle[data-hover-dot]');
  if (!point || !dot) return hideLabels();
  hideLabels();
  dot.setAttribute('cx', point.x.toFixed(1));
  dot.setAttribute('cy', point.y.toFixed(1));
  // The dot takes the line's colour: its theme class, or its `color` attribute.
  dot.setAttribute('class', line.getAttribute('class')?.split(' ').find((c) => c.startsWith('text-')) ?? '');
  const color = line.getAttribute('color');
  if (color) dot.setAttribute('color', color);
  else dot.removeAttribute('color');
  showLabel(dot, point.label);
  labelShown = true;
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
  if (floor && state.chart !== 'positions') {
    state.floor[state.chart] = stepperValue(floor, defaultFloor(state.chart));
    floor.value = String(state.floor[state.chart]);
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
    floor: { gaps: DEFAULT_GAP_FLOOR_SECONDS, laps: DEFAULT_FLOOR_SECONDS },
    drawnWidth: 0,
    lineColour: 'class',
    unticked: new Set(),
  };
  states.set(panel, state);
  syncFilterControls(state);
  readFilters(state);

  panel.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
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
    if (target.matches('[data-lap-chart-graph]')) {
      const picked = (target as HTMLSelectElement).value as ChartView;
      state.chart = state.offered.includes(picked) ? picked : state.offered[0];
      syncFilterControls(state);
      void draw(state);
      syncLinks(state);
      return;
    }
    if (target.matches('[data-lap-chart-colour]')) {
      const picked = (target as HTMLSelectElement).value as LineColour;
      state.lineColour = LINE_COLOURS.includes(picked) ? picked : 'class';
      void draw(state);
      // Open rows' driver charts follow the same colours.
      for (const mount of document.querySelectorAll<HTMLElement>('[data-lap-strip]')) {
        if (mount.querySelector('svg')) void drawDriverCharts(mount);
      }
      return;
    }
    if (target.matches('[data-chart-driver]')) {
      const id = Number((target as HTMLElement).dataset.chartDriver);
      if ((target as HTMLInputElement).checked) state.unticked.delete(id);
      else state.unticked.add(id);
      void draw(state);
      return;
    }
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
      const svg = renderDriverChartSvg(model, custId, view, state.meta, state.lineColour);
      box.classList.add('relative');
      const series = model.series.find((s) => s.cust_id === custId);
      box.innerHTML = svg
        ? svg + TOOLTIP
        : '<p class="text-white/40">No laps for this driver.</p>';
      const drawn = box.querySelector('svg');
      if (drawn && series) {
        const { plot } = driverChartGeometry(model, series, view);
        const name = state.meta.get(custId)?.short || 'Driver';
        hoverLookups.set(drawn, (_id, svgX) => hoverPoint(plot, series, view, svgX, name));
      }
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

  // Hover labels on the panel's chart and on a row's driver charts: pit stops, and the nearest lap on a line.
  document.addEventListener('pointermove', onChartPointer);
  document.addEventListener('pointerdown', onChartPointer);

  document.addEventListener('row:expand', (e) => {
    const mount = (e.target as HTMLElement).querySelector?.<HTMLElement>('[data-lap-strip]');
    if (mount) void drawDriverCharts(mount);
  });

  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    placeViewButtons();
    // Redraw at the frame's new width; the laps are cached, so this fetches nothing.
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      const state = currentState();
      if (state && state.view === 'chart' && frameWidth(state.panel) !== state.drawnWidth) void draw(state);
    });
  });
}

// Bound now and on every astro:page-load, which the fragment loader dispatches after inserting the fragment.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initLapCharts();
  document.addEventListener('astro:page-load', initLapCharts);
}
