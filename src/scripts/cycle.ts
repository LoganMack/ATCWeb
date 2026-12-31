/**
 * Shows a few items in turn, for the homepage news card, the Spotter Guide's liveries and the driver profile's
 * header car: 6 seconds each, held while
 * the visitor points at or tabs into it, and stopped until Play once they choose an item themselves. The controls
 * are src/components/CycleControls.astro. Knows nothing about what the items are.
 */

export const CYCLE_MS = 6000;
/** How long before an item is due its picture is asked for. */
export const PRELOAD_MS = 1500;
const FADE_MS = 200;
const SWIPE_PX = 40;

export interface CycleOptions {
  count: number;
  /** Shows item `index`, going forward or back. The first is expected to be showing already. */
  show: (index: number, forward: boolean) => void;
  /** What a visitor who chose the item hears after "Story 2 of 5: ". */
  describe: (index: number) => string;
  /** Pointing at it, or tabbing into it, holds the cycle. */
  holdArea: HTMLElement;
  /** Swiped sideways on a touch screen, and faded in. */
  content: HTMLElement;
  /** The CycleControls element. */
  controls: HTMLElement;
  preload?: (index: number) => void;
  /** Plays from the start even for a visitor whose device asks for less motion; without it, theirs waits for Play. */
  alwaysPlay?: boolean;
  /** `show` animates the change itself (cycleSwap.ts), so the content is not faded in. */
  ownChange?: boolean;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function buildMarkers(controls: HTMLElement, count: number, thing: string): HTMLButtonElement[] {
  const markers = Array.from({ length: count }, (_, i) => {
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'cycle-marker';
    marker.setAttribute('aria-label', `Show ${thing} ${i + 1} of ${count}`);
    return marker;
  });
  controls.querySelector('[data-cycle-markers]')?.replaceChildren(...markers);
  return markers;
}

/** Starts at the first item. Returns the function that ends it: no timer or listener is left behind. */
export function startCycle(options: CycleOptions): () => void {
  const { count, holdArea, content, controls } = options;
  const status = controls.querySelector<HTMLElement>('[data-cycle-status]');
  if (status) status.textContent = '';
  controls.hidden = count < 2;
  if (count < 2) return () => {};

  const thing = controls.dataset.cycleThing ?? 'item';
  const things = controls.dataset.cycleThings ?? 'items';
  const markers = buildMarkers(controls, count, thing);
  const playButton = controls.querySelector<HTMLButtonElement>('[data-cycle-play]');
  const ends = new AbortController();
  const { signal } = ends;
  const holds = new Set<'pointer' | 'focus' | 'hidden'>();
  let index = 0;
  let playing = options.alwaysPlay || !reducedMotion();
  let timers: ReturnType<typeof setTimeout>[] = [];

  const mark = () => {
    markers.forEach((marker, i) => {
      if (i === index) marker.setAttribute('aria-current', 'true');
      else marker.removeAttribute('aria-current');
    });
    playButton?.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} ${things}`);
    playButton?.toggleAttribute('data-playing', playing);
  };
  const show = (next: number) => {
    const forward = next > index;
    index = (next + count) % count;
    options.show(index, forward);
    if (!options.ownChange && !reducedMotion()) content.animate?.({ opacity: [0, 1] }, FADE_MS);
    mark();
  };
  /** Gives the item on show its full time again, or stops the clock. */
  const restart = () => {
    timers.forEach(clearTimeout);
    timers = [];
    if (!playing || holds.size > 0) return;
    timers = [
      setTimeout(() => options.preload?.((index + 1) % count), CYCLE_MS - PRELOAD_MS),
      setTimeout(() => {
        show(index + 1);
        restart();
      }, CYCLE_MS),
    ];
  };
  const choose = (next: number) => {
    playing = false;
    show(next);
    restart();
    const description = options.describe(index);
    if (status) {
      const which = `${thing.charAt(0).toUpperCase()}${thing.slice(1)} ${index + 1} of ${count}`;
      status.textContent = description ? `${which}: ${description}` : which;
    }
  };
  const hold = (reason: 'pointer' | 'focus' | 'hidden', on: boolean) => {
    if (on === holds.has(reason)) return;
    if (on) holds.add(reason);
    else holds.delete(reason);
    restart();
  };

  controls.addEventListener(
    'click',
    (e) => {
      const button = (e.target as Element).closest('button');
      if (!button) return;
      if (button === playButton) {
        playing = !playing;
        mark();
        restart();
      } else if (button.hasAttribute('data-cycle-previous')) choose(index - 1);
      else if (button.hasAttribute('data-cycle-next')) choose(index + 1);
      else if (markers.includes(button)) choose(markers.indexOf(button));
    },
    { signal },
  );

  holdArea.addEventListener('pointerenter', () => hold('pointer', true), { signal });
  holdArea.addEventListener('pointerleave', () => hold('pointer', false), { signal });
  // Only focus the visitor can see: a button clicked with the mouse keeps focus after the pointer has left.
  const focusHeld = (target: EventTarget | null) =>
    target instanceof Element && holdArea.contains(target) && target.matches(':focus-visible');
  holdArea.addEventListener('focusin', (e) => hold('focus', focusHeld(e.target)), { signal });
  holdArea.addEventListener('focusout', (e) => hold('focus', focusHeld(e.relatedTarget)), { signal });
  document.addEventListener('visibilitychange', () => hold('hidden', document.hidden), { signal });
  if (document.hidden) holds.add('hidden');

  // `touch-action: pan-y` (.cycle-content) leaves up and down to the page, which then cancels the pointer.
  let from: { x: number; y: number } | null = null;
  let swiped = false;
  content.addEventListener(
    'pointerdown',
    (e) => {
      from = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY };
      swiped = false;
    },
    { signal },
  );
  content.addEventListener('pointercancel', () => (from = null), { signal });
  content.addEventListener(
    'pointerup',
    (e) => {
      if (!from) return;
      const x = e.clientX - from.x;
      const y = e.clientY - from.y;
      from = null;
      if (Math.abs(x) < SWIPE_PX || Math.abs(x) <= Math.abs(y)) return;
      swiped = true;
      choose(index + (x < 0 ? 1 : -1));
    },
    { signal },
  );
  content.addEventListener(
    'click',
    (e) => {
      if (swiped) e.preventDefault();
      swiped = false;
    },
    { signal, capture: true },
  );

  const stop = () => {
    timers.forEach(clearTimeout);
    timers = [];
    ends.abort();
  };
  document.addEventListener('astro:before-swap', stop, { signal });
  mark();
  restart();
  return stop;
}
