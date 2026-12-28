/**
 * The results page's Driver Consistency view: one row per driver with a horizontal box plot of their laps, every
 * used lap a dot, drawn as SVG at the frame's width from the same laps.json as the Lap Chart. Filters, row
 * order, and a driver's details on hover, tap or keyboard. Colours follow theme tokens via currentColor.
 */
import { formatLapTime } from '../lib/lapCharts/chartModel';
import {
  axisRange,
  CONSISTENCY_ORDERS,
  lapStats,
  orderRows,
  type ConsistencyOrder,
  type LapStats,
} from '../lib/lapCharts/consistency';
import type { DriverLaps } from '../lib/lapCharts/types';
import {
  classColour,
  driverName,
  escapeHtml,
  leadLaps,
  loadLaps,
  readMeta,
  showPart,
  stepperValue,
  visibleDrivers,
  type DriverMeta,
} from './lapData';
import { bindFullscreen, fullscreenHeight, setFullscreenReady } from './chartFullscreen';
import { IMAGE_WIDTH, type ChartImage } from './chartImage';
import { currentView, onViewOpen } from './resultsViews';

export interface DriverRow {
  cust_id: number;
  name: string;
  /** The name on a phone, shortened as in the results table. */
  short: string;
  className: string | null;
  /** Place in the table shown; Infinity when the driver isn't in it. */
  finish: number;
  stats: LapStats;
}

export interface RowOptions {
  minFinish: number;
  leadLapOnly: boolean;
  order: ConsistencyOrder;
  classView: boolean;
}

/** Width of `text` at a font size, for fitting names; the page measures, tests estimate. */
export type Measure = (text: string, size: number) => number;
const estimate: Measure = (text, size) => text.length * size * 0.56;

const ROW = 28;
const TOP = 30;
const BOTTOM = 6;
/** How far rows shrink or grow to fill the fullscreen box; past the smallest, the box scrolls. */
const ROW_SCALE = { min: 0.65, max: 1.6 };
/** Below this frame width there's no Median column and names are short. */
const NARROW = 540;
const NAME_MAX = { narrow: 120, wide: 220 };
const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600];
/** Least room between time labels: 1:32, or 1:32.5 for steps under a second. */
const tickGap = (seconds: number) => (seconds < 1 ? 42 : 30);

/** The rows to draw, in order. Drivers without a lap that counts are left out. */
export function consistencyRows(
  drivers: readonly DriverLaps[],
  meta: ReadonlyMap<number, DriverMeta>,
  options: RowOptions,
): DriverRow[] {
  const visible = visibleDrivers(drivers, meta, { ...options, leadLapCount: leadLaps(drivers) });
  const rows: DriverRow[] = [];
  for (const d of drivers) {
    const m = meta.get(d.cust_id);
    if (!visible.has(d.cust_id) || (options.classView && !m)) continue;
    const stats = lapStats(d);
    if (!stats) continue;
    const name = driverName(m, d.car_number);
    rows.push({
      cust_id: d.cust_id,
      name,
      short: m?.short || name,
      className: m?.className ?? null,
      finish: m?.finish ?? Infinity,
      stats,
    });
  }
  return orderRows(rows, options.order);
}

export function formatSpread(spread: number): string {
  return `${(spread / 10000).toFixed(2)}s`;
}

function lapsUsed(row: DriverRow): string {
  const n = row.stats.laps.length;
  return `${n} lap${n === 1 ? '' : 's'} used`;
}

/** What a screen reader says for a row. */
export function rowLabel(row: DriverRow): string {
  const { box } = row.stats;
  const numbers = box
    ? `median ${formatLapTime(box.median)}, middle half ${formatLapTime(box.q1)} to ${formatLapTime(box.q3)}, spread ${(box.spread / 10000).toFixed(2)} seconds`
    : 'too few laps for a box';
  const { fastest, slowest } = row.stats;
  return `${row.name}, ${numbers}, fastest ${formatLapTime(fastest)}, slowest ${formatLapTime(slowest)}, ${lapsUsed(row)}`;
}

