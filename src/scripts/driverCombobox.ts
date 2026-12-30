/**
 * The driver search box (DriverCombobox.astro; poll voting FR6.3, NFR6), the ARIA combobox pattern: typing
 * filters the list by name or car number and clears the pick until one is chosen; ArrowDown and ArrowUp move
 * through the shown drivers, Enter picks, Escape puts back the last pick and closes the list.
 */
import { sameCarNumber } from '../lib/carNumber';

interface Node {
  hidden: boolean;
  value: string;
  dataset: Record<string, string | undefined>;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  querySelector(selector: string): Node | null;
  querySelectorAll(selector: string): ArrayLike<Node> & Iterable<Node>;
  closest(selector: string): Node | null;
  addEventListener(type: string, fn: (event: ComboboxEvent) => void): void;
  focus(): void;
  id: string;
}

interface ComboboxEvent {
  key?: string;
  target: unknown;
  preventDefault(): void;
}

export const PICK_FROM_LIST_MESSAGE = 'Pick a driver from the list.';

/**
 * True when every word typed appears in the driver's number-and-name text (case-insensitive), or reads as the
 * driver's number: 04 finds 4.
 */
export function matchesDriver(search: string, query: string): boolean {
  const words = query.toLowerCase().replace(/#/g, ' ').split(/\s+/).filter(Boolean);
  const haystack = search.toLowerCase();
  const number = /^#?(\d+)(?=\s|$)/.exec(haystack)?.[1];
  return words.every((w) => haystack.includes(w) || (number !== undefined && sameCarNumber(number, w)));
}

/** True when the box has text typed but no driver picked from the list. */
export function hasUnpickedText(root: Node): boolean {
  const input = root.querySelector('[data-combobox-input]');
  const hidden = root.querySelector('[data-combobox-value]');
  return Boolean(input && hidden && input.value.trim() && !hidden.value);
}

export function initDriverCombobox(root: Node): void {
  if (root.dataset.comboboxInit === 'true') return;
  const input = root.querySelector('[data-combobox-input]');
  const hidden = root.querySelector('[data-combobox-value]');
  const list = root.querySelector('[data-combobox-list]');
  const empty = root.querySelector('[data-combobox-empty]');
  if (!input || !hidden || !list) return;
  root.dataset.comboboxInit = 'true';
  const options = [...list.querySelectorAll('[data-combobox-option]')];
  let committed = { id: hidden.value, label: input.value };
  let active = -1;

  const shown = () => options.filter((o) => !o.hidden);
  const setOpen = (open: boolean) => {
    list.hidden = !open;
    input.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) setActive(-1);
  };
  function setActive(index: number): void {
    const visible = shown();
    options.forEach((o) => o.setAttribute('aria-selected', 'false'));
    active = index;
    const node = visible[index];
    if (node) {
      node.setAttribute('aria-selected', 'true');
      input!.setAttribute('aria-activedescendant', node.id);
    } else {
      input!.removeAttribute('aria-activedescendant');
    }
  }
  const filter = (query: string) => {
    for (const o of options) o.hidden = !matchesDriver(o.dataset.search ?? '', query);
    if (empty) empty.hidden = shown().length > 0 || !query.trim();
  };
  const pick = (node: Node) => {
    committed = { id: node.dataset.driverId ?? '', label: node.dataset.label ?? '' };
    hidden.value = committed.id;
    input.value = committed.label;
    setOpen(false);
    input.focus();
  };

  input.addEventListener('input', () => {
    hidden.value = '';
    filter(input.value);
    setOpen(input.value.trim().length > 0 && shown().length > 0);
  });
  input.addEventListener('keydown', (event) => {
    const visible = shown();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) {
        filter(input.value === committed.label ? '' : input.value);
        setOpen(shown().length > 0);
      }
      const count = shown().length;
      if (count === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(active < 0 ? (step > 0 ? 0 : count - 1) : (active + step + count) % count);
    } else if (event.key === 'Enter') {
      if (!list.hidden && visible[active]) {
        event.preventDefault();
        pick(visible[active]);
      }
    } else if (event.key === 'Escape') {
      if (!list.hidden || input.value !== committed.label) event.preventDefault();
      input.value = committed.label;
      hidden.value = committed.id;
      setOpen(false);
    }
  });
  list.addEventListener('click', (event) => {
    const target = event.target as Node | null;
    const node = target?.closest?.('[data-combobox-option]');
    if (node) pick(node);
  });
  // Keep focus in the box while the mouse picks, so the list does not close under the click.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  input.addEventListener('blur', () => {
    if (!list.hidden) setOpen(false);
  });
}

export function initDriverComboboxes(scope: { querySelectorAll(selector: string): Iterable<unknown> }): void {
  for (const root of scope.querySelectorAll('[data-driver-combobox]')) initDriverCombobox(root as Node);
}
