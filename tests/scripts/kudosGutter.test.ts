// @vitest-environment happy-dom
/**
 * Regression: the give-kudos buttons stayed inside the expanded rows after another results view had been open,
 * because the table was measured while hidden, when it reads as having no room beside it.
 */
import { afterEach, expect, it, vi } from 'vitest';
import '../../src/scripts/quickKudos';

afterEach(() => vi.restoreAllMocks());

it('floats the buttons again when Race Results reopens', () => {
  document.body.innerHTML = `
    <div data-quick-kudos-root><div data-quick-kudos-column></div><table><tbody></tbody></table></div>`;
  const root = document.querySelector<HTMLElement>('[data-quick-kudos-root]')!;
  const rect = vi.spyOn(document.querySelector('table')!, 'getBoundingClientRect');
  const box = (left: number, width: number) => rect.mockReturnValue(new DOMRect(left, 0, width, 100));

  box(240, 1000);
  document.dispatchEvent(new Event('astro:page-load'));
  expect(root.dataset.kudosGutter).toBe('on');

  // Hidden behind another view, then resized.
  box(0, 0);
  window.dispatchEvent(new Event('resize'));
  expect(root.dataset.kudosGutter).toBe('on');

  // The window was made narrow meanwhile: opening the table measures it again.
  box(4, 360);
  document.dispatchEvent(new CustomEvent('results:view', { detail: 'results' }));
  expect(root.dataset.kudosGutter).toBe('off');
});

it('places them on opening the table when the page loaded on another view', () => {
  document.body.innerHTML = `
    <div data-quick-kudos-root><div data-quick-kudos-column></div><table><tbody></tbody></table></div>`;
  const root = document.querySelector<HTMLElement>('[data-quick-kudos-root]')!;
  const rect = vi.spyOn(document.querySelector('table')!, 'getBoundingClientRect');
  rect.mockReturnValue(new DOMRect(0, 0, 0, 0));
  document.dispatchEvent(new Event('astro:page-load'));
  rect.mockReturnValue(new DOMRect(240, 0, 1000, 100));
  document.dispatchEvent(new CustomEvent('results:view', { detail: 'results' }));
  expect(root.dataset.kudosGutter).toBe('on');
});
