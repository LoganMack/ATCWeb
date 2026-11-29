/**
 * The phone filters popup (BR1.2-BR1.9, BR1.11) for src/components/FilterCard.astro. While the dialog is
 * open a window capture listener holds its controls' change and input events, so nothing applies; the
 * checkmark commits every change at once, as the desktop card would: one form submit, one navigation built
 * by key diff, or the held events replayed. Cancel, Escape, a backdrop tap or growing past 640px puts the
 * values back. Listeners sit on document and window, bound once, so cards inside fragments work too.
 */

/** The parts of a form control the helpers read; real elements satisfy it, and tests pass plain objects. */
export interface ControlLike {
  value: string;
  checked?: boolean;
  type?: string;
  dataset: Record<string, string | undefined>;
}

export interface ControlSource<C extends ControlLike = ControlLike> {
  querySelectorAll(selector: string): Iterable<C> | ArrayLike<C>;
}

/** One control's change to the address: the path when it moved, the keys it sets and the keys it drops. */
export interface NavigationDiff {
  path: string | null;
  set: [string, string][];
  remove: string[];
}

/** Every control a panel can hold. Buttons and hidden fields never change, so they are left out. */
export const PANEL_CONTROLS =
  'select, textarea, input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"])';

const PHONE_UP = '(min-width: 640px)';
const ORIGIN = 'https://filter.invalid';

function isToggle(control: ControlLike): boolean {
  return control.type === 'checkbox' || control.type === 'radio';
}

/** A control's value as the snapshot keeps it: checkbox state as 'true' or 'false'. */
export function controlValue(control: ControlLike): string {
  return isToggle(control) ? String(Boolean(control.checked)) : control.value;
}

function listControls<C extends ControlLike>(panel: ControlSource<C>): C[] {
  return Array.from(panel.querySelectorAll(PANEL_CONTROLS) as ArrayLike<C>);
}

/** Every panel control's value when the panel opened (BR1.2). */
export function snapshotControls<C extends ControlLike>(panel: ControlSource<C>): Map<C, string> {
  return new Map(listControls(panel).map((c) => [c, controlValue(c)]));
}

/** The controls whose value differs from the snapshot, in DOM order (BR1.4). */
export function changedControls<C extends ControlLike>(snapshot: Map<C, string>, panel: ControlSource<C>): C[] {
  return listControls(panel).filter((c) => snapshot.has(c) && snapshot.get(c) !== controlValue(c));
}

/** Puts every snapshot value back (BR1.5). */
export function restoreControls<C extends ControlLike>(snapshot: Map<C, string>): C[] {
  const restored: C[] = [];
  for (const [control, value] of snapshot) {
    if (controlValue(control) === value) continue;
    if (isToggle(control)) control.checked = value === 'true';
    else control.value = value;
    restored.push(control);
  }
  return restored;
}

/**
 * Where a navigating control goes for `value`, as delegatedControls.ts builds it: the value itself (an href)
 * when data-navigate-on-change is empty or the control is a Compare select, else the prefix plus the encoded
 * value. Null when the control does not navigate.
 */
export function navigationTarget(control: ControlLike, value: string = control.value): string | null {
  const prefix = control.dataset.navigateOnChange;
  if (prefix !== undefined) return prefix ? prefix + encodeURIComponent(value) : value;
  if (control.dataset.compareNav !== undefined) return value;
  return null;
}

function paramsMap(params: URLSearchParams): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of new Set(params.keys())) map.set(key, params.getAll(key).join('\u0000'));
  return map;
}

/** What changes between two hrefs: the path, keys that differ and keys that are gone. Null when unparsable. */
export function navigationDiff(beforeHref: string, afterHref: string): NavigationDiff | null {
  let before: URL;
  let after: URL;
  try {
    before = new URL(beforeHref, ORIGIN);
    after = new URL(afterHref, ORIGIN);
  } catch {
    return null;
  }
  const was = paramsMap(before.searchParams);
  const now = paramsMap(after.searchParams);
  const set: [string, string][] = [];
  for (const [key, value] of now) if (was.get(key) !== value) set.push([key, after.searchParams.get(key) ?? '']);
  const remove = [...was.keys()].filter((key) => !now.has(key));
  return { path: before.pathname === after.pathname ? null : after.pathname, set, remove };
}

