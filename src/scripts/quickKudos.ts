// One-click kudos on the results table (QuickKudosButton.astro). A click gives the driver kudos for the
// session shown at once and shows a small confirmation with "Add details" (the Share Kudos dialog, filled in)
// and "Undo". A driver already given kudos shows the confirmation again. Signed-out visitors go to sign in.
// The page's fragment POST handler answers these with JSON; the database decides what is allowed.
import { openKudosDialog } from './kudosDialog';
import { onViewOpen } from './resultsViews';

/** Room needed left of the table for the gutter buttons (a 32 px button plus its gap). */
export const KUDOS_GUTTER_PX = 44;

/** True when the gutter buttons fit between the window's left edge and the table. */
export function hasGutterRoom(tableLeft: number): boolean {
  return tableLeft >= KUDOS_GUTTER_PX;
}

/** The cars a quick kudos starts with: the driver given kudos, then the giver's own car when it raced. */
export function quickKudosCars(driverId: string, ownDriverId: string | undefined): string[] {
  return ownDriverId && ownDriverId !== driverId ? [driverId, ownDriverId] : [driverId];
}

type KudosResponse = { ok: boolean; kudosId?: string; error?: string };

async function post(action: string, fields: Record<string, string>): Promise<KudosResponse> {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  try {
    const res = await fetch(action, { method: 'POST', body, headers: { Accept: 'application/json' } });
    const data = (await res.json().catch(() => null)) as KudosResponse | null;
    return data ?? { ok: false, error: 'Something went wrong. Please try again.' };
  } catch {
    return { ok: false, error: 'Couldn’t reach the site. Check your connection and try again.' };
  }
}

/** Every button for this driver (the gutter one and the one in the expanded row) shows the same state. */
function setGiven(root: HTMLElement, driverId: string, kudosId: string | null) {
  root
    .querySelectorAll<HTMLButtonElement>(`[data-quick-kudos="${CSS.escape(driverId)}"]`)
    .forEach((button) => {
      const name = button.dataset.driverName ?? 'this driver';
      if (kudosId) {
        button.dataset.given = 'true';
        button.dataset.kudosId = kudosId;
      } else {
        delete button.dataset.given;
        delete button.dataset.kudosId;
      }
      const label = kudosId ? `Kudos given to ${name}` : `Give ${name} kudos`;
      button.setAttribute('aria-label', label);
      button.title = label;
      const text = button.querySelector('[data-quick-kudos-text]');
      if (text) text.textContent = kudosId ? 'Kudos given' : 'Give kudos';
    });
}

let toast: HTMLElement | null = null;
let toastTimer: number | undefined;

function hideToast() {
  window.clearTimeout(toastTimer);
  toast?.remove();
  toast = null;
}

// Appended to <body>, not the results card: a card's .reveal transform would pin a fixed child to the card.
function showToast(
  message: string,
  actions: { label: string; onClick: () => void }[] = [],
  tone: 'ok' | 'error' = 'ok',
) {
  hideToast();
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.dataset.quickKudosToast = '';
  el.className =
    'fixed bottom-6 left-1/2 z-[60] flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-brand-ink px-4 py-3 text-sm text-white shadow-lg';
  const text = document.createElement('span');
  text.className = tone === 'error' ? 'text-brand-pink' : 'text-white/80';
  text.textContent = message;
  el.append(text);
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-neutral btn-sm';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      hideToast();
      action.onClick();
    });
    el.append(button);
  }
  document.body.append(el);
  toast = el;
  // Stays while the pointer or focus is on it.
  const arm = () => {
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(hideToast, 7000);
  };
  el.addEventListener('mouseenter', () => window.clearTimeout(toastTimer));
  el.addEventListener('mouseleave', arm);
  el.addEventListener('focusin', () => window.clearTimeout(toastTimer));
  el.addEventListener('focusout', arm);
  arm();
}

function confirmGiven(root: HTMLElement, button: HTMLButtonElement) {
  const driverId = button.dataset.quickKudos ?? '';
  const kudosId = button.dataset.kudosId ?? '';
  const name = button.dataset.driverName ?? 'this driver';
  showToast(`Kudos given to ${name}`, [
    {
      label: 'Add details',
      onClick: () =>
        openKudosDialog({
          kudosId,
          session: root.dataset.session ?? '',
          driverIds: quickKudosCars(driverId, root.dataset.ownDriverId),
        }),
    },
    { label: 'Undo', onClick: () => void undo(root, driverId, kudosId, name) },
  ]);
}

async function undo(root: HTMLElement, driverId: string, kudosId: string, name: string) {
  const result = await post(root.dataset.action ?? '', { intent: 'undo-kudos', kudos_id: kudosId });
  if (!result.ok) {
    showToast(result.error ?? 'Couldn’t undo that right now.', [], 'error');
    return;
  }
  setGiven(root, driverId, null);
  showToast(`Kudos for ${name} removed`);
}