function fitText(text: string, size: number, max: number, measure: Measure): string {
  if (measure(text, size) <= max) return text;
  let cut = text;
  while (cut.length > 1 && measure(`${cut}…`, size) > max) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

const text = (x: number, y: number, value: string, size: number, cls: string, extra = '') =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" fill="currentColor" class="${cls}"${extra}>${escapeHtml(value)}</text>`;
const END = ' text-anchor="end"';
const BOLD = ' font-weight="600"';

/** The row height that fills a height with this many rows, within what stays readable. */
export function rowHeightFor(count: number, height: number): number {
  const wanted = (height - TOP - BOTTOM) / Math.max(1, count);
  return Math.max(ROW * ROW_SCALE.min, Math.min(ROW * ROW_SCALE.max, wanted));
}

/** The plot: a header with the time axis, then a row per driver. */
export function renderConsistencySvg(
  rows: readonly DriverRow[],
  width: number,
  measure: Measure = estimate,
  rowHeight = ROW,
): string {
  const w = Math.max(240, Math.round(width));
  const narrow = w < NARROW;
  // Marks grow and shrink with the row; text less so, to stay readable and inside its columns.
  const scale = rowHeight / ROW;
  const textScale = Math.max(0.85, Math.min(1.2, scale));
  const nameSize = (narrow ? 11 : 13) * textScale;
  const nameX = narrow ? 26 : 34;
  const nameMax = narrow ? NAME_MAX.narrow : NAME_MAX.wide;
  const names = rows.map((r) => (narrow ? r.short : r.name));
  const nameWidth = Math.min(nameMax, Math.max(0, ...names.map((n) => measure(n, nameSize))));
  const left = nameX + Math.max(40, nameWidth) + 10;
  const right = w - (narrow ? 46 : 150);
  const height = TOP + rows.length * rowHeight + BOTTOM;
  const { start, end } = axisRange(rows);
  // Room at the right for the arrowhead that marks what runs past the edge.
  const x = (t: number) => left + ((t - start) / (end - start)) * (right - left - 10);
  const cutAt = right - 8;

  let svg =
    text(0, 14, 'POS', 10, 'text-white/60') +
    text(nameX, 14, 'DRIVER', 10, 'text-white/60') +
    text(w, 14, 'SPREAD', 10, 'text-white/60', END) +
    (narrow ? '' : text(w - 62, 14, 'MEDIAN', 10, 'text-white/60', END));
  const perSecond = ((right - left - 10) / (end - start)) * 10000;
  const seconds = TICK_STEPS.find((s) => s * perSecond >= tickGap(s)) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const step = seconds * 10000;
  for (let t = Math.ceil(start / step) * step; x(t) <= right - 16; t += step) {
    // Drop the decimals a step doesn't need: 1:32, or 1:32.5.
    const label = formatLapTime(t).slice(0, seconds < 1 ? -2 : -4);
    svg +=
      `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="${TOP - 6}" y2="${height}" stroke="currentColor" stroke-opacity="0.09"/>` +
      text(x(t), 14, label, 10, 'text-white/60', ' text-anchor="middle"');
  }

  rows.forEach((row, i) => {
    const { laps, slowest, box } = row.stats;
    const y = TOP + i * rowHeight;
    const cy = y + rowHeight / 2;
    const half = 7 * scale;
    const cap = 4 * scale;
    const baseline = cy + 4 * textScale;
    const line = (x1: number, y1: number, x2: number, y2: number, strokeWidth = 1.5) =>
      `<line x1="${x1.toFixed(1)}" x2="${x2.toFixed(1)}" y1="${y1}" y2="${y2}" stroke="currentColor" stroke-width="${strokeWidth}"/>`;
    let marks = '';
    for (const { lap, time } of laps) {
      if (time > end) continue;
      const outside = !box || time < box.low || time > box.high;
      // Dots inside spread a little up and down so they don't hide each other.
      const dy = outside ? 0 : (((lap * 7) % 9) - 4) * scale;
      marks += `<circle cx="${x(time).toFixed(1)}" cy="${cy + dy}" r="${((narrow ? 1.7 : 2) * Math.max(1, textScale)).toFixed(1)}" fill="currentColor" fill-opacity="${outside ? 0.95 : 0.6}"/>`;
    }
    if (box && box.low <= end) {
      const upTo = (t: number) => (t > end ? cutAt : x(t));
      marks += line(x(box.low), cy, upTo(box.q1), cy) + line(x(box.low), cy - cap, x(box.low), cy + cap);
      if (box.q3 <= end) {
        marks += line(x(box.q3), cy, upTo(box.high), cy);
        if (box.high <= end) marks += line(x(box.high), cy - cap, x(box.high), cy + cap);
      }
      if (box.q1 <= end) {
        const x1 = x(box.q1);
        const x2 = Math.max(x1 + 2, upTo(box.q3));
        const fill = 'fill="currentColor" fill-opacity="0.25"';
        const stroke = 'stroke="currentColor" stroke-width="1.5"';
        marks +=
          box.q3 <= end
            ? `<rect x="${x1.toFixed(1)}" y="${cy - half}" width="${(x2 - x1).toFixed(1)}" height="${half * 2}" rx="2" ${fill} ${stroke}/>`
            : // Open on the right, so the cut doesn't look like the box's end.
              `<path data-open-box d="M${x2.toFixed(1)} ${cy - half}H${x1.toFixed(1)}V${cy + half}H${x2.toFixed(1)}" ${fill} ${stroke}/>`;
      }
      if (box.median <= end)
        marks += `<g class="text-white">${line(x(box.median), cy - half, x(box.median), cy + half, 2.5)}</g>`;
    }
    if (slowest > end)
      marks += `<path data-past-edge d="M${right - 2} ${cy}l-6 -3.5v7z" fill="currentColor"/>`;

    svg +=
      `<g role="option" id="consistency-row-${i}" aria-selected="false" aria-label="${escapeHtml(rowLabel(row))}" class="scroll-mb-20 scroll-mt-24 ${classColour(row.className)}" data-consistency-row="${i}">` +
      `<rect x="0" y="${y}" width="${w}" height="${rowHeight}" fill="${i % 2 ? 'currentColor' : 'transparent'}"${i % 2 ? ' fill-opacity="0.035" class="text-white"' : ''}/>` +
      text(
        0,
        cy + 5 * textScale,
        Number.isFinite(row.finish) ? String(row.finish) : '—',
        16 * textScale,
        'font-display text-white/70',
      ) +
      text(nameX, baseline, fitText(names[i], nameSize, nameMax, measure), nameSize, 'text-white', BOLD) +
      marks +
      text(w, baseline, box ? formatSpread(box.spread) : '—', nameSize, 'text-white', END + BOLD) +
      (narrow
        ? ''
        : text(
            w - 62,
            baseline,
            box ? formatLapTime(box.median) : '—',
            13 * textScale,
            'text-white/70',
            END,
          )) +
      `<rect data-row-outline x="-6" y="${y + 1}" width="${w + 12}" height="${rowHeight - 2}" rx="4" fill="none" stroke="currentColor" stroke-width="2" class="hidden text-brand-primary"/>` +
      '</g>';
  });
  return `<svg role="presentation" viewBox="0 0 ${w} ${height}" width="${w}" height="${height}" class="block overflow-visible text-white">${svg}</svg>`;
}

/** The details box for one driver. */
export function renderDetails(row: DriverRow, classView: boolean): string {
  const { box, fastest, slowest } = row.stats;
  const place = Number.isFinite(row.finish) ? `finished P${row.finish}${classView ? ' in class' : ''}` : '';
  const head = [row.className ?? '', place].filter(Boolean).map(escapeHtml);
  const lines = [[`<b>${escapeHtml(row.name)}</b>`, ...head].join(' · ')];
  if (box) {
    lines.push(`Median ${formatLapTime(box.median)}`);
    lines.push(
      `Middle half ${formatLapTime(box.q1)} to ${formatLapTime(box.q3)} (${formatSpread(box.spread)})`,
    );
  }
  lines.push(`Fastest ${formatLapTime(fastest)} · Slowest ${formatLapTime(slowest)}`, lapsUsed(row));
  return lines.map((l) => `<div>${l}</div>`).join('');
}

/** The hidden table: every number, in the order drawn. */
export function renderConsistencyTable(rows: readonly DriverRow[]): string {
  const heads = [
    'Driver',
    'Median',
    'First quartile',
    'Third quartile',
    'Spread',
    'Fastest',
    'Slowest',
    'Laps used',
  ];
  const body = rows.map(({ name, stats: { box, fastest, slowest, laps } }) => {
    const cells = [
      ...(box
        ? [formatLapTime(box.median), formatLapTime(box.q1), formatLapTime(box.q3), formatSpread(box.spread)]
        : ['—', '—', '—', '—']),
      formatLapTime(fastest),
      formatLapTime(slowest),
      String(laps.length),
    ];
    return `<tr><th scope="row">${escapeHtml(name)}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  });
  return `<caption>Driver consistency</caption><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody>`;
}

// ---- Page wiring ----

interface PanelState {
  panel: HTMLElement;
  meta: Map<number, DriverMeta>;
  options: RowOptions;
  rows: DriverRow[];
  /** The row picked by keyboard or tap. */
  active: number | null;
  drawnWidth: number;
}

const states = new WeakMap<HTMLElement, PanelState>();
let measureContext: CanvasRenderingContext2D | null | undefined;

const measureOnPage: Measure = (value, size) => {
  measureContext ??= document.createElement('canvas').getContext('2d');
  if (!measureContext) return estimate(value, size);
  measureContext.font = `600 ${size}px ${getComputedStyle(document.body).fontFamily}`;
  return measureContext.measureText(value).width;
};

function currentState(): PanelState | null {
  const panel = document.querySelector<HTMLElement>('[data-consistency]');
  return panel ? (states.get(panel) ?? null) : null;
}

function part<T extends Element>(state: PanelState, selector: string): T | null {
  return state.panel.querySelector<T>(selector);
}

function frameWidth(state: PanelState): number {
  return part<HTMLElement>(state, '[data-consistency-frame]')?.clientWidth ?? 0;
}

function hideDetails(state: PanelState): void {
  part(state, '[data-consistency-details]')?.classList.add('hidden');
}

/** Shows a row's details under a point (the pointer) or under the row itself, inside the frame. */
function showDetails(state: PanelState, index: number, at?: { clientX: number; clientY: number }): void {
  const box = part<HTMLElement>(state, '[data-consistency-details]');
  const frame = part<HTMLElement>(state, '[data-consistency-frame]')?.getBoundingClientRect();
  const row = part(state, `[data-consistency-row="${index}"]`)?.getBoundingClientRect();
  if (!box || !frame || !row || !state.rows[index]) return;
  box.innerHTML = renderDetails(state.rows[index], state.options.classView);
  box.classList.remove('hidden');
  const wantX = at ? at.clientX - frame.left + 14 : (frame.width - box.offsetWidth) / 2;
  const below = row.bottom - frame.top + 4;
  const fitsBelow = below + box.offsetHeight <= frame.height;
  box.style.left = `${Math.max(0, Math.min(wantX, frame.width - box.offsetWidth))}px`;
  box.style.top = `${fitsBelow ? below : Math.max(0, row.top - frame.top - box.offsetHeight - 4)}px`;
}

/** Picks a row (or none): its outline, what a screen reader hears, and its details. */
function pick(state: PanelState, index: number | null): void {
  state.active = index;
  const plot = part<HTMLElement>(state, '[data-consistency-plot]');
  for (const g of state.panel.querySelectorAll<SVGGElement>('[data-consistency-row]')) {
    const on = g.dataset.consistencyRow === String(index);
    g.setAttribute('aria-selected', String(on));
    g.querySelector('[data-row-outline]')?.classList.toggle('hidden', !on);
    if (on) {
      plot?.setAttribute('aria-activedescendant', g.id);
      g.scrollIntoView({ block: 'nearest' });
    }
  }
  if (index === null) {
    plot?.removeAttribute('aria-activedescendant');
    hideDetails(state);
  } else showDetails(state, index);
}

function readFilters(state: PanelState): void {
  const min = part<HTMLInputElement>(state, '[data-chart-stepper-input]');
  if (min) {
    state.options.minFinish = stepperValue(min, Number(min.max) || Infinity);
    min.value = String(state.options.minFinish);
  }
  state.options.leadLapOnly = part<HTMLInputElement>(state, '[data-consistency-lead-lap]')?.checked ?? false;
  const order = part<HTMLSelectElement>(state, '[data-consistency-order]')?.value;
  state.options.order = CONSISTENCY_ORDERS.find((o) => o === order) ?? 'finish';
}

async function draw(state: PanelState): Promise<void> {
  const { panel } = state;
  const plot = part<HTMLElement>(state, '[data-consistency-plot]');
  if (!plot || !panel.dataset.src) return;
  if (!plot.hasChildNodes()) showPart(panel, 'loading');
  try {
    const data = await loadLaps(panel.dataset.src);
    // The outlined row is the plot's only focus mark, so a redraw under the keyboard keeps it.
    const focused = document.activeElement === plot && state.active !== null;
    const kept = focused ? state.rows[state.active!]?.cust_id : undefined;
    state.rows = consistencyRows(data.drivers, state.meta, state.options);
    const none = state.rows.length === 0;
    // Shown before measuring: a hidden frame has no width.
    showPart(panel, 'ready');
    pick(state, null);
    state.drawnWidth = frameWidth(state);
    const fill = fullscreenHeight(panel);
    const rowHeight = fill === null ? ROW : rowHeightFor(state.rows.length, fill);
    plot.innerHTML = none ? '' : renderConsistencySvg(state.rows, state.drawnWidth, measureOnPage, rowHeight);
    plot.classList.toggle('hidden', none);
    part(state, '[data-consistency-empty]')?.classList.toggle('hidden', !none);
    const table = part(state, '[data-consistency-table]');
    if (table) table.innerHTML = renderConsistencyTable(state.rows);
    setFullscreenReady(panel, true);
    if (focused && !none)
      pick(
        state,
        Math.max(
          0,
          state.rows.findIndex((r) => r.cust_id === kept),
        ),
      );
  } catch (err) {
    console.error('Failed to load driver consistency:', err);
    showPart(panel, 'error');
    setFullscreenReady(panel, false);
  }
}

/** Every row the filters leave, at its normal height, for Download Graph. */
function chartImage(state: PanelState): ChartImage | null {
  const count = state.rows.length;
  if (count === 0) return null;
  return {
    svg: renderConsistencySvg(state.rows, IMAGE_WIDTH, measureOnPage),
    width: IMAGE_WIDTH,
    height: TOP + count * ROW + BOTTOM,
  };
}

function rowAt(target: EventTarget | null): number | null {
  const row = (target as Element | null)?.closest?.<SVGGElement>('[data-consistency-row]');
  return row ? Number(row.dataset.consistencyRow) : null;
}

function bindPlot(state: PanelState, plot: HTMLElement): void {
  let touch = false;
  plot.addEventListener('pointerdown', (e) => {
    touch = e.pointerType !== 'mouse';
  });
  plot.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const row = rowAt(e.target);
    if (row === null) hideDetails(state);
    else showDetails(state, row, e);
  });
  plot.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    if (state.active === null) hideDetails(state);
    else showDetails(state, state.active);
  });
  plot.addEventListener('click', (e) => {
    if (!touch) return;
    const row = rowAt(e.target);
    pick(state, row === state.active ? null : row);
  });
  // A click also focuses the plot; only keyboard focus picks a row.
  plot.addEventListener('focus', () => {
    if (plot.matches(':focus-visible') && state.active === null && state.rows.length > 0) pick(state, 0);
  });
  plot.addEventListener('blur', () => pick(state, null));
  plot.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return hideDetails(state);
    const last = state.rows.length - 1;
    const from = state.active ?? -1;
    const next =
      e.key === 'ArrowDown'
        ? Math.min(last, from + 1)
        : e.key === 'ArrowUp'
          ? Math.max(0, from - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null || last < 0) return;
    e.preventDefault();
    pick(state, next);
  });
}

function bindPanel(panel: HTMLElement): void {
  if (states.has(panel)) return;
  const state: PanelState = {
    panel,
    meta: readMeta(document),
    options: {
      minFinish: Infinity,
      leadLapOnly: false,
      order: 'finish',
      classView: panel.dataset.classKey !== 'all',
    },
    rows: [],
    active: null,
    drawnWidth: 0,
  };
  states.set(panel, state);
  panel.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const step = target.closest<HTMLElement>('[data-chart-step]');
    const input = part<HTMLInputElement>(state, '[data-chart-stepper-input]');
    if (step && input)
      input.value = String((Math.floor(Number(input.value)) || 0) + Number(step.dataset.chartStep));
    else if (!target.closest('[data-view-retry]')) return;
    readFilters(state);
    void draw(state);
  });
  panel.addEventListener('change', () => {
    readFilters(state);
    void draw(state);
  });
  const plot = part<HTMLElement>(state, '[data-consistency-plot]');
  if (plot) bindPlot(state, plot);
  const frame = part<HTMLElement>(state, '[data-consistency-frame]');
  if (frame)
    bindFullscreen(panel, {
      frame,
      name: () => 'Driver Consistency',
      redraw: () => void draw(state),
      image: async () => chartImage(state),
    });
  readFilters(state);
  if (currentView() === 'consistency') void draw(state);
}

let documentBound = false;

export function initDriverConsistency(): void {
  for (const panel of document.querySelectorAll<HTMLElement>('[data-consistency]')) bindPanel(panel);
  if (documentBound) return;
  documentBound = true;

  onViewOpen('consistency', () => {
    const state = currentState();
    if (state) void draw(state);
  });
  // A tap anywhere else puts a tapped row's details away.
  document.addEventListener('click', (e) => {
    const state = currentState();
    if (state && state.active !== null && !(e.target as Element).closest('[data-consistency-plot]'))
      pick(state, null);
  });
  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      const state = currentState();
      if (state && currentView() === 'consistency' && frameWidth(state) !== state.drawnWidth)
        void draw(state);
    });
  });
}

// Bound now and on every astro:page-load, which the fragment loader dispatches after inserting the fragment.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initDriverConsistency();
  document.addEventListener('astro:page-load', initDriverConsistency);
}