/** `url` with each diff applied in order; the first diff that moves the path sets it. Null when unparsable. */
export function applyDiffs(url: string, diffs: NavigationDiff[]): string | null {
  let target: URL;
  try {
    target = new URL(url, ORIGIN);
  } catch {
    return null;
  }
  let pathMoved = false;
  for (const diff of diffs) {
    if (diff.path && !pathMoved) {
      target.pathname = diff.path;
      pathMoved = true;
    }
    for (const [key, value] of diff.set) target.searchParams.set(key, value);
    for (const key of diff.remove) target.searchParams.delete(key);
  }
  return `${target.pathname}${target.search}${target.hash}`;
}

/**
 * The one address for every changed navigating control (BR1.4): the first control's new target, with every
 * later control's key diff applied, so a single change lands exactly where the desktop card would send it.
 * Null when an href cannot be read.
 */
export function navigationUrl(changes: { before: string; after: string }[]): string | null {
  if (changes.length === 0) return null;
  const diffs: NavigationDiff[] = [];
  for (const { before, after } of changes.slice(1)) {
    const diff = navigationDiff(before, after);
    if (!diff) return null;
    diffs.push(diff);
  }
  return applyDiffs(changes[0].after, diffs);
}

/** Panel controls whose value is off their data-filter-default; search and section pickers carry none (BR1.7). */
export function countActive(panel: ControlSource): number {
  return listControls(panel).filter(
    (c) => c.dataset.filterDefault !== undefined && controlValue(c) !== c.dataset.filterDefault,
  ).length;
}

// --- DOM ---

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface OpenPanel {
  dialog: HTMLDialogElement;
  card: HTMLElement;
  opener: HTMLElement | null;
  snapshot: Map<FormControl, string>;
}

let open: OpenPanel | null = null;
let replaying = false;
let listOpenAtEscape = false;

function inOpenPanel(target: EventTarget | null): boolean {
  return Boolean(open && target instanceof Node && open.dialog.contains(target));
}

function syncLogoSelect(control: Element): void {
  if (control instanceof HTMLSelectElement && control.hasAttribute('data-logo-select')) {
    control.dispatchEvent(new Event('logoselect:sync'));
  }
}

/** Shows the controls that depend on a draft value (Incidents Minimum Starts, By Driver only). */
function syncDependents(dialog: HTMLDialogElement): void {
  dialog.querySelectorAll<HTMLElement>('[data-filter-visible-when]').forEach((el) => {
    const source = dialog.querySelector<FormControl>(el.dataset.filterVisibleSource ?? '');
    if (!source) return;
    const show = source.value === el.dataset.filterVisibleWhen;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  });
}

function setScrollLock(locked: boolean): void {
  // Own attribute, so closing the popup never clears an overflow-hidden lock another script set.
  document.documentElement.toggleAttribute('data-filter-scroll-lock', locked);
}

function firstControl(dialog: HTMLDialogElement): HTMLElement | null {
  const candidates = dialog.querySelectorAll<HTMLElement>(
    '[role="combobox"], select:not([aria-hidden="true"]), input:not([type="hidden"]), textarea, button:not([data-filter-cancel]):not([data-filter-apply])',
  );
  return [...candidates].find((el) => el.getClientRects().length > 0) ?? null;
}

function openPanel(opener: HTMLElement): void {
  const card = opener.closest<HTMLElement>('[data-filter-card]');
  const dialog = card?.querySelector<HTMLDialogElement>('dialog[data-filter-panel]');
  if (!card || !dialog || dialog.open || typeof dialog.showModal !== 'function') return;
  if (open) closePanel(false, false);
  open = { dialog, card, opener, snapshot: snapshotControls<FormControl>(dialog) };
  dialog.showModal();
  setScrollLock(true);
  syncDependents(dialog);
  firstControl(dialog)?.focus();
}

