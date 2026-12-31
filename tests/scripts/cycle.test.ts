// @vitest-environment happy-dom
/** The shared cycling of the homepage news card and the Spotter Guide's liveries (BR6.1-BR6.4). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CYCLE_MS, PRELOAD_MS, startCycle } from '../../src/scripts/cycle';

let shown: number[];
let preloaded: number[];
let stop: () => void;
let reduced: boolean;
const $ = <E extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<E>(selector)!;
const markers = () => [...document.querySelectorAll<HTMLButtonElement>('.cycle-marker')];
const status = () => $('[data-cycle-status]').textContent;
const current = () => markers().findIndex((m) => m.hasAttribute('aria-current'));
const wait = (ms = CYCLE_MS) => vi.advanceTimersByTime(ms);

function start(count = 3): void {
  document.body.innerHTML = `<div id="hold"><div id="content"><a href="#story">Story</a></div>
    <div data-cycle-controls data-cycle-thing="story" data-cycle-things="stories" hidden>
      <button data-cycle-previous></button><div data-cycle-markers></div><button data-cycle-next></button>
      <button data-cycle-play></button><span data-cycle-status></span></div></div>
    <button id="outside"></button>`;
  shown = [];
  preloaded = [];
  stop = startCycle({
    count,
    show: (i) => shown.push(i),
    describe: (i) => (i === 2 ? '' : `Title ${i + 1}`),
    preload: (i) => preloaded.push(i),
    holdArea: $('#hold'),
    content: $('#content'),
    controls: $('[data-cycle-controls]'),
  });
}
function touch(type: string, x: number, y = 0): void {
  $('#content').dispatchEvent(
    new PointerEvent(type, { pointerType: 'touch', clientX: x, clientY: y, bubbles: true }),
  );
}
/** happy-dom has no keyboard, so it is told which elements show their focus. */
function focus(selector: string, visible: boolean): void {
  const el = $(selector);
  const matches = el.matches.bind(el);
  el.matches = (s: string) => (s === ':focus-visible' ? visible : matches(s));
  el.focus();
}

beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  start();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('playing', () => {
  it('shows each item for 6 seconds, loops, and says nothing', () => {
    expect($('[data-cycle-controls]').hidden).toBe(false);
    wait(CYCLE_MS - 1);
    expect(shown).toEqual([]);
    wait(1);
    expect(shown).toEqual([1]);
    expect(current()).toBe(1);
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([1, 2, 0]);
    expect(status()).toBe('');
  });

  it('asks for the next picture just before it is due', () => {
    wait(CYCLE_MS - PRELOAD_MS - 1);
    expect(preloaded).toEqual([]);
    wait(1);
    expect(preloaded).toEqual([1]);
  });

  it('has no controls and no cycle for one item', () => {
    stop();
    start(1);
    wait(CYCLE_MS * 3);
    expect(shown).toEqual([]);
    expect($('[data-cycle-controls]').hidden).toBe(true);
  });

  it('starts paused when the visitor asked for less motion, and Play still works', () => {
    stop();
    reduced = true;
    start();
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([]);
    expect($('[data-cycle-play]').getAttribute('aria-label')).toBe('Play stories');
    $('[data-cycle-play]').click();
    wait();
    expect(shown).toEqual([1]);
  });
});

describe('holding', () => {
  it('waits while the pointer is over it, then gives the item a fresh 6 seconds', () => {
    wait(CYCLE_MS - 100);
    $('#hold').dispatchEvent(new PointerEvent('pointerenter'));
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([]);
    $('#hold').dispatchEvent(new PointerEvent('pointerleave'));
    wait(CYCLE_MS - 1);
    expect(shown).toEqual([]);
    wait(1);
    expect(shown).toEqual([1]);
  });

  it('waits while keyboard focus is inside, but not for a button left focused by a click', () => {
    focus('#content a', true);
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([]);
    focus('#outside', true);
    wait();
    expect(shown).toEqual([1]);
    focus('[data-cycle-next]', false);
    wait();
    expect(shown).toEqual([1, 2]);
  });

  it('waits while the browser tab is hidden', () => {
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([]);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    wait();
    expect(shown).toEqual([1]);
    Reflect.deleteProperty(document, 'hidden');
  });
});

describe('choosing', () => {
  it('shows the choice, says it, and stops until Play', () => {
    $('[data-cycle-next]').click();
    expect(shown).toEqual([1]);
    expect(status()).toBe('Story 2 of 3: Title 2');
    wait(CYCLE_MS * 3);
    expect(shown).toEqual([1]);
    $('[data-cycle-play]').click();
    expect($('[data-cycle-play]').getAttribute('aria-label')).toBe('Pause stories');
    wait();
    expect(shown).toEqual([1, 2]);
  });

  it('goes round from the first to the last, and to any marker', () => {
    $('[data-cycle-previous]').click();
    expect(shown).toEqual([2]);
    expect(status()).toBe('Story 3 of 3');
    markers()[0].click();
    expect(shown).toEqual([2, 0]);
    expect(markers()[0].getAttribute('aria-label')).toBe('Show story 1 of 3');
  });

  it('pauses on Pause', () => {
    $('[data-cycle-play]').click();
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([]);
  });

  it('follows a sideways swipe without opening the story, and ignores short or upright ones', () => {
    const click = () => {
      const e = new MouseEvent('click', { bubbles: true, cancelable: true });
      $('#content a').dispatchEvent(e);
      return e.defaultPrevented;
    };
    touch('pointerdown', 200);
    touch('pointerup', 150);
    expect(shown).toEqual([1]);
    expect(click()).toBe(true);
    expect(click()).toBe(false);
    touch('pointerdown', 100);
    touch('pointerup', 150);
    expect(shown).toEqual([1, 0]);
    touch('pointerdown', 100);
    touch('pointerup', 70);
    touch('pointerdown', 100);
    touch('pointerup', 40, 100);
    touch('pointerdown', 100);
    touch('pointercancel', 100);
    touch('pointerup', 0);
    expect(shown).toEqual([1, 0]);
  });
});

describe('stopping', () => {
  it.each([
    ['its own stop', () => stop()],
    ['leaving the page', () => document.dispatchEvent(new Event('astro:before-swap'))],
  ])('leaves no timer or listener behind after %s', (_name, end) => {
    end();
    expect(vi.getTimerCount()).toBe(0);
    $('[data-cycle-next]').click();
    $('#hold').dispatchEvent(new PointerEvent('pointerenter'));
    $('#hold').dispatchEvent(new PointerEvent('pointerleave'));
    wait(CYCLE_MS * 2);
    expect(shown).toEqual([]);
  });
});
