// @vitest-environment happy-dom
/**
 * The results views on a page: opening from the address or a button, one lap request between them, a failed load
 * and Retry, and the Driver Consistency plot's keyboard and tap handling.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLapCache } from '../../src/scripts/lapData';
import { currentView, initResultsViews } from '../../src/scripts/resultsViews';
import { initPitStopRankings } from '../../src/scripts/pitStopRankings';
import { initDriverConsistency } from '../../src/scripts/driverConsistency';
import { LAP_FLAG } from '../../src/lib/lapCharts/types';

const VIEWS = ['results', 'chart', 'pits', 'consistency'];
const people = [1, 2, 3].map((id) => ({
  cust_id: id,
  name: `Driver ${id}`,
  short: `D. ${id}`,
  className: 'Alpha',
  car: null,
  start: null,
  finish: id,
}));
const payload = {
  drivers: people.map(({ cust_id }) => ({
    cust_id,
    car_number: String(cust_id),
    lap_times: [120, 92, 93, 94, 95, 96, 100, 130].map((s) => (s + cust_id / 10) * 10000),
    flags: [0, 0, 0, 0, 0, 0, LAP_FLAG.pitted, LAP_FLAG.pitted],
    crossings: [],
  })),
};
const parts = (ready: string) => `
  <div data-view-part="loading"></div>
  <div data-view-part="ready" class="hidden">${ready}</div>
  <div data-view-part="error" class="hidden"><button data-view-retry>Retry</button></div>`;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const shownPart = (panel: string) =>
  [...document.querySelectorAll<HTMLElement>(`${panel} [data-view-part]`)]
    .filter((el) => !el.classList.contains('hidden'))
    .map((el) => el.dataset.viewPart);
const picked = () => $('[data-consistency-row][aria-selected="true"]')?.getAttribute('aria-label') ?? null;
const press = (el: HTMLElement, key: string) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

let fetcher: ReturnType<typeof vi.fn>;

async function openPage(query: string): Promise<void> {
  window.history.replaceState(null, '', `/results/1${query}`);
  document.body.innerHTML = `
    <div data-results-views-anchor><div data-results-tabs role="tablist">
      ${VIEWS.map((v, i) => `<button role="tab" data-results-tab="${v}" aria-controls="panel-${v}" aria-selected="${i === 0}"></button>`).join('')}
    </div></div>
    <div id="panel-results"></div>
    <div id="panel-chart" hidden></div>
    <section id="panel-pits" hidden data-pit-rankings data-src="/laps.json" data-class-key="all">
      ${parts('<div data-pit-table><table><tbody data-pit-rows></tbody></table></div><p data-pit-empty class="hidden"></p>')}
    </section>
    <section id="panel-consistency" hidden data-consistency data-src="/laps.json" data-class-key="all">
      <div data-chart-stepper><button data-chart-step="-1"></button><input type="number" min="1" max="3" value="3" data-chart-stepper-input /></div>
      <select data-consistency-order><option value="finish" selected></option><option value="median"></option></select>
      <input type="checkbox" data-consistency-lead-lap />
      ${parts('<div data-consistency-frame><div tabindex="0" data-consistency-plot></div><div data-consistency-details class="hidden"></div></div><p data-consistency-empty class="hidden"></p><table data-consistency-table></table>')}
    </section>
    <script type="application/json" data-lap-chart-meta>${JSON.stringify(people)}</script>`;
  initResultsViews();
  initPitStopRankings();
  initDriverConsistency();
  await settle();
}

beforeEach(() => {
  clearLapCache();
  fetcher = vi.fn(async () => new Response(JSON.stringify(payload)));
  vi.stubGlobal('fetch', fetcher);
  Element.prototype.scrollIntoView = vi.fn();
});

describe('opening a view', () => {
  it('asks for no laps until a lap view opens, then once for both', async () => {
    await openPage('');
    expect(fetcher).not.toHaveBeenCalled();
    $('[data-results-tab="pits"]').click();
    await settle();
    expect(document.querySelectorAll('[data-pit-rows] tr')).toHaveLength(3);
    expect($('#panel-results').hidden).toBe(true);
    expect(window.location.search).toBe('?view=pits');
    $('[data-results-tab="consistency"]').click();
    await settle();
    expect(document.querySelectorAll('[data-consistency-row]')).toHaveLength(3);
    expect(fetcher).toHaveBeenCalledTimes(1);
    $('[data-results-tab="results"]').click();
    expect(window.location.search).toBe('');
  });

  it.each(['pits', 'consistency'])('opens %s from the address', async (view) => {
    await openPage(`?view=${view}`);
    expect(currentView()).toBe(view);
    expect($(`#panel-${view}`).hidden).toBe(false);
    expect(shownPart(`#panel-${view}`)).toEqual(['ready']);
  });

  it.each(['pits', 'consistency'])('offers Retry when the laps fail to load in %s', async (view) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetcher.mockResolvedValueOnce(new Response('', { status: 500 }));
    await openPage(`?view=${view}`);
    expect(shownPart(`#panel-${view}`)).toEqual(['error']);
    $(`#panel-${view} [data-view-retry]`).click();
    await settle();
    expect(shownPart(`#panel-${view}`)).toEqual(['ready']);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('the Driver Consistency plot', () => {
  it('moves by arrow keys, and Escape hides the details', async () => {
    await openPage('?view=consistency');
    const plot = $('[data-consistency-plot]');
    plot.focus();
    press(plot, 'End');
    expect(picked()).toContain('Driver 3');
    press(plot, 'ArrowUp');
    expect(picked()).toContain('Driver 2');
    expect($('[data-consistency-details]').classList.contains('hidden')).toBe(false);
    press(plot, 'Escape');
    expect($('[data-consistency-details]').classList.contains('hidden')).toBe(true);
  });

  it('keeps the same driver picked when it redraws under the keyboard', async () => {
    await openPage('?view=consistency');
    const plot = $('[data-consistency-plot]');
    plot.focus();
    press(plot, 'End');
    const before = plot.firstElementChild;
    $('#panel-consistency').dispatchEvent(new Event('change'));
    await settle();
    expect(plot.firstElementChild).not.toBe(before);
    expect(picked()).toContain('Driver 3');
  });

  it('picks a row by tap, and lets go on a second tap or a tap elsewhere', async () => {
    await openPage('?view=consistency');
    const tap = (el: Element) => {
      el.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    const row = $('[data-consistency-row="1"]');
    tap(row);
    expect(picked()).toContain('Driver 2');
    tap(row);
    expect(picked()).toBeNull();
    tap(row);
    tap(document.body);
    expect(picked()).toBeNull();
  });

  it('steps Minimum Finish down a place at a time', async () => {
    await openPage('?view=consistency');
    $('[data-chart-step="-1"]').click();
    await settle();
    expect($<HTMLInputElement>('[data-chart-stepper-input]').value).toBe('2');
    expect(document.querySelectorAll('[data-consistency-row]')).toHaveLength(2);
  });
});
