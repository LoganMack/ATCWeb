/**
 * The results page's view buttons (Results Table, Lap Chart, Pit Stop Rankings, Driver Consistency): which view
 * is open, where the buttons sit, and ?view= in the address bar and the Session and Class links. The open view
 * lives only in the browser, never in the server's cache key. Each view's own script draws it (onViewOpen).
 */
export type ResultsView = 'results' | 'chart' | 'pits' | 'consistency';
type ChartName = 'gaps' | 'positions' | 'laps';

const OPEN_EVENT = 'results:view';
/** The view buttons' two layouts: a row above the table, or a column floated just right of it. */
const VIEWS_INLINE = ['mt-6', 'justify-end'];
const VIEWS_FLOATING = ['absolute', 'left-full', 'top-2', 'ml-2', 'flex-col'];
/** Space the floated column keeps from the table (its ml-2). */
const VIEWS_GAP_PX = 8;

/** The view named by ?view=, when this session offers it; anything else is the results table. */
export function readView(search: string, offered: readonly ResultsView[]): ResultsView {
  const asked = new URLSearchParams(search).get('view');
  return offered.find((v) => v === asked) ?? 'results';
}

/**
 * `href` with ?view= set for the open view, and ?chart= for the Lap Chart's graph. The results table and the
 * default graph drop them.
 */
export function withViewParams(
  href: string,
  view: ResultsView,
  chart: ChartName,
  defaultChart: ChartName,
): string {
  const url = new URL(href, 'http://x');
  url.searchParams.delete('view');
  url.searchParams.delete('chart');
  if (view !== 'results') url.searchParams.set('view', view);
  if (view === 'chart' && chart !== defaultChart) url.searchParams.set('chart', chart);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The view a key moves to from the one focused: arrows step and wrap, Home and End jump. Null for other keys. */
export function viewForKey(
  key: string,
  from: ResultsView,
  offered: readonly ResultsView[],
): ResultsView | null {
  const step =
    key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (key === 'Home') return offered[0] ?? null;
  if (key === 'End') return offered[offered.length - 1] ?? null;
  if (step === 0 || offered.length === 0) return null;
  return offered[(offered.indexOf(from) + step + offered.length) % offered.length];
}

/** True when a column this wide fits between the anchor's right edge and the window's. */
export function fitsBeside(anchorRight: number, viewportWidth: number, columnWidth: number): boolean {
  return viewportWidth - anchorRight >= columnWidth + VIEWS_GAP_PX;
}

function tabs(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-results-tab]')];
}

function offeredViews(): ResultsView[] {
  return tabs().map((t) => t.dataset.resultsTab as ResultsView);
}

/** The open view, as the buttons show it. */
export function currentView(): ResultsView {
  const open = tabs().find((t) => t.getAttribute('aria-selected') === 'true');
  return (open?.dataset.resultsTab as ResultsView | undefined) ?? 'results';
}

/** Runs `draw` each time this view opens. */
export function onViewOpen(view: ResultsView, draw: () => void): void {
  document.addEventListener(OPEN_EVENT, (e) => {
    if ((e as CustomEvent<ResultsView>).detail === view) draw();
  });
}

/** Writes the open view into the address bar and the Session and Class links. */
export function syncLinks(): void {
  const panel = document.querySelector<HTMLElement>('[data-lap-chart]');
  const defaultChart = (panel?.dataset.defaultView ?? 'gaps') as ChartName;
  // Until the Lap Chart has read its graph from the address, keep the one asked for there.
  const asked = new URLSearchParams(window.location.search).get('chart');
  const chart = (panel?.dataset.chartView ?? asked ?? defaultChart) as ChartName;
  const view = currentView();
  const keep = (href: string) => withViewParams(href, view, chart, defaultChart);
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-keep-view]')) {
    const href = link.getAttribute('href');
    if (href) link.setAttribute('href', keep(href));
  }
  // The Session and Class dropdowns navigate to their option values, so those carry the view as well.
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-keep-view]')) {
    for (const option of select.options) option.value = keep(option.value);
    const reset = select.getAttribute('data-filter-default');
    if (reset) select.setAttribute('data-filter-default', keep(reset));
  }
  const next = keep(window.location.pathname + window.location.search);
  window.history.replaceState(window.history.state, '', next + window.location.hash);
}

/** Floats the view buttons beside the table when they fit there, else puts them above it. */
function placeViewButtons(): void {
  const list = document.querySelector<HTMLElement>('[data-results-tabs]');
  const anchor = list?.closest<HTMLElement>('[data-results-views-anchor]');
  if (!list || !anchor) return;
  // Measured floating; nothing paints until this returns.
  list.classList.remove(...VIEWS_INLINE);
  list.classList.add(...VIEWS_FLOATING);
  const wide = typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 640px)').matches;
  const floating =
    wide &&
    fitsBeside(anchor.getBoundingClientRect().right, document.documentElement.clientWidth, list.offsetWidth);
  if (!floating) {
    list.classList.remove(...VIEWS_FLOATING);
    list.classList.add(...VIEWS_INLINE);
  }
  list.setAttribute('aria-orientation', floating ? 'vertical' : 'horizontal');
}

/** Opens a view: its button, its panel, the address, and then its script. */
export function openView(view: ResultsView, focus = false): void {
  for (const tab of tabs()) {
    const on = tab.dataset.resultsTab === view;
    tab.setAttribute('aria-selected', String(on));
    tab.setAttribute('tabindex', on ? '0' : '-1');
    if (on) tab.setAttribute('data-active', 'true');
    else tab.removeAttribute('data-active');
    const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '');
    if (panel) panel.hidden = !on;
    if (on && focus) tab.focus();
  }
  syncLinks();
  document.dispatchEvent(new CustomEvent<ResultsView>(OPEN_EVENT, { detail: view }));
}

let documentBound = false;

export function initResultsViews(): void {
  const list = document.querySelector<HTMLElement>('[data-results-tabs]');
  if (list && !list.hasAttribute('data-results-tabs-init')) {
    list.setAttribute('data-results-tabs-init', '');
    const asked = readView(window.location.search, offeredViews());
    if (asked !== 'results') openView(asked);
  }
  placeViewButtons();
  if (documentBound) return;
  documentBound = true;

  document.addEventListener('click', (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-results-tab]');
    if (tab) openView(tab.dataset.resultsTab as ResultsView);
  });
  document.addEventListener('keydown', (e) => {
    const tab = (e.target as HTMLElement).closest?.<HTMLElement>('[data-results-tab]');
    const next = tab && viewForKey(e.key, tab.dataset.resultsTab as ResultsView, offeredViews());
    if (!next) return;
    e.preventDefault();
    openView(next, true);
  });
  window.addEventListener('resize', placeViewButtons);
}

// Bound now and on every astro:page-load, which the fragment loader dispatches after inserting the fragment. The
// views' scripts import this one, so the open view is known before they start.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initResultsViews();
  document.addEventListener('astro:page-load', initResultsViews);
}
