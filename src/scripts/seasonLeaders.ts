/**
 * The homepage Season Leaders card (BR8.1 to BR8.3, D4): the two dropdowns switch the list in the browser
 * from the card's data block. src/pages/index.astro binds initSeasonLeadersWidget to astro:page-load, because
 * scripts inside the fragment never run; the fragment loader fires that event again once the fragment lands. Rows are built from the card's
 * <template> with textContent and attributes only, never HTML from data.
 */
import { listKey, type AwardCategory, type LeaderClass } from '../lib/awardCategories';
import type { LeaderLogo, SeasonLeadersPayload } from '../lib/home/seasonLeadersPayload';
import {
  OVERALL_ONLY_SUFFIX,
  categoryOptionLabel,
  isCategoryEnabled,
  nextCategoryForClass,
} from '../lib/home/seasonLeadersSelect';

const EMPTY_TEXT = 'No driver qualifies yet.';

interface OptionInfo {
  value: AwardCategory;
  label: string;
  classes: LeaderClass[];
}

/** Reads each category option's base label and allowed classes from its markup. */
export function readCategoryOptions(select: HTMLSelectElement): OptionInfo[] {
  return Array.from(select.options).map((option) => ({
    value: option.value as AwardCategory,
    label: option.dataset.label ?? (option.textContent ?? '').replace(OVERALL_ONLY_SUFFIX, ''),
    classes: (option.dataset.classes ?? '').split(/\s+/).filter(Boolean) as LeaderClass[],
  }));
}

/** Disables the categories the class rules out, with the "(Overall only)" text, and moves off one (BR8.2, BR8.3). */
export function applyClassToCategories(
  select: HTMLSelectElement,
  options: OptionInfo[],
  leaderClass: string,
): void {
  Array.from(select.options).forEach((option, i) => {
    const info = options[i];
    option.disabled = !isCategoryEnabled(info, leaderClass);
    option.textContent = categoryOptionLabel(info, leaderClass);
  });
  select.value = nextCategoryForClass(options, select.value, leaderClass);
}

function logoElement(doc: Document, logo: LeaderLogo): HTMLElement {
  const wrap = doc.createElement('span');
  wrap.className = 'relative inline-flex flex-none';
  wrap.title = logo.title;
  if (logo.src) {
    const img = doc.createElement('img');
    img.src = logo.src;
    img.alt = '';
    img.title = logo.title;
    img.loading = 'lazy';
    img.className = `h-5 w-5 flex-none rounded object-contain${logo.tint ? ' theme-tint' : ''}`;
    wrap.append(img);
  } else {
    const tile = doc.createElement('span');
    tile.className =
      'flex h-5 w-5 flex-none items-center justify-center rounded bg-white/10 text-[9px] font-bold uppercase tracking-wide text-white/50';
    tile.textContent = logo.initials;
    wrap.append(tile);
  }
  if (logo.more) {
    const more = doc.createElement('span');
    more.className =
      'absolute -right-1.5 -top-1.5 flex h-3 w-3 cursor-help items-center justify-center rounded-full bg-brand-primary text-[10px] font-bold leading-none text-fixed-white';
    more.setAttribute('aria-label', logo.title.replace(/\n/g, ', '));
    more.textContent = '+';
    wrap.append(more);
  }
  return wrap;
}

function flagElement(doc: Document, flags: string[], title: string): HTMLElement | null {
  if (flags.length === 0) return null;
  const img = (code: string, clip: string | null) => {
    const el = doc.createElement('img');
    el.src = `https://flagcdn.com/w80/${code}.png`;
    el.alt = '';
    el.loading = 'lazy';
    if (clip) el.style.clipPath = clip;
    return el;
  };
  if (flags.length === 1) {
    const one = img(flags[0], null);
    one.title = title;
    one.className = 'h-4 w-6 flex-none rounded-sm object-cover';
    return one;
  }
  const tile = doc.createElement('span');
  tile.className = 'relative inline-block h-4 w-6 flex-none overflow-hidden rounded-sm';
  tile.title = title;
  tile.setAttribute('role', 'img');
  tile.setAttribute('aria-label', title);
  const left = img(flags[0], 'inset(0 50% 0 0)');
  const right = img(flags[1], 'inset(0 0 0 50%)');
  for (const el of [left, right]) el.className = 'absolute inset-0 h-full w-full object-cover';
  tile.append(left, right);
  return tile;
}

