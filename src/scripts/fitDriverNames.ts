/**
 * Keeps each driver row in the results, qualifying, practice and standings tables on one line: a row
 * (`[data-fit-name]`) whose full name would wrap gets `data-fit="short"` ("F. Lastname"), and one that still
 * wraps gets `data-fit="clip"` (badges hidden); global.css does the swap. Every check starts again from the full
 * name, so a given width always gives the same result and a name comes back when space does. All rows are
 * read in one pass and written in one pass, never row by row. Without this script the server-rendered layout
 * stays as it is.
 */
import { nextFit, rowWraps, type Fit, type ItemBox, type NameBox } from './fitDriverNamesModel';

const ROW_SELECTOR = '[data-fit-name]';

let fitDriverNamesInitialized = false;
let frame = 0;
let observer: ResizeObserver | null = null;
// Last seen width per observed container: a row changing height must not trigger another check.
const observedWidths = new WeakMap<Element, number>();

function itemBoxes(row: HTMLElement): ItemBox[] {
  return Array.from(row.children, (child) => {
    const rect = child.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });
}

/** Whichever of the full and short name spans is showing, with its line height for the two-line test. */
function nameBox(row: HTMLElement): NameBox | null {
  for (const span of row.querySelectorAll<HTMLElement>(
    ':scope > [data-name-full], :scope > [data-name-short]',
  )) {
    const height = span.getBoundingClientRect().height;
    if (height === 0) continue;
    const style = getComputedStyle(span);
    const lineHeight =
      style.lineHeight === 'normal' ? parseFloat(style.fontSize) * 1.2 : parseFloat(style.lineHeight);
    return { height, lineHeight };
  }
  return null;
}

function wraps(row: HTMLElement): boolean {
  return rowWraps(itemBoxes(row), nameBox(row));
}

function fitRows(): void {
  const rows = Array.from(document.querySelectorAll<HTMLElement>(ROW_SELECTOR));
  for (const row of rows) delete row.dataset.fit;
  let pending = rows.filter(wraps);
  let fit: Fit = 'none';
  while (pending.length > 0 && fit !== 'clip') {
    fit = nextFit(fit, true);
    for (const row of pending) row.dataset.fit = fit;
    if (fit !== 'clip') pending = pending.filter(wraps);
  }
}

function scheduleFit(): void {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    try {
      fitRows();
    } catch (error) {
      console.error('fitDriverNames: could not fit driver names', error);
    }
  });
}

function onResize(entries: ResizeObserverEntry[]): void {
  let widthChanged = false;
  for (const entry of entries) {
    const width = entry.contentRect.width;
    if (observedWidths.get(entry.target) === width) continue;
    observedWidths.set(entry.target, width);
    widthChanged = true;
  }
  if (widthChanged) scheduleFit();
}

/**
 * Watches each covered table's container, which also catches a hidden tab or class view becoming visible
 * (its width goes from zero). Re-run on every page load, because fragments and client navigation replace
 * the tables.
 */
function observeTables(): void {
  observer?.disconnect();
  const containers = new Set<Element>();
  for (const row of document.querySelectorAll(ROW_SELECTOR)) {
    const container = row.closest('table')?.parentElement;
    if (container) containers.add(container);
  }
  if (containers.size === 0 || typeof ResizeObserver === 'undefined') return;
  observer ??= new ResizeObserver(onResize);
  for (const container of containers) observer.observe(container);
}

function onPageLoad(): void {
  try {
    observeTables();
    if (document.querySelector(ROW_SELECTOR)) scheduleFit();
  } catch (error) {
    console.error('fitDriverNames: could not watch the driver tables', error);
  }
}

function initFitDriverNames(): void {
  if (fitDriverNamesInitialized) return;
  fitDriverNamesInitialized = true;
  document.addEventListener('astro:page-load', onPageLoad);
  // Web fonts change name widths, so check again once they arrive.
  const refit = () => {
    if (document.querySelector(ROW_SELECTOR)) scheduleFit();
  };
  document.fonts?.ready.then(refit).catch((error) => console.error('fitDriverNames: fonts', error));
  document.fonts?.addEventListener('loadingdone', refit);
}

// Runs now (the script is at the end of <body>) and on every astro:page-load, which the fragment loader
// re-dispatches after it inserts a table.
initFitDriverNames();
onPageLoad();