function closePanel(returnFocus: boolean, restore: boolean): void {
  if (!open) return;
  const { dialog, opener, snapshot } = open;
  if (restore) {
    restoreControls(snapshot);
    snapshot.forEach((_, control) => syncLogoSelect(control));
    syncDependents(dialog);
  }
  open = null;
  setScrollLock(false);
  dialog.querySelectorAll<HTMLElement>(LIST_SELECTOR).forEach((list) => {
    list.style.maxHeight = '';
    list.style.overflowY = '';
  });
  if (dialog.open) dialog.close();
  if (returnFocus) opener?.focus();
}

function updateBadge(card: HTMLElement, dialog: HTMLDialogElement): void {
  const button = card.querySelector<HTMLElement>('[data-filter-open]');
  if (!button) return;
  const count = countActive(dialog);
  let badge = button.querySelector<HTMLElement>('[data-filter-count]');
  if (count > 0 && !badge) {
    badge = document.createElement('span');
    badge.dataset.filterCount = '';
    badge.setAttribute('aria-hidden', 'true');
    badge.className =
      'absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-primary px-1 text-[10px] font-bold leading-none text-fixed-white';
    button.appendChild(badge);
  }
  if (badge && count === 0) {
    // Removed rather than hidden: the badge's .flex class would beat the [hidden] attribute.
    badge.remove();
  } else if (badge) {
    badge.textContent = String(count);
  }
  button.setAttribute('aria-label', count > 0 ? `Filters, ${count} active` : 'Filters');
}

function submitForm(form: HTMLFormElement, changed: FormControl[], card: HTMLElement, dialog: HTMLDialogElement) {
  for (const control of changed) {
    const name = control.dataset.disableOnSubmit;
    const field = name ? form.elements.namedItem(name) : null;
    if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.disabled = true;
  }
  form.requestSubmit();
  // A page that filters on submit in place (News) stays here, so its badge is recounted.
  updateBadge(card, dialog);
}

function navigate(changed: FormControl[], snapshot: Map<FormControl, string>, card: HTMLElement): void {
  const steps = changed.flatMap((control) => {
    const before = navigationTarget(control, snapshot.get(control) ?? control.value);
    const after = navigationTarget(control);
    return before !== null && after !== null ? [{ before, after }] : [];
  });
  let url = navigationUrl(steps);
  if (url === null) {
    console.warn('Filters: could not combine the filter addresses; applying the first change only.');
    url = steps[0].after;
  }
  const event = new CustomEvent('filterpopup:navigate', { bubbles: true, cancelable: true, detail: { url } });
  if (card.dispatchEvent(event)) window.location.assign(url);
}

