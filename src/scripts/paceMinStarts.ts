/**
 * Advanced Stats > Pace Analysis "Minimum Starts %" (pace-leaders-tweaks FR3, A2, A3). The fragment renders every
 * driver with pace data; this hides the rows under the cut-off, renumbers the shown rows by Overall and moves
 * the gold "best in column" marks to the best shown value, all in the browser and without a reload. The ranking
 * rules are the server's own (lib/results/paceRanking.ts). The phone Filters popup holds the stepper and the
 * input until its checkmark, then replays the input event here. Imported by advanced-stats.astro.
 */
import {
  competitionPositions,
  DEFAULT_PACE_MIN_PCT,
  paceMinRaces,
  pctHundredths,
} from '../lib/results/paceRanking';

export const PACE_PCT_COLUMNS = ['overall', 'qualifying', 'bestLap', 'averageLap'] as const;
export type PacePctColumn = (typeof PACE_PCT_COLUMNS)[number];

/** One table row as the filter reads it: its counted races and each percentage column's value. */
export interface PaceRowInput {
  races: number;
  values: Record<PacePctColumn, number | null>;
}

export interface PaceRowState {
  visible: boolean;
  /** Competition position among the shown rows; null when hidden. */
  position: number | null;
  /** The columns where this row holds the best shown value (to 0.01%). */
  best: PacePctColumn[];
}

/** Which rows show at `pct`, their positions by Overall and their gold columns. Pure, so tests need no DOM. */
export function applyPaceMinStarts(
  rows: readonly PaceRowInput[],
  countedRaces: number,
  pct: number,
): PaceRowState[] {
  const minRaces = paceMinRaces(countedRaces, pct);
  const shown = rows.map((row) => row.races >= minRaces);
  const shownRows = rows.filter((_, i) => shown[i]);
  const positions = competitionPositions(shownRows.map((row) => row.values.overall ?? 0));
  const bestOf = Object.fromEntries(
    PACE_PCT_COLUMNS.map((column) => {
      const values = shownRows.map((row) => row.values[column]).filter((v): v is number => v !== null);
      return [column, values.length === 0 ? null : Math.max(...values.map(pctHundredths))];
    }),
  ) as Record<PacePctColumn, number | null>;

  let shownIndex = 0;
  return rows.map((row, i) => {
    if (!shown[i]) return { visible: false, position: null, best: [] };
    const position = positions[shownIndex++];
    const best = PACE_PCT_COLUMNS.filter((column) => {
      const value = row.values[column];
      return value !== null && bestOf[column] !== null && pctHundredths(value) === bestOf[column];
    });
    return { visible: true, position, best };
  });
}

/**
 * The order to show rows in after filtering: shown rows by position (ascending unless `dir` is -1, ties keep
 * their current order), then hidden rows in their current order. Without this, drivers who reappear below 50%
 * would stay after the server's 50% group with positions out of sequence.
 */
export function paceRowOrder(states: readonly PaceRowState[], dir: 1 | -1 = 1): number[] {
  const indexes = states.map((_, i) => i);
  const shown = indexes.filter((i) => states[i].visible);
  const hidden = indexes.filter((i) => !states[i].visible);
  shown.sort((a, b) => dir * ((states[a].position ?? 0) - (states[b].position ?? 0)) || a - b);
  return [...shown, ...hidden];
}

// --- DOM ---

const BEST_CLASSES = ['font-semibold', 'text-brand-gold'];
const PLAIN_CLASS = 'text-white/80';

function readPct(input: HTMLInputElement | null): number {
  if (!input) return DEFAULT_PACE_MIN_PCT;
  const value = Math.floor(Number(input.value));
  return Number.isFinite(value) ? value : DEFAULT_PACE_MIN_PCT;
}

function cellValue(row: HTMLTableRowElement, column: PacePctColumn): number | null {
  const cell = row.querySelector<HTMLElement>(`[data-col="${column}"]`);
  if (!cell || cell.hasAttribute('data-sort-missing') || cell.dataset.sortValue === '') return null;
  const value = Number(cell.dataset.sortValue);
  return Number.isFinite(value) ? value : null;
}

