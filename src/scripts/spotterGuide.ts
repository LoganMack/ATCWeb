/**
 * Roster > Spotter Guide: search, the Class and Car filters, and the three views of the same tiles. Cards and
 * Teams open a car in a popup; Numbers shows it beside the numbers. There the driver's liveries take turns, the
 * active one first. The view and season are kept in the address
 * (?view=, ?season=), so they can be shared; another season is fetched in place, keeping the other filters. Imported by spotter-guide.astro only.
 */
import { carNumberStartsWith } from '../lib/carNumber';
import { teamInitials } from '../lib/teamLogo';
import { startCycle } from './cycle';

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
  teamLogo?: string;
}

/** Digits (with or without "#") match the start of the number, whatever its zeroes; anything else, part of the driver or team. */
export function tileMatches(
  tile: TileData,
  filters: { search: string; class: string; car: string },
): boolean {
  if (filters.class !== 'All' && tile.class !== filters.class) return false;
  if (filters.car !== 'All' && tile.car !== filters.car) return false;
  const term = filters.search.trim().toLowerCase();
  const digits = /^#?(\d+)$/.exec(term);
  if (digits) return carNumberStartsWith(tile.number ?? '', digits[1]);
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

/** One of a driver's liveries, from the tile's data-liveries. Empty text for none. */
export interface LiveryItem {
  name: string;
  car: string;
  image: string;
}

function liveriesOf(tile: HTMLElement): LiveryItem[] {
  try {
    return JSON.parse(tile.dataset.liveries ?? '') as LiveryItem[];
  } catch {
    return [];
  }
}

/** Shows a driver's details and starts their liveries. Returns the function that stops them. */
function fillDetails(root: HTMLElement, tile: HTMLElement): () => void {
  const part = <E extends HTMLElement>(name: string) => root.querySelector<E>(`[data-detail="${name}"]`);
  const text = (name: string, value: string) => {
    const el = part(name);
    if (el) el.textContent = value;
  };
  const d = tile.dataset;
  text('number', d.number ?? '');
  text('name', d.name ?? '');
  text('team', d.team || 'No team');
  const liveries = liveriesOf(tile);
  const area = part('liveries');
  if (area) area.hidden = !liveries.some((l) => l.image);
  const image = part<HTMLImageElement>('image');
  const showLivery = (index: number) => {
    const livery = liveries[index];
    text('car', livery?.car || 'Not raced yet');
    text('livery', livery?.name ?? '');
    if (!image) return;
    // A picture that can't load leaves its space empty.
    image.style.visibility = livery?.image ? '' : 'hidden';
    image.onerror = () => (image.style.visibility = 'hidden');
    if (livery?.image) image.src = livery.image;
    else image.removeAttribute('src');
    image.alt = livery?.car ? `Number ${d.number}, ${livery.car}` : '';
  };
  showLivery(0);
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
  const content = part('picture');
  const controls = root.querySelector<HTMLElement>('[data-cycle-controls]');
  if (!area || !content || !controls) return () => {};
  return startCycle({
    count: liveries.length,
    show: showLivery,
    describe: (i) => [liveries[i].name, liveries[i].car].filter(Boolean).join(', '),
    preload: (i) => {
      if (liveries[i].image) new Image().src = liveries[i].image;
    },
    holdArea: area,
    content,
    controls,
  });
}

/** The team's logo, or its initials when it has none or the picture can't load, as TeamLogo.astro shows. */
function teamLogo(name: string, url: string | undefined): HTMLElement {
  const initials = document.createElement('span');
  initials.className = 'spotter-team-logo';
  initials.setAttribute('aria-hidden', 'true');
  initials.textContent = teamInitials(name);
  if (!url) return initials;
  const image = document.createElement('img');
  image.className = 'spotter-team-logo';
  image.alt = '';
  image.onerror = () => image.replaceWith(initials);
  image.src = url;
  return image;
}

function teamSection(tiles: HTMLElement[]): HTMLElement {
  const { team, teamId, teamColour, teamLogo: logo } = tiles[0].dataset;
  const section = document.createElement('section');
  section.className = teamId ? 'spotter-team' : 'spotter-team is-unassigned';
  if (teamColour) section.style.setProperty('--team', teamColour);
  const heading = document.createElement('h2');
  heading.className = 'font-display';
  const name = document.createElement('span');
  name.textContent = teamId ? (team ?? '') : 'No team';
  heading.append(...(teamId ? [teamLogo(team ?? '', logo)] : []), name);
  const row = document.createElement('div');
  row.append(...tiles);
  section.append(heading, row);
  return section;
}

/** `href` with one parameter set, or without it when it is the default. */
export function withParam(href: string, name: string, value: string, fallback: string): string {
  const url = new URL(href);
  if (value === fallback) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  return url.href;
}

/** The season being left, whose filters carry over to the one that replaces it. */
let leaving: HTMLElement | null = null;

function carryFilters(from: HTMLElement | null, to: HTMLElement): void {
  for (const name of ['search', 'class', 'car']) {
    const selector = `[data-spotter-${name}]`;
    const [was, now] = [from, to].map((el) =>
      el?.querySelector<HTMLInputElement | HTMLSelectElement>(selector),
    );
    if (!was || !now) continue;
    now.value = was.value;
    // A car nobody drove in this season.
    if (now instanceof HTMLSelectElement && now.selectedIndex < 0) now.value = 'All';
  }
}

function initSpotterGuide(): void {
  const root = document.querySelector<HTMLElement>('[data-spotter]');
  const list = root?.querySelector<HTMLElement>('[data-spotter-list]');
  if (!root || !list || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';
  carryFilters(leaving, root);
  leaving = null;

  const tiles = [...list.querySelectorAll<HTMLElement>('[data-spotter-tile]')];
  const search = root.querySelector<HTMLInputElement>('[data-spotter-search]');
  const seasonSelect = root.querySelector<HTMLSelectElement>('[data-spotter-season]');
  const classSelect = root.querySelector<HTMLSelectElement>('[data-spotter-class]');
  const carSelect = root.querySelector<HTMLSelectElement>('[data-spotter-car]');
  const viewSelect = root.querySelector<HTMLSelectElement>('[data-spotter-view]');
  const stage = root.querySelector<HTMLElement>('[data-spotter-stage]');
  const dialog = root.querySelector<HTMLDialogElement>('[data-spotter-dialog]');
  const empty = root.querySelector<HTMLElement>('[data-spotter-empty]');
  let view = spotterView(new URLSearchParams(window.location.search).get('view'));
  const picked = stage?.querySelector<HTMLElement>('[data-spotter-picked]');
  /** The driver last shown beside the numbers, and whether they are there now. */
  let selected = tiles[0];
  let onStage = false;
  let stopLiveries = () => {};

  const select = (tile: HTMLElement) => {
    for (const t of tiles) t.setAttribute('aria-pressed', String(t === tile));
    // Typing in the search box selects the same driver again and again.
    if (!stage || (onStage && tile === selected)) return;
    selected = tile;
    onStage = true;
    stopLiveries();
    stopLiveries = fillDetails(stage, tile);
    const { number, name, class: className, team } = tile.dataset;
    if (picked) {
      picked.textContent = [`Number ${number}`, name, className || 'No class', team || 'No team'].join(', ');
    }
  };
  const clearStage = () => {
    if (!onStage) return;
    onStage = false;
    stopLiveries();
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
    else clearStage();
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
    window.history.replaceState(window.history.state, '', withParam(location.href, 'view', view, 'cards'));
    showView();
  });
  seasonSelect?.addEventListener('change', () => {
    const container = root.closest<HTMLElement>('[data-spotter-results]');
    if (!container) return;
    const href = withParam(
      location.href,
      'season',
      seasonSelect.value,
      seasonSelect.dataset.filterDefault ?? '',
    );
    window.history.replaceState(window.history.state, '', href);
    leaving = root;
    clearStage();
    root.inert = true;
    root.style.opacity = '0.5';
    const season = new URL(href).searchParams.get('season');
    container.dataset.fragmentUrl = `/spotter-guide/fragment${season === null ? '' : `?season=${season}`}`;
    // The page's fragment loader answers this event.
    document.dispatchEvent(new Event('astro:page-load'));
  });
  list.addEventListener('click', (e) => {
    const tile = (e.target as Element).closest<HTMLElement>('[data-spotter-tile]');
    if (!tile) return;
    if (view === 'numbers') return select(tile);
    if (!dialog) return;
    stopLiveries();
    stopLiveries = fillDetails(dialog, tile);
    dialog.showModal();
  });
  dialog?.addEventListener('close', () => stopLiveries());
  dialog?.addEventListener('click', (e) => {
    // The backdrop counts as the dialog itself.
    if (e.target === dialog || (e.target as Element).closest('[data-spotter-close]')) dialog.close();
  });
  showView();
}

if (typeof document !== 'undefined') document.addEventListener('astro:page-load', initSpotterGuide);