/** One list's rows from the template, or the empty line (BR7.12). */
export function renderList(
  list: HTMLElement,
  template: HTMLTemplateElement,
  payload: SeasonLeadersPayload,
  key: string,
): void {
  const doc = list.ownerDocument;
  const rows = payload.lists[key] ?? [];
  if (rows.length === 0) {
    const empty = doc.createElement('li');
    empty.className = 'p-4 text-sm text-white/50';
    empty.textContent = EMPTY_TEXT;
    list.replaceChildren(empty);
    return;
  }
  const items = rows.map((row) => {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    const li = fragment.firstElementChild as HTMLElement;
    const slot = (name: string) => li.querySelector<HTMLElement>(`[data-slot="${name}"]`);
    const driver = payload.drivers[row.d];
    slot('position')!.textContent = String(row.p);
    const link = slot('link') as HTMLAnchorElement | null;
    const name = slot('name');
    if (driver?.href && link) {
      link.href = driver.href;
      link.textContent = driver.name;
      name?.remove();
    } else {
      link?.remove();
      if (name) name.textContent = driver?.name ?? '';
    }
    const number = slot('number');
    if (number) {
      if (driver?.number != null) number.textContent = ` #${driver.number}`;
      else number.remove();
    }
    const flag = driver ? flagElement(doc, driver.flags, driver.flagTitle) : null;
    if (flag) slot('flag')?.append(flag);
    if (driver?.car) slot('car')?.append(logoElement(doc, driver.car));
    if (driver?.team) slot('team')?.append(logoElement(doc, driver.team));
    const tag = slot('class');
    if (tag) {
      if (row.c) {
        tag.className = payload.classTags[row.c] ?? '';
        tag.textContent = row.c;
      } else tag.remove();
    }
    const round = slot('round');
    if (round) {
      if (row.r) round.textContent = row.r;
      else round.remove();
    }
    slot('value')!.textContent = row.v;
    return li;
  });
  list.replaceChildren(...items);
}

function readPayload(card: HTMLElement): SeasonLeadersPayload | null {
  try {
    const text = card.querySelector('#season-leaders-data')?.textContent;
    return text ? (JSON.parse(text) as SeasonLeadersPayload) : null;
  } catch {
    return null;
  }
}

export function initSeasonLeadersWidget(): void {
  document.querySelectorAll<HTMLElement>('[data-season-leaders]').forEach((card) => {
    if (card.dataset.leadersInit === 'true') return;
    card.dataset.leadersInit = 'true';

    const categorySelect = card.querySelector<HTMLSelectElement>('#season-leaders-category');
    const classSelect = card.querySelector<HTMLSelectElement>('#season-leaders-class');
    const list = card.querySelector<HTMLElement>('#season-leaders-list');
    const template = card.querySelector<HTMLTemplateElement>('#season-leaders-row');
    const payload = readPayload(card);
    if (!categorySelect || !classSelect || !list || !template || !payload) return;

    const options = readCategoryOptions(categorySelect);
    const show = () =>
      renderList(
        list,
        template,
        payload,
        listKey(categorySelect.value as AwardCategory, classSelect.value as LeaderClass),
      );

    // A restored form state (back button) may not match the server's default list.
    applyClassToCategories(categorySelect, options, classSelect.value);
    if (categorySelect.value !== list.dataset.category || classSelect.value !== list.dataset.class) show();

    classSelect.addEventListener('change', () => {
      applyClassToCategories(categorySelect, options, classSelect.value);
      show();
    });
    categorySelect.addEventListener('change', show);
  });
}