async function give(root: HTMLElement, button: HTMLButtonElement) {
  if (root.dataset.signedIn !== 'true') {
    window.location.href = root.dataset.signinHref ?? '/login';
    return;
  }
  if (button.dataset.given === 'true' && button.dataset.kudosId) {
    confirmGiven(root, button);
    return;
  }
  if (button.dataset.busy === 'true') return;
  button.dataset.busy = 'true';
  const driverId = button.dataset.quickKudos ?? '';
  const result = await post(root.dataset.action ?? '', {
    intent: 'quick-kudos',
    driver_id: driverId,
    session: root.dataset.session ?? '',
  });
  delete button.dataset.busy;
  if (!result.ok || !result.kudosId) {
    showToast(result.error ?? 'Couldn’t give kudos right now.', [], 'error');
    return;
  }
  setGiven(root, driverId, result.kudosId);
  confirmGiven(root, button);
}

/** Lines each gutter button up with its row: same top and height, measured against the button column. */
export function alignGutter(column: HTMLElement) {
  const container = column.parentElement;
  if (!container) return;
  const base = column.getBoundingClientRect().top;
  column.querySelectorAll<HTMLElement>('.quick-kudos-gutter[data-kudos-driver]').forEach((gutter) => {
    const id = gutter.dataset.kudosDriver ?? '';
    const row = container.querySelector<HTMLElement>(`tr[data-kudos-driver="${CSS.escape(id)}"]`);
    if (!row) return;
    const rect = row.getBoundingClientRect();
    gutter.style.top = `${rect.top - base}px`;
    gutter.style.height = `${rect.height}px`;
  });
}

let hoverDriver: string | null = null;
let focusDriver: string | null = null;
let hoverTimer: number | undefined;

/** The driver whose row or gutter button an element is in, or null. */
function driverOf(el: EventTarget | null): string | null {
  if (!(el instanceof Element)) return null;
  const holder = el.closest<HTMLElement>('tr[data-kudos-driver], .quick-kudos-gutter[data-kudos-driver]');
  return holder?.closest('[data-quick-kudos-root]') ? (holder.dataset.kudosDriver ?? null) : null;
}

/** Shows a gutter button while its row is hovered, focused or expanded, or the button itself is. */
function updateShown() {
  document.querySelectorAll<HTMLElement>('[data-quick-kudos-root]').forEach((root) => {
    // Re-measured each time: switching tabs or loading fonts can move the rows without a mutation.
    root.querySelectorAll<HTMLElement>('[data-quick-kudos-column]').forEach(alignGutter);
    root.querySelectorAll<HTMLElement>('.quick-kudos-gutter[data-kudos-driver]').forEach((gutter) => {
      const id = gutter.dataset.kudosDriver ?? '';
      const row = root.querySelector<HTMLElement>(`tr[data-kudos-driver="${CSS.escape(id)}"]`);
      const shown = id === hoverDriver || id === focusDriver || row?.getAttribute('aria-expanded') === 'true';
      gutter.toggleAttribute('data-shown', shown);
    });
  });
}

const observed = new WeakSet<Element>();

export function placeGutters() {
  document.querySelectorAll<HTMLElement>('[data-quick-kudos-root]').forEach((root) => {
    const table = root.querySelector('table');
    if (!table) return;
    // A table behind another results view has no box and reads as left 0; it is measured when it opens.
    const box = table.getBoundingClientRect();
    if (box.width === 0) return;
    root.dataset.kudosGutter = hasGutterRoom(box.left) ? 'on' : 'off';
    root.querySelectorAll<HTMLElement>('[data-quick-kudos-column]').forEach((column) => {
      alignGutter(column);
      // Sorting moves rows and expanding opens a detail row; both move the buttons' rows.
      const tbody = column.parentElement?.querySelector('tbody');
      if (tbody && !observed.has(tbody) && typeof MutationObserver === 'function') {
        observed.add(tbody);
        new MutationObserver(() => {
          alignGutter(column);
          updateShown();
        }).observe(tbody, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'aria-expanded'],
        });
      }
    });
  });
  updateShown();
}

let initialized = false;
function initQuickKudos() {
  if (initialized) return;
  initialized = true;
  document.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-quick-kudos]');
    const root = button?.closest<HTMLElement>('[data-quick-kudos-root]');
    if (!button || !root) return;
    e.preventDefault();
    void give(root, button);
  });
  document.addEventListener('mouseover', (e) => {
    const id = driverOf(e.target);
    window.clearTimeout(hoverTimer);
    if (id) {
      if (id !== hoverDriver) {
        hoverDriver = id;
        updateShown();
      }
      return;
    }
    // A short grace period, so the pointer can cross the gap between a row and its button.
    if (hoverDriver)
      hoverTimer = window.setTimeout(() => {
        hoverDriver = null;
        updateShown();
      }, 150);
  });
  document.addEventListener('focusin', (e) => {
    focusDriver = driverOf(e.target);
    updateShown();
  });
  window.addEventListener('resize', placeGutters);
  onViewOpen('results', placeGutters);
}

if (typeof document !== 'undefined') {
  initQuickKudos();
  document.addEventListener('astro:page-load', () => {
    initQuickKudos();
    // fragmentLoader fires astro:page-load again once the table's fragment is in.
    placeGutters();
  });
}
