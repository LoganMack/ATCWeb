/**
 * The twelve computed award categories, in awards-page order (BR8.1). A dependency-free module, so the
 * homepage card's browser script can import it as well as the server code.
 */
export const AWARD_CATEGORIES = [
  'rookie',
  'sublimeFinesse',
  'leader',
  'ironman',
  'consistency',
  'bonusFeature',
  'nakedAggression',
  'speedDemon',
  'dominator',
  'defender',
  'enduranceSpecialist',
  'sprintSpecialist',
] as const;
export type AwardCategory = (typeof AWARD_CATEGORIES)[number];

export const AWARD_CATEGORY_LABELS: Record<AwardCategory, string> = {
  rookie: 'Rookie of the Season',
  sublimeFinesse: 'Sublime Finesse',
  leader: 'Leader',
  ironman: 'Ironman',
  consistency: 'Consistency',
  bonusFeature: 'Bonus Feature',
  nakedAggression: 'Naked Aggression',
  speedDemon: 'Speed Demon',
  dominator: 'Dominator',
  defender: 'Defender',
  enduranceSpecialist: 'Endurance Specialist',
  sprintSpecialist: 'Sprint Specialist',
};

export const LEADER_CLASSES = ['overall', 'gamma', 'delta'] as const;
export type LeaderClass = (typeof LEADER_CLASSES)[number];

export const LEADER_CLASS_LABELS: Record<LeaderClass, string> = {
  overall: 'Overall',
  gamma: 'Gamma',
  delta: 'Delta',
};

/** The classes a category can be shown for: Leader is Overall only (BR8.2). */
export function classesForCategory(category: AwardCategory): readonly LeaderClass[] {
  return category === 'leader' ? ['overall'] : LEADER_CLASSES;
}

/** The key of one list in the card's data block. */
export const listKey = (category: AwardCategory, leaderClass: LeaderClass) => `${category}:${leaderClass}`;
