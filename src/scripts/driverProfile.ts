// The driver profile's view list and its Season, Class (kept as `count`) and Show Percentages filters
// (docs/driver-profile.md), imported by src/pages/drivers/[id].astro only. All but Season switch what is
// already on the page; Season fetches the main fragment again. Scripts inside a fragment never run, so
// everything listens from here.
import {
  DEFAULT_ACCOUNT_VIEW,
  DEFAULT_PROFILE_VIEW,
  isAccountView,
  resolveProfileCount,
  resolveProfileView,
  type ProfileCount,
  type ProfileViewKey,
} from '../lib/driverPage/views';
import { loadFragment, type FragmentOptions } from './fragmentLoader';
import { leaveEditing, PROFILE_EDITING_EVENT, startEditing } from './profileEditing';
import { resetHiddenSorts } from './sortable-table';

export interface ProfileState {
  view: ProfileViewKey;
  count: ProfileCount;
  /** Show Percentages is ticked. */
  percent: boolean;
  /** Null for every season. */
  season: number | null;
}

/** The address of a state. Defaults stay out of it, and `view` replaces a link's `edit` and `tab`; the rest is kept. */
export function profileQuery(search: string, state: ProfileState): string {
  const params = new URLSearchParams(search);
  const set = (name: string, value: string | null) =>
    value === null ? params.delete(name) : params.set(name, value);
  set('edit', null);
  set('tab', null);
  set('view', state.view === DEFAULT_PROFILE_VIEW ? null : state.view);
  set('count', state.count === 'overall' ? null : state.count);
  set('percent', state.percent ? '1' : null);
  set('season', state.season === null ? null : String(state.season));
  const query = params.toString();
  return query ? `?${query}` : '';
}

const ERROR_CARD =
  '<div class="rounded-xl border border-white/10 bg-brand-ink p-4 text-sm text-white/60 sm:p-6">Couldn’t load this driver’s stats right now — try refreshing the page.</div>';
const AWARDS_ERROR =
  '<section data-driver-panel="awards" class="hidden min-w-0 rounded-xl border border-white/10 bg-brand-ink p-4 sm:p-6"><h2 class="mb-4 font-display text-2xl leading-none">Awards</h2><p class="text-sm text-white/60">Couldn’t load this driver’s awards right now — try refreshing the page.</p></section>';

let state: ProfileState = { view: DEFAULT_PROFILE_VIEW, count: 'overall', percent: false, season: null };
/** Where leaving the driver's own views goes back to, and which of them editing opens. */
let publicView: ProfileViewKey = DEFAULT_PROFILE_VIEW;
let accountView: ProfileViewKey = DEFAULT_ACCOUNT_VIEW;
let breakdown: string | null = null;
let seasonRequest = 0;

const profileRoot = () => document.querySelector<HTMLElement>('[data-driver-profile]');
const isOwner = (root: HTMLElement) => root.querySelector('[data-profile-view="account"]') !== null;

/** Copies each season's award tags from the Awards fragment to the totals card. */
function fillAwardSlots(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-award-slot]').forEach((slot) => {
    const tags = root.querySelector<HTMLTemplateElement>(
      `template[data-season-tags="${slot.dataset.awardSlot}"]`,
    );
    if (tags) slot.replaceChildren(tags.content.cloneNode(true));
  });
}

/** The Awards fragment always holds every season; a picked season hides the others and career honours. */
function filterAwards(root: HTMLElement): void {
  const groups = [...root.querySelectorAll<HTMLElement>('[data-award-season]')];
  let shown = 0;
  for (const group of groups) {
    const show = state.season === null || group.dataset.awardSeason === String(state.season);
    group.classList.toggle('hidden', !show);
    if (show) shown += Number(group.dataset.awardCount ?? 0);
  }
  root.querySelector('[data-award-career]')?.classList.toggle('hidden', state.season !== null);
  root.querySelector('[data-awards-empty]')?.classList.toggle('hidden', shown > 0);
  const count = root.querySelector('[data-driver-panel="awards"] [data-panel-count]');
  if (count) count.textContent = String(shown);
}

function applyBreakdown(root: HTMLElement): void {
  const tables = [...root.querySelectorAll<HTMLElement>('[data-split-table]')];
  if (!tables.some((t) => t.dataset.splitTable === breakdown)) {
    breakdown = tables[0]?.dataset.splitTable ?? null;
  }
  tables.forEach((t) => t.classList.toggle('hidden', t.dataset.splitTable !== breakdown));
  root.querySelectorAll<HTMLElement>('[data-split-pick]').forEach((button) => {
    const active = String(button.dataset.splitPick === breakdown);
    button.dataset.active = active; // .btn[data-active] styles the picked button (global.css)
    button.setAttribute('aria-pressed', active);
  });
  const select = root.querySelector<HTMLSelectElement>('[data-split-select]');
  if (select && breakdown) select.value = breakdown;
}

