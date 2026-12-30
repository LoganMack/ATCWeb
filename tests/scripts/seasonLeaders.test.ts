// @vitest-environment happy-dom
/**
 * The homepage Season Leaders card in a browser-like page (BR7.12, BR8.2, BR8.3, BR9.1, D4): a class change
 * disables Leader and moves off it, the list is rebuilt from the data block with text only, a hidden driver
 * has no link, an empty list says so, and a second init does not bind twice.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { SeasonLeadersPayload } from '../../src/lib/home/seasonLeadersPayload';
import { initSeasonLeadersWidget } from '../../src/scripts/seasonLeaders';

const PAYLOAD: SeasonLeadersPayload = {
  lists: {
    'rookie:overall': [{ d: 'a', p: 1, v: '212 pts', c: 'Gamma', r: null }],
    'leader:overall': [{ d: 'a', p: 1, v: '48 laps led', c: 'Gamma', r: null }],
    'rookie:gamma': [
      { d: 'a', p: 1, v: '212 pts', c: null, r: null },
      { d: 'h', p: 2, v: '150 pts', c: null, r: null },
    ],
    'dominator:gamma': [{ d: 'a', p: 1, v: '21.402s margin', c: null, r: 'R3 Race 2' }],
    'rookie:delta': [],
  },
  drivers: {
    a: {
      name: 'J. Smith',
      number: '027',
      href: '/drivers/a',
      flags: ['gb', 'ie'],
      flagTitle: 'United Kingdom / Ireland',
      car: {
        src: 'https://img.test/car.png',
        initials: 'PO',
        title: 'Porsche: 3 races',
        tint: true,
        more: true,
      },
      team: { src: null, initials: 'RT', title: 'Red Team', tint: false, more: false },
    },
    h: { name: 'Hidden Driver', number: null, href: null, flags: [], flagTitle: '', car: null, team: null },
  },
  classTags: { Gamma: 'class-tag gamma', Delta: 'class-tag delta' },
};

const OPTIONS: [string, string, string][] = [
  ['rookie', 'Rookie of the Season', 'overall gamma delta'],
  ['sublimeFinesse', 'Sublime Finesse', 'overall gamma delta'],
  ['leader', 'Leader', 'overall'],
  ['dominator', 'Dominator', 'overall gamma delta'],
];

function mountCard(payload: SeasonLeadersPayload = PAYLOAD) {
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  document.body.innerHTML = `
    <div data-season-leaders data-state="ok">
      <select id="season-leaders-category" aria-label="Award category">
        ${OPTIONS.map(([v, l, c]) => `<option value="${v}" data-classes="${c}" data-label="${l}">${l}</option>`).join('')}
      </select>
      <select id="season-leaders-class" aria-label="Class">
        <option value="overall">Overall</option><option value="gamma">Gamma</option><option value="delta">Delta</option>
      </select>
      <ol id="season-leaders-list" aria-live="polite" data-category="rookie" data-class="overall"><li>server row</li></ol>
      <template id="season-leaders-row"><li class="list-row"><span data-slot="position"></span><span><a data-slot="link" class="driver-link"></a><span data-slot="name"></span><span data-slot="number"></span></span><span data-slot="flag"></span><span data-slot="car"></span><span data-slot="team"></span><span data-slot="class"></span><span data-slot="round"></span><span data-slot="value"></span></li></template>
      <script type="application/json" id="season-leaders-data">${json}</script>
    </div>`;
  const q = <T extends Element>(sel: string) => document.querySelector(sel) as T;
  return {
    category: q<HTMLSelectElement>('#season-leaders-category'),
    leaderClass: q<HTMLSelectElement>('#season-leaders-class'),
    list: q<HTMLOListElement>('#season-leaders-list'),
  };
}

function change(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

describe('Season Leaders card', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps the server-rendered default list until a select changes', () => {
    const { list } = mountCard();
    initSeasonLeadersWidget();
    expect(list.textContent).toBe('server row');
  });

  it('disables Leader for a class, with the Overall only text, and moves off it', () => {
    const { category, leaderClass, list } = mountCard();
    initSeasonLeadersWidget();
    change(category, 'leader');
    expect(list.textContent).toContain('48 laps led');

    change(leaderClass, 'gamma');
    const leader = category.querySelector('option[value="leader"]') as HTMLOptionElement;
    expect(leader.disabled).toBe(true);
    expect(leader.textContent).toBe('Leader (Overall only)');
    expect(category.value).toBe('rookie');

    change(leaderClass, 'overall');
    expect(leader.disabled).toBe(false);
    expect(leader.textContent).toBe('Leader');
  });

  it('rebuilds the rows from the data block: name link, number, flags, logos, round and value', () => {
    const { category, leaderClass, list } = mountCard();
    initSeasonLeadersWidget();
    change(leaderClass, 'gamma');
    change(category, 'dominator');
    const row = list.querySelector('li') as HTMLElement;
    const link = row.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/drivers/a');
    expect(link.textContent).toBe('J. Smith');
    expect(row.querySelector('[data-slot="number"]')?.textContent).toBe(' #027');
    expect(row.querySelectorAll('[data-slot="flag"] img')).toHaveLength(2);
    expect(row.querySelector('[data-slot="car"] img')?.getAttribute('src')).toBe('https://img.test/car.png');
    expect(row.querySelector('[data-slot="car"]')?.textContent).toBe('+');
    expect(row.querySelector('[data-slot="team"]')?.textContent).toBe('RT');
    expect(row.querySelector('[data-slot="class"]')).toBeNull();
    expect(row.querySelector('[data-slot="round"]')?.textContent).toBe('R3 Race 2');
    expect(row.querySelector('[data-slot="value"]')?.textContent).toBe('21.402s margin');
  });

  it('shows the class tag on Overall lists only', () => {
    const { category, list } = mountCard();
    initSeasonLeadersWidget();
    change(category, 'leader');
    const tag = list.querySelector('[data-slot="class"]') as HTMLElement;
    expect(tag.textContent).toBe('Gamma');
    expect(tag.className).toBe('class-tag gamma');
  });

  it('draws a hidden driver as plain text with no link', () => {
    const { leaderClass, list } = mountCard();
    initSeasonLeadersWidget();
    change(leaderClass, 'gamma');
    const hidden = list.querySelectorAll('li')[1];
    expect(hidden.querySelector('a')).toBeNull();
    expect(hidden.querySelector('[data-slot="name"]')?.textContent).toBe('Hidden Driver');
    expect(hidden.querySelector('[data-slot="number"]')).toBeNull();
  });

  it('says no driver qualifies for an empty list, and never runs data as markup', () => {
    const evil: SeasonLeadersPayload = {
      ...PAYLOAD,
      lists: {
        ...PAYLOAD.lists,
        'rookie:gamma': [{ d: 'x', p: 1, v: '<img src=x onerror=alert(1)>', c: null, r: null }],
      },
      drivers: { ...PAYLOAD.drivers, x: { ...PAYLOAD.drivers.h, name: '<b>bold</b>' } },
    };
    const { leaderClass, list } = mountCard(evil);
    initSeasonLeadersWidget();
    change(leaderClass, 'delta');
    expect(list.textContent).toBe('No driver qualifies yet.');
    change(leaderClass, 'gamma');
    expect(list.querySelector('b')).toBeNull();
    expect(list.querySelector('[data-slot="value"] img')).toBeNull();
    expect(list.querySelector('[data-slot="value"]')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('binds once, however often astro:page-load fires', () => {
    const { leaderClass, list } = mountCard();
    initSeasonLeadersWidget();
    initSeasonLeadersWidget();
    let draws = 0;
    new MutationObserver(() => (draws += 1)).observe(list, { childList: true });
    change(leaderClass, 'gamma');
    return Promise.resolve().then(() => expect(draws).toBe(1));
  });
});
