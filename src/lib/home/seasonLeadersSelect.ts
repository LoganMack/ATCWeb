/**
 * The Season Leaders card's two dropdowns (BR8.1 to BR8.3): the option table, which categories a class
 * allows, and where the category goes when the class rules it out. No DOM, so it is tested directly and
 * shared by the fragment (first render) and the browser script.
 */
import {
  AWARD_CATEGORIES,
  AWARD_CATEGORY_LABELS,
  LEADER_CLASSES,
  LEADER_CLASS_LABELS,
  classesForCategory,
  type AwardCategory,
  type LeaderClass,
} from '../awardCategories';

export interface CategoryOption {
  value: AwardCategory;
  label: string;
  /** The classes it can be shown for; written to the option's data-classes. */
  classes: readonly LeaderClass[];
}

export const CATEGORY_OPTIONS: readonly CategoryOption[] = AWARD_CATEGORIES.map((value) => ({
  value,
  label: AWARD_CATEGORY_LABELS[value],
  classes: classesForCategory(value),
}));

export const CLASS_OPTIONS: readonly { value: LeaderClass; label: string }[] = LEADER_CLASSES.map(
  (value) => ({
    value,
    label: LEADER_CLASS_LABELS[value],
  }),
);

export const DEFAULT_CATEGORY: AwardCategory = 'rookie';
export const DEFAULT_CLASS: LeaderClass = 'overall';

/** The suffix a disabled category carries, so the reason is read out as well as shown (BR8.2). */
export const OVERALL_ONLY_SUFFIX = ' (Overall only)';

export function isCategoryEnabled(option: Pick<CategoryOption, 'classes'>, leaderClass: string): boolean {
  return option.classes.includes(leaderClass as LeaderClass);
}

/** The option's text for this class: "Leader (Overall only)" while it is disabled. */
export function categoryOptionLabel(
  option: Pick<CategoryOption, 'label' | 'classes'>,
  leaderClass: string,
): string {
  return isCategoryEnabled(option, leaderClass) ? option.label : `${option.label}${OVERALL_ONLY_SUFFIX}`;
}

/**
 * The category to show after the class changes: the selected one while it is still enabled, else the first
 * enabled option in dropdown order (BR8.3).
 */
export function nextCategoryForClass(
  options: readonly Pick<CategoryOption, 'value' | 'classes'>[],
  selected: string,
  leaderClass: string,
): string {
  const current = options.find((o) => o.value === selected);
  if (current && isCategoryEnabled(current, leaderClass)) return selected;
  return options.find((o) => isCategoryEnabled(o, leaderClass))?.value ?? selected;
}