function applyToRow(row: HTMLTableRowElement, state: PaceRowState): void {
  row.hidden = !state.visible;
  const detail = row.nextElementSibling;
  if (detail instanceof HTMLElement && detail.hasAttribute('data-detail-row')) detail.hidden = !state.visible;
  const pos = row.querySelector<HTMLElement>('[data-col="pos"]');
  if (pos) {
    pos.textContent = state.position === null ? '—' : String(state.position);
    pos.dataset.sortValue = state.position === null ? '' : String(state.position);
    pos.toggleAttribute('data-sort-missing', state.position === null);
  }
  for (const column of PACE_PCT_COLUMNS) {
    const span = row.querySelector<HTMLElement>(`[data-col="${column}"] [data-pace-pct]`);
    if (!span) continue;
    const best = state.best.includes(column);
    BEST_CLASSES.forEach((c) => span.classList.toggle(c, best));
    span.classList.toggle(PLAIN_CLASS, !best);
  }
}

/**
 * Puts the rows (each with its detail row) in position order, unless the visitor sorted by another column: those
 * cells' values do not change with the filter, so that order still holds. A Pos sort keeps its direction.
 */
function reorderRows(table: HTMLTableElement, rows: HTMLTableRowElement[], states: PaceRowState[]): void {
  const tbody = table.tBodies[0];
  if (!tbody) return;
  const sorted = table.querySelector<HTMLElement>('th[data-sort-dir]');
  if (sorted && sorted.dataset.sortKey !== 'pos') return;
  const dir = sorted?.dataset.sortDir === 'desc' ? -1 : 1;
  for (const i of paceRowOrder(states, dir)) {
    const row = rows[i];
    const detail = row.nextElementSibling;
    tbody.appendChild(row);
    if (detail instanceof HTMLElement && detail.hasAttribute('data-detail-row')) tbody.appendChild(detail);
  }
}

/** Applies the stepper's value to the loaded Pace table, if both are on the page. */
export function applyPaceFilter(): void {
  const table = document.querySelector<HTMLTableElement>('table[data-pace-counted-races]');
  if (!table) return;
  const input = document.querySelector<HTMLInputElement>('[data-pace-min-pct-input]');
  const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>('tr[data-pace-races]'));
  const states = applyPaceMinStarts(
    rows.map((row) => ({
      races: Number(row.dataset.paceRaces) || 0,
      values: Object.fromEntries(
        PACE_PCT_COLUMNS.map((c) => [c, cellValue(row, c)]),
      ) as PaceRowInput['values'],
    })),
    Number(table.dataset.paceCountedRaces) || 0,
    readPct(input),
  );
  rows.forEach((row, i) => applyToRow(row, states[i]));
  reorderRows(table, rows, states);
  const anyShown = states.some((s) => s.visible);
  document.querySelector('[data-pace-table-wrap]')?.classList.toggle('hidden', !anyShown);
  document.querySelector('[data-pace-min-empty]')?.classList.toggle('hidden', anyShown || rows.length === 0);
}

function onInput(e: Event): void {
  if ((e.target as Element | null)?.closest?.('[data-pace-min-pct-input]')) applyPaceFilter();
}

function onStep(e: MouseEvent): void {
  const step = (e.target as Element | null)?.closest<HTMLElement>(
    '[data-pace-min-starts] [data-min-starts-step]',
  );
  // Inside the open phone popup the popup's own stepper handler moves the number and holds it until Apply.
  if (!step || step.closest('dialog[open]')) return;
  const input = step
    .closest('[data-pace-min-starts]')
    ?.querySelector<HTMLInputElement>('[data-pace-min-pct-input]');
  if (!input) return;
  const next = (Math.floor(Number(input.value)) || 0) + Number(step.dataset.minStartsStep);
  input.value = String(Math.min(100, Math.max(0, next)));
  applyPaceFilter();
}

if (typeof document !== 'undefined' && document.documentElement.dataset.paceMinStartsInit !== 'true') {
  document.documentElement.dataset.paceMinStartsInit = 'true';
  document.addEventListener('input', onInput);
  document.addEventListener('click', onStep);
  // The fragment loader re-dispatches astro:page-load once the table is in, so a value set before it arrived applies.
  document.addEventListener('astro:page-load', applyPaceFilter);
}
