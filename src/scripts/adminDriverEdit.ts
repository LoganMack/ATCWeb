/**
 * Admin driver editor (/admin/drivers/[id]): the delete confirm, the taken-number hint, the probation pair
 * (BR4.4, BR4.5) and the season rows' Reset boxes. The server enforces the same rules (BR4.3, Reset read from
 * the posted box), so the page still works without this script.
 */
import { parseCarNumber } from '../lib/carNumber';
import { LEAGUE_TIME_ZONE } from '../lib/timezone';

interface NumberLookupRow {
  car_number: number;
  name: string;
  driver_statuses: { name: string } | null;
}

/** Today's date as YYYY-MM-DD in the league's time zone, the zone the site shows dates in. */
export function todayInSiteZone(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LEAGUE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Keeps the date in step with the tick: unticked disables and clears it; ticking enables it and fills an
 * empty date with today. A pair stored half set stays enabled until the admin fixes it (BR4.5).
 */
export function bindProbationPair(
  checkbox: HTMLInputElement,
  date: HTMLInputElement,
  mismatch: boolean,
  today: () => string = todayInSiteZone,
): void {
  if (!mismatch) date.disabled = !checkbox.checked;
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) {
      date.disabled = false;
      if (!date.value) date.value = today();
    } else {
      date.value = '';
      date.disabled = true;
    }
  });
}

/** A ticked Reset disables and dims the row's inputs; unticking restores them. */
export function bindSeasonReset(row: HTMLElement): void {
  const reset = row.querySelector<HTMLInputElement>('[data-season-reset]');
  const wrap = row.querySelector<HTMLElement>('[data-season-input]');
  if (!reset || !wrap) return;
  const apply = () => {
    wrap.classList.toggle('opacity-50', reset.checked);
    wrap.querySelectorAll<HTMLInputElement>('input').forEach((input) => {
      input.disabled = reset.checked;
    });
  };
  reset.addEventListener('change', apply);
  apply();
}

/**
 * The hint under the main car number, repeating it as typed: free, or who has it in any form (in gold for an
 * Inactive holder).
 */
export function numberHint(
  raw: string,
  lookup: readonly NumberLookupRow[],
): { text: string; className: string } {
  const value = raw.trim();
  if (!value) return { text: '', className: 'text-xs text-white/40' };
  const car = parseCarNumber(value);
  if (!car) return { text: 'Enter a number from 0 to 999.', className: 'text-xs text-brand-pink' };
  const match = lookup.find((d) => d.car_number === car.number);
  if (!match) return { text: 'Available.', className: 'text-xs text-brand-primary' };
  const status = match.driver_statuses?.name ?? 'unknown status';
  if (status === 'Inactive')
    return {
      text: `#${car.text} is in use by ${match.name} (Inactive)`,
      className: 'text-xs text-brand-gold',
    };
  return {
    text: `#${car.text} is in use by ${match.name} (${status}).`,
    className: 'text-xs text-brand-pink',
  };
}

function readLookup(): NumberLookupRow[] {
  try {
    return JSON.parse(document.getElementById('car-number-lookup-data')?.textContent || '[]');
  } catch {
    return [];
  }
}

export function initAdminDriverEdit(): void {
  const root =
    document.querySelector<HTMLElement>('[data-probation-pair]') ??
    document.getElementById('car_number_input');
  if (!root || root.dataset.driverEditInit === 'true') return;
  root.dataset.driverEditInit = 'true';

  document.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (!confirm(btn.dataset.confirm || 'Are you sure?')) e.preventDefault();
    });
  });

  const input = document.getElementById('car_number_input') as HTMLInputElement | null;
  const hint = document.getElementById('car_number_hint');
  if (input && hint) {
    const lookup = readLookup();
    const update = () => {
      const { text, className } = numberHint(input.value, lookup);
      hint.textContent = text;
      hint.className = className;
    };
    input.addEventListener('input', update);
    update();
  }

  const pair = document.querySelector<HTMLElement>('[data-probation-pair]');
  const checkbox = document.getElementById('on_probation_input') as HTMLInputElement | null;
  const date = document.getElementById('probation_started_input') as HTMLInputElement | null;
  if (pair && checkbox && date) bindProbationPair(checkbox, date, pair.dataset.mismatch === 'true');

  document.querySelectorAll<HTMLElement>('[data-season-row]').forEach(bindSeasonReset);
}

document.addEventListener('astro:page-load', initAdminDriverEdit);
