// @vitest-environment happy-dom
/** The Spotter Guide's details: a driver's liveries take turns in the popup and beside the numbers (BR6.5, BR6.6). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/scripts/spotterGuide';
import { CYCLE_MS } from '../../src/scripts/cycle';

const details = `<div data-detail="liveries" hidden><div data-detail="picture">
    <img data-detail="image"><p data-detail="livery"></p></div>
    <div data-cycle-controls data-cycle-thing="livery" data-cycle-things="liveries" hidden>
      <button data-cycle-previous></button><div data-cycle-markers></div><button data-cycle-next></button>
      <button data-cycle-play></button><span data-cycle-status></span></div></div>
  <span data-detail="number"></span><h2 data-detail="name"></h2><span data-detail="car"></span>`;
const tile = (number: string, name: string, liveries: object[]) =>
  `<button data-spotter-tile data-number="${number}" data-name="${name}" data-class="Alpha"
    data-liveries='${JSON.stringify(liveries)}'></button>`;
const TWO = [
  { name: 'Night Shift', car: 'Audi', image: '/a.webp' },
  { name: '', car: 'Honda', image: '/b.webp' },
];
const $ = <E extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<E>(selector)!;
const inside = (area: string, name: string) => $(`${area} [data-detail="${name}"]`);
const shows = (area: string) => [
  inside(area, 'image').getAttribute('src'),
  inside(area, 'livery').textContent,
  inside(area, 'car').textContent,
  inside(area, 'image').getAttribute('alt'),
];
const POPUP = '[data-spotter-dialog]';
const STAGE = '[data-spotter-stage]';

function open(view: string): void {
  window.history.replaceState(null, '', `/spotter-guide?view=${view}`);
  document.body.innerHTML = `<div data-spotter><input data-spotter-search>
    <select data-spotter-view><option value="cards"></option><option value="teams"></option><option value="numbers"></option></select>
    <div data-spotter-list>${tile('4', 'Ann', TWO)}${tile('61', 'Bob', [{ name: 'Solo', car: 'Audi', image: '/c.webp' }])}
      ${tile('7', 'Cy', [{ name: '', car: '', image: '' }])}</div>
    <section data-spotter-stage hidden>${details}<p data-spotter-picked></p></section>
    <dialog data-spotter-dialog><button data-spotter-close></button>${details}</dialog></div>`;
  document.dispatchEvent(new Event('astro:page-load'));
}
const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-spotter-tile]')];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  document.dispatchEvent(new Event('astro:before-swap'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the popup', () => {
  beforeEach(() => open('cards'));

  it('starts on the active livery and changes picture, name, car and description together', () => {
    tiles()[0].click();
    expect(shows(POPUP)).toEqual(['/a.webp', 'Night Shift', 'Audi', 'Number 4, Audi']);
    vi.advanceTimersByTime(CYCLE_MS);
    expect(shows(POPUP)).toEqual(['/b.webp', '', 'Honda', 'Number 4, Honda']);
    $(`${POPUP} [data-cycle-previous]`).click();
    expect($(`${POPUP} [data-cycle-status]`).textContent).toBe('Livery 1 of 2: Night Shift, Audi');
  });

  it('stops when it closes and starts again from the active livery', () => {
    tiles()[0].click();
    vi.advanceTimersByTime(CYCLE_MS);
    $('[data-spotter-close]').click();
    $(POPUP).dispatchEvent(new Event('close'));
    expect(vi.getTimerCount()).toBe(0);
    tiles()[0].click();
    expect(shows(POPUP)[0]).toBe('/a.webp');
  });

  it('shows one livery without controls, and no picture area without a picture', () => {
    tiles()[1].click();
    expect(shows(POPUP)[1]).toBe('Solo');
    expect($(`${POPUP} [data-cycle-controls]`).hidden).toBe(true);
    tiles()[2].click();
    expect(inside(POPUP, 'liveries').hidden).toBe(true);
    expect(shows(POPUP)[2]).toBe('Not raced yet');
  });

  it('leaves the space of a picture that cannot load empty', () => {
    tiles()[0].click();
    inside(POPUP, 'image').dispatchEvent(new Event('error'));
    expect(inside(POPUP, 'image').style.visibility).toBe('hidden');
    vi.advanceTimersByTime(CYCLE_MS);
    expect(inside(POPUP, 'image').style.visibility).toBe('');
  });
});

describe('the teams', () => {
  it('shows the logo before each team name, and its initials without one', () => {
    open('teams');
    const [ann, bob, cy] = tiles();
    Object.assign(ann.dataset, { team: 'Tidewater Racing', teamId: 't', teamLogo: '/t.webp' });
    Object.assign(bob.dataset, { team: 'Apex Racing Team', teamId: 'a' });
    delete cy.dataset.teamId;
    $<HTMLSelectElement>('[data-spotter-view]').value = 'teams';
    $('[data-spotter-view]').dispatchEvent(new Event('change'));
    const heads = [...document.querySelectorAll('.spotter-team h2')];
    expect(heads.map((h) => h.textContent)).toEqual(['ARTApex Racing Team', 'Tidewater Racing', 'No team']);
    const logo = heads[1].firstElementChild as HTMLImageElement;
    expect([logo.getAttribute('src'), logo.alt]).toEqual(['/t.webp', '']);
    logo.dispatchEvent(new Event('error'));
    expect(heads[1].firstElementChild?.textContent).toBe('TR');
    expect(heads[2].children).toHaveLength(1);
  });
});

describe('beside the numbers', () => {
  beforeEach(() => open('numbers'));
  const search = (text: string) => {
    $<HTMLInputElement>('[data-spotter-search]').value = text;
    $('[data-spotter-search]').dispatchEvent(new Event('input'));
  };

  it('keeps going while a search leaves the same driver picked', () => {
    vi.advanceTimersByTime(CYCLE_MS);
    search('an');
    expect(shows(STAGE)[0]).toBe('/b.webp');
    expect($('[data-spotter-picked]').textContent).toBe('Number 4, Ann, Alpha, No team');
  });

  it('stops for another driver, for no driver and for another view', () => {
    tiles()[1].click();
    expect(vi.getTimerCount()).toBe(0);
    expect($('[data-spotter-picked]').textContent).toContain('Bob');
    tiles()[0].click();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    search('zzz');
    expect(vi.getTimerCount()).toBe(0);
    search('');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    $<HTMLSelectElement>('[data-spotter-view]').value = 'cards';
    $('[data-spotter-view]').dispatchEvent(new Event('change'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
