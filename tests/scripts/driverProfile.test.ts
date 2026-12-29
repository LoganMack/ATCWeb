// @vitest-environment happy-dom
/**
 * The driver profile on a page: switching views, Count and Season, a slow season load overtaken by a newer one,
 * award tags copied into place, and My Account opening and leaving with editing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initDriverProfile, profileQuery } from '../../src/scripts/driverProfile';

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const shown = () =>
  [...document.querySelectorAll<HTMLElement>('[data-driver-panel]')]
    .filter((p) => !p.classList.contains('hidden'))
    .map((p) => p.dataset.driverPanel);
const pick = (selector: string, value: string) => {
  const select = $<HTMLSelectElement>(selector);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};
const click = (selector: string) => $(selector).dispatchEvent(new MouseEvent('click', { bubbles: true }));

const fragment = (label: string) => `
  <template data-profile-seasons><option value="18">ATC18</option><option value="17">ATC17</option></template>
  <p data-loaded>${label}</p>
  <section data-driver-panel="seasons" class="hidden"><span data-award-slot="17"></span></section>
  <section data-driver-panel="races" class="hidden"></section>
  <section data-driver-panel="splits" class="hidden">
    <button data-split-pick="car"></button><button data-split-pick="team"></button>
    <div data-split-table="car"></div><div data-split-table="team"></div>
  </section>
  <section data-driver-panel="laps" class="hidden">
    <div data-bests-toggle data-bests-class="gamma">
      <input type="radio" name="b" value="overall" checked /><input type="radio" name="b" value="gamma" />
    </div>
  </section>`;
const awards = `
  <section data-driver-panel="awards" class="hidden"><span data-panel-count></span>
    <div data-award-career></div>
    <div data-award-season="17" data-award-count="2"></div><div data-award-season="18" data-award-count="1"></div>
    <p data-awards-empty class="hidden"></p>
  </section>
  <template data-season-tags="17"><b>Speed Demon</b></template>`;

const VIEWS = ['seasons', 'races', 'splits', 'laps', 'awards'];
function page({ owner = false, section = '' } = {}): string {
  const views = owner ? [...VIEWS, 'account'] : VIEWS;
  const only = (v: string) => (v === 'seasons' ? 'data-all-seasons-only' : '');
  return `
  <form data-profile-form data-editing="false">
    <div data-driver-profile data-season="" data-open-section="${section}">
      <select data-profile-season><option value="">All</option></select>
      <select data-profile-count><option value="overall"></option><option value="class"></option></select>
      <select data-profile-view-select>${views.map((v) => `<option value="${v}" ${only(v)}></option>`).join('')}</select>
      ${views.map((v) => `<button type="button" data-profile-view="${v}" ${only(v)}></button>`).join('')}
      <div data-driver-results data-fragment-base="/f" data-fragment-url="/f"></div>
      <div data-driver-awards="/awards"></div>
      ${
        owner
          ? `<section data-driver-panel="account" class="hidden">
              <input type="checkbox" name="hide_name" data-held-setting />
              <div data-account-section="interviews"></div>
              <dialog data-profile-discard-dialog>
                <button type="button" data-profile-keep-editing></button>
                <button type="button" data-profile-discard></button>
              </dialog>
            </section>`
          : ''
      }
    </div>
  </form>`;
}

let fetched: string[];
async function open(search = '', options = {}): Promise<void> {
  window.history.replaceState(null, '', `/drivers/x${search}`);
  document.body.innerHTML = page(options);
  initDriverProfile();
  await settle();
}

beforeEach(() => {
  fetched = [];
  vi.stubGlobal('fetch', (url: string) => {
    fetched.push(url);
    return Promise.resolve(new Response(url === '/awards' ? awards : fragment(url)));
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('views', () => {
  it('open on Races, switch without a request and go into the address', async () => {
    await open();
    expect(shown()).toEqual(['races']);
    click('[data-profile-view="awards"]');
    expect(shown()).toEqual(['awards']);
    expect(window.location.search).toBe('?view=awards');
    expect($('[data-profile-view="awards"]').getAttribute('aria-current')).toBe('true');
    pick('[data-profile-view-select]', 'races');
    expect(window.location.search).toBe('');
    expect(fetched).toEqual(['/f', '/awards']);
  });

  it('copy each season’s award tags into the Seasons table', async () => {
    await open('?view=seasons');
    expect($('[data-award-slot="17"]').textContent).toBe('Speed Demon');
  });

  it('keep the chosen split through a season change', async () => {
    await open('?view=splits');
    click('[data-split-pick="team"]');
    pick('[data-profile-season]', '17');
    await settle();
    expect($('[data-split-table="team"]').classList.contains('hidden')).toBe(false);
    expect($('[data-split-table="car"]').classList.contains('hidden')).toBe(true);
  });
});

describe('Count', () => {
  it('sets the page’s count and the Best Laps record without a request', async () => {
    await open('?view=laps');
    pick('[data-profile-count]', 'class');
    expect($('[data-driver-profile]').dataset.count).toBe('class');
    expect($<HTMLInputElement>('input[value="gamma"]').checked).toBe(true);
    expect(window.location.search).toBe('?view=laps&count=class');
    expect(fetched).toHaveLength(2);
  });
});

describe('Season', () => {
  it('loads the main fragment again, hides Seasons and filters Awards in place', async () => {
    await open('?view=seasons');
    pick('[data-profile-season]', '17');
    await settle();
    expect(fetched).toEqual(['/f', '/awards', '/f?season=17']);
    expect(shown()).toEqual(['races']);
    expect($('[data-profile-view="seasons"]').classList.contains('hidden')).toBe(true);
    expect($('[data-award-season="18"]').classList.contains('hidden')).toBe(true);
    expect($('[data-award-career]').classList.contains('hidden')).toBe(true);
    expect($('[data-panel-count]').textContent).toBe('2');
    expect(window.location.search).toBe('?season=17');
  });

  it('drops an older answer that arrives after a newer one', async () => {
    await open();
    const answers: Record<string, (r: Response) => void> = {};
    vi.stubGlobal('fetch', (url: string) => new Promise((resolve) => (answers[url] = resolve)));
    pick('[data-profile-season]', '17');
    pick('[data-profile-season]', '18');
    answers['/f?season=18'](new Response(fragment('new')));
    await settle();
    answers['/f?season=17'](new Response(fragment('old')));
    await settle();
    expect($('[data-loaded]').textContent).toBe('new');
    expect($('[data-driver-results]').hasAttribute('aria-busy')).toBe(false);
  });

  it('says so when a load fails', async () => {
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 500 })));
    pick('[data-profile-season]', '17');
    await settle();
    expect($('[data-driver-results]').textContent).toContain('Couldn’t load this driver’s stats');
  });
});

describe('My Account', () => {
  it('opens editing and stays out of the address; leaving with nothing changed asks nothing', async () => {
    await open('', { owner: true });
    click('[data-profile-view="account"]');
    expect($('form').dataset.editing).toBe('true');
    expect(shown()).toEqual(['account']);
    expect(window.location.search).toBe('');
    click('[data-profile-view="splits"]');
    expect($('form').dataset.editing).toBe('false');
    expect(shown()).toEqual(['splits']);
  });

  it('asks before leaving unsaved changes: Keep editing stays, Discard goes where asked', async () => {
    await open('', { owner: true });
    click('[data-profile-view="account"]');
    const box = $<HTMLInputElement>('[data-held-setting]');
    box.checked = true;
    click('[data-profile-view="splits"]');
    expect($<HTMLDialogElement>('dialog').open).toBe(true);
    expect(shown()).toEqual(['account']);
    click('[data-profile-keep-editing]');
    expect(shown()).toEqual(['account']);
    click('[data-profile-view="awards"]');
    click('[data-profile-discard]');
    expect(shown()).toEqual(['awards']);
    expect(box.checked).toBe(false);
  });

  it('scrolls once to the section a link names', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    await open('', { owner: true, section: 'interviews' });
    expect(scroll).not.toHaveBeenCalled();
    click('[data-profile-view="account"]');
    click('[data-profile-view="races"]');
    click('[data-profile-view="account"]');
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockRestore();
  });
});

describe('profileQuery', () => {
  it('leaves defaults and My Account out and keeps other parameters', () => {
    expect(profileQuery('?saved=1&view=laps', { view: 'races', count: 'overall', season: null })).toBe(
      '?saved=1',
    );
    expect(profileQuery('', { view: 'moves', count: 'class', season: 17 })).toBe(
      '?view=moves&count=class&season=17',
    );
    expect(profileQuery('', { view: 'account', count: 'overall', season: null })).toBe('');
  });
});
