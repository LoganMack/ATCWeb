/**
 * Roster > Spotter Guide: search, the Class and Car filters, and the three views of the same tiles. Cards and
 * Teams open a car in a popup; Numbers shows it beside the numbers. The view is kept in the address (?view=),
 * so it can be shared. Imported by spotter-guide.astro only.
 */
export const SPOTTER_VIEWS = ['cards', 'teams', 'numbers'] as const;
export type SpotterView = (typeof SPOTTER_VIEWS)[number];

export function spotterView(value: string | null | undefined): SpotterView {
  return SPOTTER_VIEWS.find((v) => v === value) ?? 'cards';
}

export interface TileData {
  number?: string;
  name?: string;
  class?: string;
  car?: string;
  team?: string;
  teamId?: string;
}

/** Digits (with or without "#") match the start of the number; anything else, part of the driver or team. */
export function tileMatches(
  tile: TileData,
  filters: { search: string; class: string; car: string },
): boolean {
  if (filters.class !== 'All' && tile.class !== filters.class) return false;
  if (filters.car !== 'All' && tile.car !== filters.car) return false;
  const term = filters.search.trim().toLowerCase();
  const digits = /^#?(\d+)$/.exec(term);
  if (digits) return (tile.number ?? '').startsWith(digits[1]);
  return `${tile.name ?? ''}\n${tile.team ?? ''}`.toLowerCase().includes(term);
}

/** Tiles by team, teams in name order, drivers without a team last. */
export function groupByTeam<T extends { dataset: TileData }>(tiles: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const tile of tiles) {
    const id = tile.dataset.teamId ?? '';
    groups.set(id, [...(groups.get(id) ?? []), tile]);
  }
  return [...groups.values()].sort(([a], [b]) => {
    if (!a.dataset.teamId || !b.dataset.teamId) return a.dataset.teamId ? -1 : 1;
    return (a.dataset.team ?? '').localeCompare(b.dataset.team ?? '');
  });
}

function fillDetails(root: Element | null, tile: HTMLElement): void {
  if (!root) return;
  const part = <E extends HTMLElement>(name: string) => root.querySelector<E>(`[data-detail="${name}"]`);
  const text = (name: string, value: string) => {
    const el = part(name);
    if (el) el.textContent = value;
  };
  const d = tile.dataset;
  text('number', d.number ?? '');
  text('name', d.name ?? '');
  text('note', d.note ?? '');
  text('team', d.team || 'No team');
  text('car', d.car || 'Not raced yet');
  const image = part<HTMLImageElement>('image');
  if (image) {
    image.hidden = !d.image;
    if (d.image) image.src = d.image;
    else image.removeAttribute('src');
    image.alt = d.car ? `Number ${d.number}, ${d.car}` : '';
  }
  const copies = (selector: string) =>
    [...(tile.querySelector(selector)?.children ?? [])].map((el) => el.cloneNode(true));
  part('class')?.replaceChildren(...copies('.spotter-badge'), d.class || 'No class');
  const flags = copies('.spotter-flag');
  part('flag')?.replaceChildren(...(flags.length > 0 ? flags : ['Not set']));
  const profile = part<HTMLAnchorElement>('profile');
  if (profile) {
    profile.hidden = !d.profile;
    if (d.profile) profile.href = d.profile;
    else profile.removeAttribute('href');
  }
}

function teamSection(tiles: HTMLElement[]): HTMLElement {
  const { team, teamId, teamColour } = tiles[0].dataset;
  const section = document.createElement('section');
  section.className = teamId ? 'spotter-team' : 'spotter-team is-unassigned';
  if (teamColour) section.style.setProperty('--team', teamColour);
  const heading = document.createElement('h2');
  heading.className = 'font-display';
  heading.textContent = teamId ? (team ?? '') : 'No team';
  const row = document.createElement('div');
  row.append(...tiles);
  section.append(heading, row);
  return section;
}

function initSpotterGuide(): void {
  const root = document.querySelector<HTMLElement>('[data-spotter]');
  const list = root?.querySelector<HTMLElement>('[data-spotter-list]');
  if (!root || !list || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  const tiles = [...list.querySelectorAll<HTMLElement>('[data-spotter-tile]')];
  const search = root.querySelector<HTMLInputElement>('[data-spotter-search]');
  const classSelect = root.querySelector<HTMLSelectElement>('[data-spotter-class]');
  const carSelect = root.querySelector<HTMLSelectElement>('[data-spotter-car]');
  const viewSelect = root.querySelector<HTMLSelectElement>('[data-spotter-view]');
  const stage = root.querySelector<HTMLElement>('[data-spotter-stage]');
  const dialog = root.querySelector<HTMLDialogElement>('[data-spotter-dialog]');
  const empty = root.querySelector<HTMLElement>('[data-spotter-empty]');
  let view = spotterView(new URLSearchParams(window.location.search).get('view'));
  let selected = tiles[0];

  const select = (tile: HTMLElement) => {
    selected = tile;
    for (const t of tiles) t.setAttribute('aria-pressed', String(t === tile));
    fillDetails(stage, tile);
  };

  const applyFilters = () => {
    const filters = {
      search: search?.value ?? '',
      class: classSelect?.value ?? 'All',
      car: carSelect?.value ?? 'All',
    };
    for (const tile of tiles) tile.hidden = !tileMatches(tile.dataset, filters);
    const shown = tiles.filter((t) => !t.hidden);
    list.querySelectorAll<HTMLElement>('.spotter-team').forEach((section) => {
      section.hidden = !section.querySelector('[data-spotter-tile]:not([hidden])');
    });
    if (empty) empty.hidden = shown.length > 0;
    if (stage) stage.hidden = view !== 'numbers' || shown.length === 0;
    if (view === 'numbers' && shown.length > 0) select(shown.includes(selected) ? selected : shown[0]);
  };

  const showView = () => {
    root.dataset.view = view;
    if (viewSelect) viewSelect.value = view;
    list.replaceChildren(...(view === 'teams' ? groupByTeam(tiles).map(teamSection) : tiles));
    if (view !== 'numbers') for (const t of tiles) t.removeAttribute('aria-pressed');
    applyFilters();
  };

  search?.addEventListener('input', applyFilters);
  classSelect?.addEventListener('change', applyFilters);
  carSelect?.addEventListener('change', applyFilters);
  viewSelect?.addEventListener('change', () => {
    view = spotterView(viewSelect.value);
    const url = new URL(window.location.href);
    if (view === 'cards') url.searchParams.delete('view');
    else url.searchParams.set('view', view);
    window.history.replaceState(window.history.state, '', url);
    showView();
  });
  list.addEventListener('click', (e) => {
    const tile = (e.target as Element).closest<HTMLElement>('[data-spotter-tile]');
    if (!tile) return;
    if (view === 'numbers') return select(tile);
    fillDetails(dialog, tile);
    dialog?.showModal();
  });
  dialog?.addEventListener('click', (e) => {
    // The backdrop counts as the dialog itself.
    if (e.target === dialog || (e.target as Element).closest('[data-spotter-close]')) dialog.close();
  });
  showView();
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initSpotterGuide);
