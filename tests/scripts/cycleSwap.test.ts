// @vitest-environment happy-dom
/** The slide and cross-fade between a cycle's items, and the driver profile header's use of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CYCLE_MS } from '../../src/scripts/cycle';
import { createSwap, type SwapEffect } from '../../src/scripts/cycleSwap';
import '../../src/scripts/headerCars';

interface Run {
  item: number;
  frames: Keyframe[];
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
}
let items: HTMLElement[];
let runs: Run[];
const shown = () => items.map((item) => !item.hidden);

function setUp(effect: SwapEffect) {
  runs = [];
  items = [0, 1, 2].map((i) => {
    const el = document.createElement('div');
    el.hidden = i > 0;
    el.animate = ((frames: Keyframe[]) => {
      const run: Run = { item: i, frames, cancel: vi.fn(), onfinish: null };
      runs.push(run);
      return run;
    }) as unknown as typeof el.animate;
    return el;
  });
  return createSwap(items, effect);
}

describe('createSwap', () => {
  it('slides the next item in from the right as the last goes left, then leaves one', () => {
    setUp('slide')(1, true);
    expect(shown()).toEqual([true, true, false]);
    expect(items[0].inert).toBe(true);
    expect(runs.map((r) => [r.item, r.frames.map((f) => f.transform)])).toEqual([
      [0, ['none', 'translateX(-100%)']],
      [1, ['translateX(100%)', 'none']],
    ]);
    runs[1].onfinish!();
    expect(shown()).toEqual([false, true, false]);
    expect(items[0].inert).toBe(false);
    expect(items[0].className).toBe('');
  });

  it('slides the other way going back', () => {
    setUp('slide')(2, false);
    expect(runs.map((r) => r.frames.map((f) => f.transform))).toEqual([
      ['none', 'translateX(100%)'],
      ['translateX(-100%)', 'none'],
    ]);
  });

  it('cross-fades without moving', () => {
    setUp('fade')(1, true);
    expect(runs.map((r) => r.frames)).toEqual([
      [{ opacity: 1 }, { opacity: 0 }],
      [{ opacity: 0 }, { opacity: 1 }],
    ]);
  });

  it('drops a change in progress when another starts, and ignores the item already up', () => {
    const swap = setUp('slide');
    swap(1, true);
    swap(1, true);
    expect(runs).toHaveLength(2);
    swap(2, true);
    expect(runs[0].cancel).toHaveBeenCalled();
    expect(shown()).toEqual([false, true, true]);
  });
});

describe('the profile header', () => {
  const cars = () => [...document.querySelectorAll<HTMLImageElement>('[data-header-car]')];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    Object.assign(Element.prototype, { animate: undefined });
    document.body.innerHTML = `<div data-header-cars>
      <img data-header-car data-title="ATC19"><img data-header-car data-title="ATC18, Night Shift" loading="lazy" hidden>
      <div data-cycle-controls data-cycle-thing="livery" data-cycle-things="liveries" hidden>
      <button data-cycle-next></button><span data-cycle-status></span></div></div>`;
    document.dispatchEvent(new Event('astro:page-load'));
  });
  afterEach(() => {
    document.dispatchEvent(new Event('astro:before-swap'));
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('takes turns on its own, fetching each picture before it is due', () => {
    vi.advanceTimersByTime(CYCLE_MS);
    expect(cars().map((c) => c.hidden)).toEqual([true, false]);
    expect(cars()[1].loading).toBe('eager');
  });

  it('names the livery a visitor picks, and leaves an unloadable one empty', () => {
    document.querySelector<HTMLElement>('[data-cycle-next]')!.click();
    expect(document.querySelector('[data-cycle-status]')?.textContent).toBe(
      'Livery 2 of 2: ATC18, Night Shift',
    );
    cars()[1].dispatchEvent(new Event('error'));
    expect(cars()[1].style.visibility).toBe('hidden');
  });
});
