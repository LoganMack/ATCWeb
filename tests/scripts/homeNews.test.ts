// @vitest-environment happy-dom
/** The homepage news card: stories take turns, each a link of its own. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CYCLE_MS, PRELOAD_MS } from '../../src/scripts/cycle';
import '../../src/scripts/homeNews';

const stories = () => [...document.querySelectorAll<HTMLElement>('[data-home-news-story]')];
const covers = () => [...document.querySelectorAll<HTMLImageElement>('[data-home-news-cover]')];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  // Changes are then instant; tests/scripts/cycleSwap.test.ts covers the movement.
  Object.assign(Element.prototype, { animate: undefined });
  document.body.innerHTML = `<div data-home-news><div data-home-news-stories>${['One', 'Two']
    .map(
      (title, i) =>
        `<a href="/news/${i}" data-home-news-story data-title="${title}" ${i ? 'hidden' : ''}><img data-home-news-cover loading="lazy"></a>`,
    )
    .join('')}</div><div data-cycle-controls data-cycle-thing="story" data-cycle-things="stories" hidden>
    <div data-cycle-markers></div><button data-cycle-next></button><span data-cycle-status></span></div></div>`;
  document.dispatchEvent(new Event('astro:page-load'));
});
afterEach(() => {
  document.dispatchEvent(new Event('astro:before-swap'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows one story at a time, fetching the next picture shortly before', () => {
  expect(covers()[1].loading).toBe('lazy');
  vi.advanceTimersByTime(CYCLE_MS - PRELOAD_MS);
  expect(covers()[1].loading).toBe('eager');
  vi.advanceTimersByTime(PRELOAD_MS);
  expect(stories().map((s) => s.hidden)).toEqual([true, false]);
});

it('binds once however often the page says it loaded, and names the chosen story', () => {
  document.dispatchEvent(new Event('astro:page-load'));
  document.querySelector<HTMLElement>('[data-cycle-next]')!.click();
  expect(stories().map((s) => s.hidden)).toEqual([true, false]);
  expect(document.querySelector('[data-cycle-status]')?.textContent).toBe('Story 2 of 2: Two');
});

it('hides a picture that cannot load, so the logo behind it shows', () => {
  covers()[0].dispatchEvent(new Event('error'));
  expect(covers().map((c) => c.hidden)).toEqual([true, false]);
});

it('plays from the start even when the device asks for less motion', () => {
  document.dispatchEvent(new Event('astro:before-swap'));
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  delete document.querySelector<HTMLElement>('[data-home-news]')!.dataset.bound;
  document.dispatchEvent(new Event('astro:page-load'));
  vi.advanceTimersByTime(CYCLE_MS);
  expect(stories().map((s) => s.hidden)).toEqual([true, false]);
});

it('slides even when the device asks for less motion', () => {
  document.dispatchEvent(new Event('astro:before-swap'));
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const animate = vi.fn((_frames: Keyframe[]) => ({ cancel: () => undefined }));
  Object.assign(Element.prototype, { animate });
  delete document.querySelector<HTMLElement>('[data-home-news]')!.dataset.bound;
  document.dispatchEvent(new Event('astro:page-load'));
  vi.advanceTimersByTime(CYCLE_MS);
  expect(animate.mock.calls.map(([frames]) => frames[1].transform)).toEqual(['translateX(-100%)', 'none']);
});