/** Best Laps starts from the record Class asks for; the visitor can still pick another one. */
function applyBestsRecord(root: HTMLElement): void {
  const toggle = root.querySelector<HTMLElement>('[data-bests-toggle]');
  const key = state.count === 'class' ? toggle?.dataset.bestsClass : 'overall';
  const radio = toggle?.querySelector<HTMLInputElement>(`input[value="${key}"]`);
  if (radio) radio.checked = true;
}

/** Moves the seasons the fragment found into the dropdown; a season the driver didn't race falls back to all. */
function syncSeasons(root: HTMLElement): void {
  const template = root.querySelector<HTMLTemplateElement>('template[data-profile-seasons]');
  const select = root.querySelector<HTMLSelectElement>('[data-profile-season]');
  if (!template || !select) return;
  [...select.options].slice(1).forEach((option) => option.remove());
  select.append(template.content.cloneNode(true));
  template.remove();
  if (state.season !== null && ![...select.options].some((o) => o.value === String(state.season))) {
    state.season = null;
  }
}

/** Puts the page in step with the state. Safe to run again: every fragment load ends with it. */
function render(root: HTMLElement): void {
  syncSeasons(root);
  const { view, count, percent, season } = state;
  root.dataset.count = count;
  root.dataset.percent = String(percent);
  root.querySelectorAll<HTMLElement>('[data-profile-view]').forEach((button) => {
    button.setAttribute('aria-current', String(button.dataset.profileView === view));
    button.classList.toggle('hidden', season !== null && button.hasAttribute('data-all-seasons-only'));
  });
  const viewSelect = root.querySelector<HTMLSelectElement>('[data-profile-view-select]');
  if (viewSelect) {
    for (const option of viewSelect.options) {
      option.hidden = option.disabled = season !== null && option.hasAttribute('data-all-seasons-only');
    }
    viewSelect.value = view;
  }
  const seasonSelect = root.querySelector<HTMLSelectElement>('[data-profile-season]');
  if (seasonSelect) seasonSelect.value = season === null ? '' : String(season);
  const countSelect = root.querySelector<HTMLSelectElement>('[data-profile-count]');
  if (countSelect) countSelect.value = count;
  const percentBox = root.querySelector<HTMLInputElement>('[data-profile-percent]');
  if (percentBox) percentBox.checked = percent;

  root.querySelectorAll<HTMLElement>('[data-driver-panel]').forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.driverPanel !== view);
  });
  // The driver's own views are private housekeeping: the totals step aside for them.
  root.querySelector('[data-driver-results]')?.classList.toggle('hidden', isAccountView(view));
  root.querySelector('[data-account-views]')?.classList.toggle('hidden', !isAccountView(view));
  root.querySelector('[data-driver-awards]')?.classList.toggle('hidden', view !== 'awards');
  fillAwardSlots(root);
  filterAwards(root);
  applyBreakdown(root);
  resetHiddenSorts(root);
}

function commit(root: HTMLElement): void {
  if (isAccountView(state.view)) accountView = state.view;
  else publicView = state.view;
  const { pathname, search, hash } = window.location;
  const query = profileQuery(search, state);
  if (query !== search) window.history.replaceState(window.history.state, '', pathname + query + hash);
  render(root);
}

/** Loads the main fragment for the current season; an older request that answers late is dropped. */
async function loadResults(root: HTMLElement): Promise<void> {
  const results = root.querySelector<HTMLElement>('[data-driver-results]');
  if (!results?.dataset.fragmentUrl) return;
  const request = ++seasonRequest;
  results.setAttribute('aria-busy', 'true');
  results.classList.add('opacity-60');
  const options: FragmentOptions = {
    label: 'Driver profile',
    logMessage: 'Failed to load driver profile data:',
    errorHtml: ERROR_CARD,
    checkResponse: () => (request === seasonRequest ? undefined : new Promise<never>(() => {})),
    afterInsert: () => {
      render(root);
      applyBestsRecord(root);
    },
  };
  await loadFragment(results, options);
  results.removeAttribute('aria-busy');
  results.classList.remove('opacity-60');
}

function setSeason(root: HTMLElement, season: number | null): void {
  state.season = season;
  state.view = resolveProfileView(state.view, { season, isOwner: isOwner(root) });
  const results = root.querySelector<HTMLElement>('[data-driver-results]');
  if (results) {
    results.dataset.fragmentUrl = `${results.dataset.fragmentBase}${season === null ? '' : `?season=${season}`}`;
  }
  commit(root);
  void loadResults(root);
}

/** Leaves the driver's own views for a public one first; unsaved changes ask, and `then` waits for the answer. */
let afterLeaving: (() => void) | null = null;
function onPublicView(then: () => void): void {
  if (!isAccountView(state.view)) {
    then();
    return;
  }
  afterLeaving = then;
  leaveEditing();
}