function replay(changed: FormControl[]): void {
  replaying = true;
  try {
    for (const control of changed) {
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } finally {
    replaying = false;
  }
}

function applyPanel(): void {
  if (!open) return;
  const { dialog, card, snapshot } = open;
  const changed = changedControls<FormControl>(snapshot, dialog);
  if (changed.length === 0) return closePanel(true, false);
  closePanel(false, false);

  const form = changed.find((c) => c.form)?.form;
  if (form) return submitForm(form, changed, card, dialog);
  if (changed.some((c) => navigationTarget(c) !== null)) return navigate(changed, snapshot, card);
  replay(changed);
  updateBadge(card, dialog);
  card.querySelector<HTMLElement>('[data-filter-open]')?.focus();
}

/** Stops a panel control's change or input before any page listener sees it (BR1.3). */
function holdEvent(e: Event): void {
  if (replaying || !inOpenPanel(e.target)) return;
  e.stopImmediatePropagation();
  const target = e.target as Element;
  if (e.type === 'change') syncLogoSelect(target);
  if (open) syncDependents(open.dialog);
}

/** A stepper inside the panel changes its number but applies nothing (BR1.3). */
function holdStepper(e: MouseEvent): void {
  const step = (e.target as Element | null)?.closest<HTMLElement>('[data-min-starts-step]');
  if (!step || !inOpenPanel(step)) return;
  e.stopImmediatePropagation();
  const input = step.parentElement?.querySelector<HTMLInputElement>('input[type="number"]');
  if (!input) return;
  const min = input.min === '' ? -Infinity : Number(input.min);
  const max = input.max === '' ? Infinity : Number(input.max);
  const next = (Math.floor(Number(input.value)) || 0) + Number(step.dataset.minStartsStep);
  input.value = String(Math.min(max, Math.max(min, next)));
}

function onClick(e: MouseEvent): void {
  const target = e.target as Element | null;
  if (!target) return;
  const opener = target.closest<HTMLElement>('[data-filter-open]');
  if (opener) return openPanel(opener);
  if (!open) return;
  if (target.closest('[data-filter-apply]') && inOpenPanel(target)) return applyPanel();
  if (target.closest('[data-filter-cancel]') && inOpenPanel(target)) return closePanel(true, true);
  // The dialog has no padding and its wrapper fills it, so only a backdrop tap targets the dialog itself.
  if (target === open.dialog) return closePanel(true, true);
  // A list that just opened in the popup (its own script ran first) is kept above the bottom of the screen.
  if (inOpenPanel(target)) fitLists(open.dialog);
}

const LIST_SELECTOR = '[role="listbox"], #roster-nationality-panel';

/** Height a list may take below its top edge: what is left above the screen's bottom margin, never under 120px. */
export function listMaxHeight(top: number, viewportHeight: number, margin = 12): number {
  return Math.max(120, Math.floor(viewportHeight - top - margin));
}

function fitLists(dialog: HTMLDialogElement): void {
  dialog.querySelectorAll<HTMLElement>(LIST_SELECTOR).forEach((list) => {
    if (list.getClientRects().length === 0) return;
    const fit = listMaxHeight(list.getBoundingClientRect().top, window.innerHeight);
    const current = parseFloat(getComputedStyle(list).maxHeight);
    if (!Number.isFinite(current) || fit < current) {
      list.style.maxHeight = `${fit}px`;
      list.style.overflowY = 'auto';
    }
  });
}

/** True while a list inside the panel (a logo select, the nationality list) is open. */
export function hasOpenList(panel: Pick<ParentNode, 'querySelector'>): boolean {
  return Boolean(panel.querySelector('[aria-expanded="true"]'));
}

/** Escape closes an open list first; only an Escape with no list open cancels the panel (BR1.5). */
export function escapeCancelsPanel(listOpenAtKeydown: boolean, panel: Pick<ParentNode, 'querySelector'>): boolean {
  return !listOpenAtKeydown && !hasOpenList(panel);
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !open) return;
  // Page scripts close their own lists on this same keydown, so whether one was open is read now.
  listOpenAtEscape = hasOpenList(open.dialog);
}

function onCancel(e: Event): void {
  if (!open || e.target !== open.dialog) return;
  e.preventDefault();
  const cancels = escapeCancelsPanel(listOpenAtEscape, open.dialog);
  listOpenAtEscape = false;
  if (cancels) closePanel(true, true);
}

function onClose(e: Event): void {
  // Any other way the dialog closed (a form inside it, the browser) still restores and unlocks the page.
  if (open && e.target === open.dialog) closePanel(false, true);
}

function initFilterPopup(): void {
  if (document.documentElement.dataset.filterPopupInit === 'true') return;
  document.documentElement.dataset.filterPopupInit = 'true';
  window.addEventListener('change', holdEvent, true);
  window.addEventListener('input', holdEvent, true);
  window.addEventListener('click', holdStepper, true);
  window.addEventListener('keydown', onKeydown, true);
  document.addEventListener('click', onClick);
  document.addEventListener('cancel', onCancel, true);
  document.addEventListener('close', onClose, true);
  const wide = window.matchMedia?.(PHONE_UP);
  wide?.addEventListener('change', (e) => {
    if (e.matches) closePanel(false, true);
  });
}

if (typeof document !== 'undefined') {
  try {
    initFilterPopup();
  } catch (err) {
    console.warn('Filters: the phone filters popup could not start:', err);
  }
}
