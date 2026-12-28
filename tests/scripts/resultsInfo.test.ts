// @vitest-environment happy-dom
/** The results page's "i" button: which views have it, and opening its text by mouse, keyboard and touch. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initResultsInfo } from '../../src/scripts/resultsInfo';

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const info = () => $('[data-results-info]');
const button = () => $('[data-results-info-button]');
const isOpen = () => !$('[data-results-info-tip]').classList.contains('hidden');
const pointer = (target: Element, type: string, pointerType: string) =>
  target.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: type === 'pointerdown' }));

function open(view: string) {
  for (const tab of document.querySelectorAll('[data-results-tab]'))
    tab.setAttribute('aria-selected', String((tab as HTMLElement).dataset.resultsTab === view));
  document.dispatchEvent(new CustomEvent('results:view', { detail: view }));
}

beforeEach(() => {
  document.body.innerHTML = `
    <div data-results-views-anchor>
      <div data-results-tabs>${['results', 'chart', 'pits', 'consistency']
        .map((v, i) => `<button data-results-tab="${v}" aria-selected="${i === 0}"></button>`)
        .join('')}</div>
      <div class="mt-6 hidden" data-results-info><div data-results-info-box>
        <button data-results-info-button></button>
        <div class="hidden" data-results-info-tip>
          <p id="results-info-pits" data-results-info-for="pits" data-name="Pit Stop Rankings" hidden>Pits</p>
          <p id="results-info-consistency" data-results-info-for="consistency" data-name="Driver Consistency" hidden>Laps</p>
        </div>
      </div></div>
    </div>`;
  initResultsInfo();
});

describe('which views have it', () => {
  it('shows on the two explained views only, each with its own text', () => {
    expect(info().classList.contains('hidden')).toBe(true);
    open('pits');
    expect(info().classList.contains('hidden')).toBe(false);
    expect(button().getAttribute('aria-label')).toBe('About Pit Stop Rankings');
    expect(button().getAttribute('aria-describedby')).toBe('results-info-pits');
    open('consistency');
    expect($('#results-info-pits').hidden).toBe(true);
    expect($('#results-info-consistency').hidden).toBe(false);
    open('chart');
    expect(info().classList.contains('hidden')).toBe(true);
  });

  it('floats left of the graph when there is room, else sits above it', () => {
    const rect = vi.spyOn($('[data-results-views-anchor]'), 'getBoundingClientRect');
    rect.mockReturnValue(new DOMRect(240, 0, 1000, 10));
    open('pits');
    expect(info().classList.contains('right-full')).toBe(true);
    rect.mockReturnValue(new DOMRect(4, 0, 360, 10));
    window.dispatchEvent(new Event('resize'));
    expect(info().classList.contains('right-full')).toBe(false);
  });
});

describe('opening the text', () => {
  beforeEach(() => open('pits'));

  it('opens on hover and closes when the mouse leaves', () => {
    pointer($('[data-results-info-box]'), 'pointerenter', 'mouse');
    expect(isOpen()).toBe(true);
    pointer($('[data-results-info-box]'), 'pointerleave', 'mouse');
    expect(isOpen()).toBe(false);
  });

  it('opens and closes on a tap, and on a tap elsewhere', () => {
    const tap = () => {
      pointer(button(), 'pointerdown', 'touch');
      button().click();
    };
    tap();
    expect(isOpen()).toBe(true);
    tap();
    expect(isOpen()).toBe(false);
    tap();
    pointer(document.body, 'pointerdown', 'touch');
    expect(isOpen()).toBe(false);
  });

  it('opens on keyboard focus and closes on Escape', () => {
    vi.spyOn(button(), 'matches').mockReturnValue(true);
    button().dispatchEvent(new FocusEvent('focus'));
    expect(isOpen()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(isOpen()).toBe(false);
  });

  it('closes when the view changes', () => {
    pointer($('[data-results-info-box]'), 'pointerenter', 'mouse');
    open('consistency');
    expect(isOpen()).toBe(false);
  });
});
