// @vitest-environment happy-dom
/**
 * The driver profile on a page: switching views, Class, Show Percentages and Season, a slow season load overtaken by a newer one,
 * award tags copied into place, and the driver's own views opening and leaving with editing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { profileQuery } from '../../src/scripts/driverProfile';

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
  const views = owner ? [...VIEWS, 'liveries', 'account', 'notifications'] : VIEWS;
  const only = (v: string) => (v === 'seasons' ? 'data-all-seasons-only' : '');
  return `
  <form data-profile-form data-editing="false">
    <div data-driver-profile data-season="" data-open-view="${section}">
      <select data-profile-season><option value="">All</option></select>
      <select data-profile-count><option value="overall"></option><option value="class"></option></select>
      <input type="checkbox" data-profile-percent />
      <select data-profile-view-select>${views.map((v) => `<option value="${v}" ${only(v)}></option>`).join('')}</select>
      ${views.map((v) => `<button type="button" data-profile-view="${v}" ${only(v)}></button>`).join('')}
      <div data-driver-results data-fragment-base="/f" data-fragment-url="/f"></div>
      <div data-driver-awards="/awards"></div>
      ${
        owner
          ? `<div data-account-views class="hidden">
              <section data-driver-panel="liveries" class="hidden"></section>
              <section data-driver-panel="account" class="hidden">
                <input type="checkbox" name="hide_name" data-held-setting />
                <button type="button" data-reset-password-open></button>
              </section>
              <section data-driver-panel="notifications" class="hidden"></section>
              <p data-in-place-status="reset-password">old</p>
              <dialog data-reset-password-dialog>
                <div data-in-place="reset-password">
                  <input type="hidden" name="cf-turnstile-response" value="token" />
                  <p data-in-place-status="reset-password">old</p>
                  <button type="button" data-in-place-intent="reset-password">Send Email</button>
                </div>
              </dialog>
              <dialog data-profile-discard-dialog>
                <button type="button" data-profile-keep-editing></button>
                <button type="button" data-profile-discard></button>
              </dialog>
            </div>`
          : ''
      }
    </div>
  </form>`;
}

let fetched: string[];
async function open(search = '', options = {}): Promise<void> {
  window.history.replaceState(null, '', `/drivers/x${search}`);
  document.body.innerHTML = page(options);
  document.dispatchEvent(new Event('astro:page-load')); // both scripts start from it, as on the site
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

  it('copy each season’s award tags into its slot', async () => {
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

describe('Class', () => {
  it('sets the page’s count and the Best Laps record without a request', async () => {
    await open('?view=laps');
    pick('[data-profile-count]', 'class');
    expect($('[data-driver-profile]').dataset.count).toBe('class');
    expect($<HTMLInputElement>('input[value="gamma"]').checked).toBe(true);
    expect(window.location.search).toBe('?view=laps&count=class');
    expect(fetched).toHaveLength(2);
  });
});

describe('Show Percentages', () => {
  const tick = (checked: boolean) => {
    const box = $<HTMLInputElement>('[data-profile-percent]');
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const root = () => $('[data-driver-profile]');

  it('starts off, and goes into and out of the address without a request (BR7.1)', async () => {
    await open('?view=splits');
    expect(root().dataset.percent).toBe('false');
    tick(true);
    expect(root().dataset.percent).toBe('true');
    expect(window.location.search).toBe('?view=splits&percent=1');
    tick(false);
    expect(root().dataset.percent).toBe('false');
    expect(window.location.search).toBe('?view=splits');
    expect(fetched).toHaveLength(2);
  });

  it('opens ticked from the address, and stays on through a season change; anything but 1 is off', async () => {
    await open('?percent=1');
    expect($<HTMLInputElement>('[data-profile-percent]').checked).toBe(true);
    pick('[data-profile-season]', '17');
    await settle();
    expect(root().dataset.percent).toBe('true');
    expect(window.location.search).toBe('?percent=1&season=17');
    await open('?percent=yes');
    expect(root().dataset.percent).toBe('false');
  });

  it('is no unsaved change, and asks first when leaving one in the driver’s own views', async () => {
    await open('?view=account', { owner: true });
    tick(true);
    expect($<HTMLDialogElement>('[data-profile-discard-dialog]').open).toBe(false);
    expect(shown()).toEqual(['races']);
    expect(root().dataset.percent).toBe('true');
    click('[data-profile-view="account"]');
    $<HTMLInputElement>('[data-held-setting]').checked = true;
    tick(false);
    // Until the question is answered the box keeps saying what is on.
    expect($<HTMLDialogElement>('[data-profile-discard-dialog]').open).toBe(true);
    expect($<HTMLInputElement>('[data-profile-percent]').checked).toBe(true);
    click('[data-profile-discard]');
    expect(root().dataset.percent).toBe('false');
    expect($<HTMLInputElement>('[data-profile-percent]').checked).toBe(false);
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

describe('the driver’s own views', () => {
  it('open editing and go into the address; leaving with nothing changed asks nothing', async () => {
    await open('', { owner: true });
    click('[data-profile-view="account"]');
    expect($('form').dataset.editing).toBe('true');
    expect(shown()).toEqual(['account']);
    expect($('[data-account-views]').classList.contains('hidden')).toBe(false);
    expect(window.location.search).toBe('?view=account');
    click('[data-profile-view="splits"]');
    expect($('form').dataset.editing).toBe('false');
    expect(shown()).toEqual(['splits']);
    expect($('[data-account-views]').classList.contains('hidden')).toBe(true);
  });

  it('keep unsaved changes from one to the next without asking', async () => {
    await open('', { owner: true });
    click('[data-profile-view="account"]');
    const box = $<HTMLInputElement>('[data-held-setting]');
    box.checked = true;
    click('[data-profile-view="notifications"]');
    expect(shown()).toEqual(['notifications']);
    expect($<HTMLDialogElement>('[data-profile-discard-dialog]').open).toBe(false);
    expect(box.checked).toBe(true);
    expect($('form').dataset.editing).toBe('true');
  });

  it('ask before leaving unsaved changes: Keep editing stays, Discard goes where asked', async () => {
    await open('', { owner: true });
    click('[data-profile-view="account"]');
    const box = $<HTMLInputElement>('[data-held-setting]');
    box.checked = true;
    click('[data-profile-view="splits"]');
    expect($<HTMLDialogElement>('[data-profile-discard-dialog]').open).toBe(true);
    expect(shown()).toEqual(['account']);
    click('[data-profile-keep-editing]');
    expect(shown()).toEqual(['account']);
    click('[data-profile-view="awards"]');
    click('[data-profile-discard]');
    expect(shown()).toEqual(['awards']);
    expect(box.checked).toBe(false);
  });

  it('open from an address or from the view a link names, which replaces its edit and tab', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    await open('?view=notifications', { owner: true });
    expect(shown()).toEqual(['notifications']);
    expect($('form').dataset.editing).toBe('true');
    expect(scroll).not.toHaveBeenCalled();
    await open('?edit=1&tab=privacy', { owner: true, section: 'account' });
    expect(shown()).toEqual(['account']);
    expect(window.location.search).toBe('?view=account');
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockRestore();
  });

  it('still ask about unsaved changes after a fragment announces the page again', async () => {
    await open('?view=account', { owner: true });
    document.dispatchEvent(new Event('astro:page-load'));
    $<HTMLInputElement>('[data-held-setting]').checked = true;
    document.dispatchEvent(new Event('astro:page-load'));
    click('[data-profile-view="races"]');
    expect($<HTMLDialogElement>('[data-profile-discard-dialog]').open).toBe(true);
    expect(shown()).toEqual(['account']);
  });

  it('are not opened for a visitor', async () => {
    await open('?view=account');
    expect(shown()).toEqual(['races']);
  });
});

describe('Reset Password', () => {
  const statuses = () =>
    [...document.querySelectorAll('[data-in-place-status="reset-password"]')].map((s) => s.textContent);
  const answer = (ok: boolean, message: string) =>
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify({ ok, message }))));

  it('asks in a popup first, stays open on a failure and closes once the email is sent', async () => {
    await open('?view=account', { owner: true });
    const dialog = $<HTMLDialogElement>('[data-reset-password-dialog]');
    expect(dialog.open).toBe(false);
    click('[data-reset-password-open]');
    expect(dialog.open).toBe(true);
    expect(statuses()).toEqual(['', '']);
    answer(false, 'Please complete the check and try again.');
    click('[data-in-place-intent="reset-password"]');
    await settle();
    expect(dialog.open).toBe(true);
    expect(statuses()[1]).toBe('Please complete the check and try again.');
    answer(true, 'Sent.');
    click('[data-in-place-intent="reset-password"]');
    await settle();
    expect(dialog.open).toBe(false);
    expect(statuses()[0]).toBe('Sent.');
  });
});

describe('profileQuery', () => {
  it('leaves defaults out and keeps other parameters', () => {
    expect(
      profileQuery('?saved=1&view=laps', { view: 'races', count: 'overall', percent: false, season: null }),
    ).toBe('?saved=1');
    expect(profileQuery('', { view: 'moves', count: 'class', percent: true, season: 17 })).toBe(
      '?view=moves&count=class&percent=1&season=17',
    );
    expect(
      profileQuery('?edit=1&tab=x', { view: 'account', count: 'overall', percent: false, season: null }),
    ).toBe('?view=account');
  });
});
