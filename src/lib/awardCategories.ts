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

/**
 * The Awards page's fourteen categories in page order (pace-numbers-awards FR5.2): the twelve computed ones,
 * then the two steward-picked awards. The page key for Rookie of the Season is `rookie`, as on the homepage.
 */
export const AWARD_PAGE_CATEGORIES = [...AWARD_CATEGORIES, 'bestRacecraft', 'mostImproved'] as const;
export type AwardPageCategory = (typeof AWARD_PAGE_CATEGORIES)[number];
export type ManualAwardCategory = 'bestRacecraft' | 'mostImproved';

export interface AwardPageCategoryInfo {
  label: string;
  description: string;
  /** Steward-picked (Best Racecraft, Most Improved): no value and no ranking (BR5.5). */
  manual: boolean;
  /** Dominator and Defender name the race where the value happened. */
  hasRace: boolean;
}

const computed = (label: string, description: string, hasRace = false): AwardPageCategoryInfo => ({
  label,
  description,
  manual: false,
  hasRace,
});

export const AWARD_PAGE_CATEGORY_INFO: Record<AwardPageCategory, AwardPageCategoryInfo> = {
  rookie: computed('Rookie of the Season', 'Highest-scoring rookie.'),
  sublimeFinesse: computed(
    'Sublime Finesse',
    "Most corners per incident (minimum 50% of the season's rounds attended, by appearances).",
  ),
  leader: computed('Leader', 'Most laps led.'),
  ironman: computed('Ironman', 'Most distance covered, using circuit lengths.'),
  consistency: computed(
    'Consistency',
    "Best average finish per race (minimum 50% of the season's rounds attended, by appearances).",
  ),
  bonusFeature: computed('Bonus Feature', 'Most bonus points.'),
  nakedAggression: computed('Naked Aggression', 'Most net positions gained.'),
  speedDemon: computed('Speed Demon', 'Most fastest laps.'),
  dominator: computed('Dominator', 'Biggest class-winning margin of the season, in any single race.', true),
  defender: computed('Defender', 'Smallest class-winning margin of the season, in any single race.', true),
  enduranceSpecialist: computed(
    'Endurance Specialist',
    'Most points scored counting only endurance rounds, no dropped weeks.',
  ),
  sprintSpecialist: computed('Sprint Specialist', 'Most points scored counting only sprint rounds, no dropped weeks.'),
  bestRacecraft: {
    label: 'Best Racecraft',
    description: 'Cleanest, most respectful wheel-to-wheel racing this season.',
    manual: true,
    hasRace: false,
  },
  mostImproved: {
    label: 'Most Improved',
    description: 'Biggest step forward from last season.',
    manual: true,
    hasRace: false,
  },
};

/** The manual_awards.award_key each steward-picked category is stored under. */
export const MANUAL_AWARD_KEYS: Record<ManualAwardCategory, string> = {
  bestRacecraft: 'best_racecraft',
  mostImproved: 'most_improved',
};

export function isAwardPageCategory(value: string | null | undefined): value is AwardPageCategory {
  return !!value && (AWARD_PAGE_CATEGORIES as readonly string[]).includes(value);
}

export function isComputedAwardCategory(category: AwardPageCategory): category is AwardCategory {
  return (AWARD_CATEGORIES as readonly string[]).includes(category);
}

/** A SeasonAwards winner field. */
export type SeasonAwardsField = 'rookieOfTheSeason' | Exclude<AwardCategory, 'rookie'>;

/**
 * The one place a category key maps to its SeasonAwards winner field (FR5.8): `rookie` is stored as
 * `rookieOfTheSeason`; every other key has the same name.
 */
export function seasonAwardsField(category: AwardCategory): SeasonAwardsField {
  return category === 'rookie' ? 'rookieOfTheSeason' : category;
}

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
