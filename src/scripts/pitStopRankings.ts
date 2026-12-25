/**
 * The results page's Pit Stop Rankings: every stop with a timed in lap and out lap, fastest first, from the same
 * laps.json as the Lap Chart. A class view ranks that class's stops from 1.
 */
import { formatLapTime } from '../lib/lapCharts/chartModel';
import { rankPitStops, type RankedPitStop } from '../lib/lapCharts/pitStops';
import type { DriverLaps } from '../lib/lapCharts/types';
import { driverName, escapeHtml, loadLaps, readMeta, showPart, type DriverMeta } from './lapData';
import { currentView, onViewOpen } from './resultsViews';

const RANK_COLOUR = ['text-brand-gold', 'text-brand-silver', 'text-brand-bronze'];

/** The stops to list: everyone's, or only the drivers on screen in a class view. */
export function stopsShown(
  drivers: readonly DriverLaps[],
  meta: ReadonlyMap<number, DriverMeta>,
  classView: boolean,
): RankedPitStop[] {
  const shown = classView ? drivers.filter((d) => meta.has(d.cust_id)) : drivers;
  return rankPitStops(shown, (id) => meta.get(id)?.finish ?? Infinity);
}

/** The table's rows. On a phone the lap sits under a shortened name, as the results table shortens names. */
export function renderPitRows(
  stops: readonly RankedPitStop[],
  meta: ReadonlyMap<number, DriverMeta>,
): string {
  return stops
    .map((s) => {
      const m = meta.get(s.cust_id);
      const full = driverName(m, s.car_number);
      const link = (text: string, title: string) =>
        m?.href
          ? `<a href="${escapeHtml(m.href)}" class="driver-link" title="${escapeHtml(title)}">${escapeHtml(text)}</a>`
          : escapeHtml(text);
      const time = (value: string, extra: string) =>
        `<td class="pl-2 text-right text-xs tabular-nums sm:pl-4 sm:text-sm ${extra}">${value}</td>`;
      return (
        '<tr class="text-sm">' +
        `<td class="pl-3 pr-2 font-display text-lg leading-none sm:pl-4 ${RANK_COLOUR[s.rank - 1] ?? 'text-white/70'}">${s.rank}</td>` +
        '<th scope="row" class="text-left font-semibold">' +
        `<span class="hidden sm:inline">${link(full, 'Click to view profile')}</span>` +
        `<span class="sm:hidden">${link(m?.short ?? full, full)}` +
        `<span class="block text-xs font-normal text-white/60">Lap ${s.lap}</span></span></th>` +
        `<td class="hidden pl-4 text-right tabular-nums text-white/70 sm:table-cell">${s.lap}</td>` +
        time(formatLapTime(s.inTime), 'text-white/70') +
        time(formatLapTime(s.outTime), 'text-white/70') +
        time(formatLapTime(s.totalMs * 10), 'pr-3 font-semibold text-white sm:pr-4') +
        '</tr>'
      );
    })
    .join('');
}

async function draw(panel: HTMLElement): Promise<void> {
  const body = panel.querySelector<HTMLElement>('[data-pit-rows]');
  if (!body || !panel.dataset.src) return;
  if (!panel.hasAttribute('data-drawn')) showPart(panel, 'loading');
  try {
    const data = await loadLaps(panel.dataset.src);
    const meta = readMeta(document);
    const stops = stopsShown(data.drivers, meta, panel.dataset.classKey !== 'all');
    body.innerHTML = renderPitRows(stops, meta);
    panel.querySelector('[data-pit-table]')?.classList.toggle('hidden', stops.length === 0);
    panel.querySelector('[data-pit-empty]')?.classList.toggle('hidden', stops.length > 0);
    panel.setAttribute('data-drawn', '');
    showPart(panel, 'ready');
  } catch (err) {
    console.error('Failed to load the pit stops:', err);
    showPart(panel, 'error');
  }
}

function openPanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-pit-rankings]');
}

let documentBound = false;

export function initPitStopRankings(): void {
  const panel = openPanel();
  if (panel && !panel.hasAttribute('data-pit-rankings-init')) {
    panel.setAttribute('data-pit-rankings-init', '');
    panel.querySelector('[data-view-retry]')?.addEventListener('click', () => void draw(panel));
    if (currentView() === 'pits') void draw(panel);
  }
  if (documentBound) return;
  documentBound = true;
  onViewOpen('pits', () => {
    const open = openPanel();
    if (open?.hasAttribute('data-pit-rankings-init')) void draw(open);
  });
}

// Bound now and on every astro:page-load, which the fragment loader dispatches after inserting the fragment.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initPitStopRankings();
  document.addEventListener('astro:page-load', initPitStopRankings);
}