function showView(root: HTMLElement, key: string | undefined): void {
  if (key === state.view) return;
  const next = resolveProfileView(key, { season: state.season, isOwner: isOwner(root) });
  if (!isAccountView(next)) {
    onPublicView(() => {
      state.view = next;
      commit(root);
    });
    return;
  }
  // From one of the driver's own views to another, editing goes on and unsaved changes are kept.
  const editing = isAccountView(state.view);
  accountView = next;
  if (editing) {
    state.view = next;
    commit(root);
  } else startEditing();
}

/** The driver's own views and editing are one thing, so the nav's Edit, Save and Cancel buttons move the view too. */
function onEditing(e: Event): void {
  const root = profileRoot();
  if (!root || root.dataset.profileReady !== 'true') return;
  const { editing } = (e as CustomEvent<{ editing: boolean }>).detail;
  state.view = editing ? accountView : publicView;
  const then = afterLeaving;
  afterLeaving = null;
  // After a discard the form's own reset has put the dropdowns back too, so render even with no change.
  if (!editing && then) then();
  else commit(root);
}

function onClick(e: MouseEvent): void {
  const root = profileRoot();
  const target = e.target as HTMLElement | null;
  if (!root || !target || !root.contains(target)) return;
  if (target.closest('[data-profile-keep-editing]')) {
    afterLeaving = null;
    return;
  }
  const view = target.closest<HTMLElement>('[data-profile-view]');
  if (view) {
    showView(root, view.dataset.profileView);
    return;
  }
  const pick = target.closest<HTMLElement>('[data-split-pick]');
  if (pick) {
    breakdown = pick.dataset.splitPick ?? null;
    applyBreakdown(root);
  }
}

function onChange(e: Event): void {
  const root = profileRoot();
  const target = e.target;
  if (!root || !(target instanceof HTMLElement) || !root.contains(target)) return;
  if (target instanceof HTMLInputElement && target.hasAttribute('data-profile-percent')) {
    const { checked } = target;
    target.checked = state.percent;
    onPublicView(() => {
      state.percent = checked;
      commit(root);
    });
    return;
  }
  if (!(target instanceof HTMLSelectElement)) return;
  const { value } = target;
  if (target.hasAttribute('data-profile-view-select')) {
    // Until an unsaved-changes question is answered the dropdown keeps naming the view on screen.
    target.value = state.view;
    showView(root, value);
  } else if (target.hasAttribute('data-profile-season')) {
    target.value = state.season === null ? '' : String(state.season);
    onPublicView(() => setSeason(root, value ? Number(value) : null));
  } else if (target.hasAttribute('data-profile-count')) {
    target.value = state.count;
    onPublicView(() => {
      state.count = resolveProfileCount(value);
      commit(root);
      applyBestsRecord(root);
    });
  } else if (target.hasAttribute('data-split-select')) {
    breakdown = value;
    applyBreakdown(root);
  }
}

async function loadAwards(root: HTMLElement): Promise<void> {
  const holder = root.querySelector<HTMLElement>('[data-driver-awards]');
  const url = holder?.dataset.driverAwards;
  if (!holder || !url) return;
  holder.dataset.driverAwards = '';
  holder.dataset.fragmentUrl = url;
  await loadFragment(holder, {
    label: 'Driver awards',
    logMessage: 'Failed to load driver awards:',
    errorHtml: AWARDS_ERROR,
    dispatch: false,
  });
  render(root);
}

/** Once per page; the astro:page-load a fragment re-dispatches finds the page ready and does nothing. */
export function initDriverProfile(): void {
  const root = profileRoot();
  if (!root || root.dataset.profileReady === 'true') return;
  root.dataset.profileReady = 'true';
  const params = new URLSearchParams(window.location.search);
  const season = root.dataset.season ? Number(root.dataset.season) : null;
  state = {
    view: resolveProfileView(params.get('view') ?? root.dataset.openView, { season, isOwner: isOwner(root) }),
    count: resolveProfileCount(params.get('count')),
    percent: params.get('percent') === '1',
    season,
  };
  const opensAccount = isAccountView(state.view);
  publicView = opensAccount ? DEFAULT_PROFILE_VIEW : state.view;
  accountView = opensAccount ? state.view : DEFAULT_ACCOUNT_VIEW;
  breakdown = null;
  afterLeaving = null;
  const editing = root.closest<HTMLElement>('form[data-profile-form]')?.dataset.editing === 'true';
  if (editing) {
    state.view = accountView;
    commit(root);
  } else if (opensAccount) {
    state.view = publicView;
    startEditing();
  }
  render(root);
  // A link or a no-JavaScript action that names one of the driver's own views lands on it.
  if (root.dataset.openView && root.dataset.openView === state.view) {
    root.querySelector(`[data-driver-panel="${state.view}"]`)?.scrollIntoView({ behavior: 'instant' });
  }
  void loadResults(root);
  void loadAwards(root);
}

if (typeof document !== 'undefined') {
  document.addEventListener('astro:page-load', initDriverProfile);
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener(PROFILE_EDITING_EVENT, onEditing);
  // Escape on the unsaved-changes question keeps editing too; a dialog's cancel event doesn't bubble.
  document.addEventListener('cancel', () => (afterLeaving = null), true);
}
