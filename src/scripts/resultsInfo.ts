/**
 * The results page's "i" button (ResultsInfo.astro): shown on the views that have an explanation, floated left of
 * the graph when it fits there, and opened by hover, keyboard focus or tap.
 */
import { currentView, fitsBeside, onViewOpen, type ResultsView } from './resultsViews';

const VIEWS: readonly ResultsView[] = ['results', 'chart', 'pits', 'consistency'];
/** Left of the graph, level with the view buttons on its right. */
const FLOATING = ['absolute', 'right-full', 'top-2', 'mr-2'];
/** On the view buttons' own row above the graph, at its left end (their margin is outside the anchor's box). */
const SHARED_ROW = ['absolute', 'left-0', 'top-0'];
/** A row of its own, when the view buttons float but this doesn't. */
const OWN_ROW = ['mt-6'];

const root = () => document.querySelector<HTMLElement>('[data-results-info]');

function setOpen(info: HTMLElement, open: boolean): void {
  info.querySelector('[data-results-info-tip]')?.classList.toggle('hidden', !open);
}

function isOpen(info: HTMLElement): boolean {
  return info.querySelector('[data-results-info-tip]')?.classList.contains('hidden') === false;
}

function place(info: HTMLElement): void {
  const anchor = info.closest<HTMLElement>('[data-results-views-anchor]');
  if (!anchor || info.classList.contains('hidden')) return;
  info.classList.remove(...SHARED_ROW, ...OWN_ROW);
  info.classList.add(...FLOATING);
  const wide = typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 640px)').matches;
  // Measured from the left edge, so the room is the graph's own offset.
  if (wide && fitsBeside(0, anchor.getBoundingClientRect().left, info.offsetWidth)) return;
  info.classList.remove(...FLOATING);
  const viewButtons = anchor.querySelector('[data-results-tabs]');
  const inline = viewButtons?.getAttribute('aria-orientation') === 'horizontal';
  info.classList.add(...(inline ? SHARED_ROW : OWN_ROW));
}

/** Shows the open view's explanation behind the button, or hides the button when the view has none. */
export function showInfoFor(view: ResultsView): void {
  const info = root();
  const button = info?.querySelector<HTMLElement>('[data-results-info-button]');
  if (!info || !button) return;
  setOpen(info, false);
  let shown: HTMLElement | null = null;
  for (const text of info.querySelectorAll<HTMLElement>('[data-results-info-for]')) {
    text.hidden = text.dataset.resultsInfoFor !== view;
    if (!text.hidden) shown = text;
  }
  info.classList.toggle('hidden', !shown);
  if (!shown) return;
  button.setAttribute('aria-label', `About ${shown.dataset.name}`);
  button.setAttribute('aria-describedby', shown.id);
  place(info);
}

function bind(info: HTMLElement): void {
  const box = info.querySelector<HTMLElement>('[data-results-info-box]');
  const button = info.querySelector<HTMLElement>('[data-results-info-button]');
  if (!box || !button) return;
  let pointer = '';
  let wasOpen = false;
  const isMouse = (e: Event) => (e as PointerEvent).pointerType === 'mouse';
  box.addEventListener('pointerenter', (e) => isMouse(e) && setOpen(info, true));
  box.addEventListener('pointerleave', (e) => isMouse(e) && setOpen(info, false));
  button.addEventListener('pointerdown', (e) => {
    pointer = e.pointerType;
    wasOpen = isOpen(info);
  });
  // A tap focuses the button before its click, so only keyboard focus opens the text here.
  button.addEventListener('focus', () => button.matches(':focus-visible') && setOpen(info, true));
  button.addEventListener('blur', () => setOpen(info, false));
  button.addEventListener('click', () => {
    setOpen(info, pointer === 'mouse' || !(pointer ? wasOpen : isOpen(info)));
    pointer = '';
  });
}

let documentBound = false;

export function initResultsInfo(): void {
  const info = root();
  if (info && !info.hasAttribute('data-results-info-init')) {
    info.setAttribute('data-results-info-init', '');
    bind(info);
  }
  showInfoFor(currentView());
  if (documentBound) return;
  documentBound = true;

  for (const view of VIEWS) onViewOpen(view, () => showInfoFor(view));
  document.addEventListener('keydown', (e) => {
    const open = root();
    if (e.key === 'Escape' && open) setOpen(open, false);
  });
  document.addEventListener('pointerdown', (e) => {
    const open = root();
    if (open && !(e.target as Element | null)?.closest?.('[data-results-info-box]')) setOpen(open, false);
  });
  // resultsViews.ts binds its own resize first, so the view buttons are already placed.
  window.addEventListener('resize', () => {
    const open = root();
    if (open) place(open);
  });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initResultsInfo();
  document.addEventListener('astro:page-load', initResultsInfo);
}
