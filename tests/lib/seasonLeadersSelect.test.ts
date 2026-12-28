/**
 * The Season Leaders dropdowns (BR8.1 to BR8.3): the category order, Leader limited to Overall with its
 * "(Overall only)" text, and where the category goes when the class rules it out. Pure; no DOM.
 */
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_OPTIONS,
  CLASS_OPTIONS,
  categoryOptionLabel,
  isCategoryEnabled,
  nextCategoryForClass,
} from '../../src/lib/home/seasonLeadersSelect';

const leader = CATEGORY_OPTIONS.find((o) => o.value === 'leader')!;

describe('Season Leaders dropdowns', () => {
  it('lists the twelve categories in awards-page order, and three classes', () => {
    expect(CATEGORY_OPTIONS.map((o) => o.label)).toEqual([
      'Rookie of the Season',
      'Sublime Finesse',
      'Leader',
      'Ironman',
      'Consistency',
      'Bonus Feature',
      'Naked Aggression',
      'Speed Demon',
      'Dominator',
      'Defender',
      'Endurance Specialist',
      'Sprint Specialist',
    ]);
    expect(CLASS_OPTIONS.map((o) => o.value)).toEqual(['overall', 'gamma', 'delta']);
  });

  it('allows Leader on Overall only, and says so while it is disabled', () => {
    expect(leader.classes).toEqual(['overall']);
    expect(isCategoryEnabled(leader, 'gamma')).toBe(false);
    expect(categoryOptionLabel(leader, 'gamma')).toBe('Leader (Overall only)');
    expect(categoryOptionLabel(leader, 'overall')).toBe('Leader');
  });

  it('keeps the selected category when the new class allows it', () => {
    expect(nextCategoryForClass(CATEGORY_OPTIONS, 'speedDemon', 'delta')).toBe('speedDemon');
  });

  it('moves from Leader to the first enabled category when a class is picked', () => {
    expect(nextCategoryForClass(CATEGORY_OPTIONS, 'leader', 'gamma')).toBe('rookie');
  });

  it('keeps the category when no option is enabled, rather than inventing one', () => {
    const onlyLeader = [{ value: 'leader' as const, classes: ['overall' as const] }];
    expect(nextCategoryForClass(onlyLeader, 'leader', 'delta')).toBe('leader');
  });
});
