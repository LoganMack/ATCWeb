/**
 * What the results page's three lap views share: the one laps.json fetch, the drivers on screen and their class
 * colours, and the filter rules. Every view loads through here, so a page asks for the laps once.
 */
import { CLASS_BADGE_COLOR } from '../lib/classColors';
import type { LapChartPayload } from '../lib/lapCharts/types';

export interface DriverMeta {
  cust_id: number;
  name: string;
  short: string;
  className: string | null;
  car: string | null;
  start: number | null;
  /** Place in the table shown; older pages may not send it. */
  finish?: number;
  /** The team raced for and its primary colour (#rrggbb), for Line Color by Team. */
  team?: string | null;
  teamColour?: string | null;
  /** The driver's page; null or left out for a hidden driver, whose name is plain text. */
  href?: string | null;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The theme text-colour class for a driver's class, so the stroke follows currentColor. */
export function classColour(className: string | null | undefined): string {
  return (className && CLASS_BADGE_COLOR[className]) || 'text-white/70';
}

/** Drivers the filters leave in: finished no lower than minFinish, and on the lead lap when asked. */
export function visibleDrivers(
  drivers: readonly { cust_id: number; lap_times: number[] }[],
  meta: ReadonlyMap<number, DriverMeta>,
  options: { leadLapOnly: boolean; minFinish: number; leadLapCount: number },
): Set<number> {
  const keep = new Set<number>();
  for (const d of drivers) {
    const finish = meta.get(d.cust_id)?.finish;
    if (finish !== undefined && finish > options.minFinish) continue;
    if (options.leadLapOnly && d.lap_times.length < options.leadLapCount) continue;
    keep.add(d.cust_id);
  }
  return keep;
}

const cache = new Map<string, Promise<LapChartPayload>>();

/** Fetches a laps.json address once; a failure is forgotten so Retry asks again. */
export function loadLaps(url: string, fetcher: typeof fetch = fetch): Promise<LapChartPayload> {
  let pending = cache.get(url);
  if (!pending) {
    pending = fetcher(url, { headers: { Accept: 'application/json' } }).then(async (res) => {
      if (!res.ok) throw new Error(`laps.json ${res.status}`);
      return (await res.json()) as LapChartPayload;
    });
    pending.catch(() => cache.delete(url));
    cache.set(url, pending);
  }
  return pending;
}

export function clearLapCache(): void {
  cache.clear();
}

/** The drivers on screen, from the page's one block of names (in the Lap Chart panel). */
export function readMeta(root: ParentNode): Map<number, DriverMeta> {
  const raw = root.querySelector('[data-lap-chart-meta]')?.textContent ?? '[]';
  try {
    const list = JSON.parse(raw) as DriverMeta[];
    return new Map(list.map((m) => [m.cust_id, m]));
  } catch {
    return new Map();
  }
}

/** Reads a stepper's number, clamped to its min and max. */
export function stepperValue(input: HTMLInputElement, fallback: number): number {
  const min = Number(input.min) || 1;
  const max = input.max ? Number(input.max) : Infinity;
  const n = Math.floor(Number(input.value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/** The most laps anyone in the race completed: the lead lap is the overall leader's, whichever class is shown. */
export function leadLaps(drivers: readonly { lap_times: number[] }[]): number {
  return drivers.reduce((most, d) => Math.max(most, d.lap_times.length), 0);
}

/** A driver's name for the views' labels: from the page, else their car number. */
export function driverName(meta: DriverMeta | undefined, carNumber: string | null): string {
  return meta?.name ?? (carNumber ? `#${carNumber}` : 'Driver');
}

/** Shows one of a view's three parts: its placeholder rows, its content or its load error. */
export function showPart(panel: HTMLElement, part: 'loading' | 'ready' | 'error'): void {
  panel.setAttribute('aria-busy', String(part === 'loading'));
  for (const el of panel.querySelectorAll<HTMLElement>('[data-view-part]')) {
    // A class, not the hidden attribute: the error row's `flex` would beat the attribute.
    el.classList.toggle('hidden', el.dataset.viewPart !== part);
  }
}
