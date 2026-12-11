/**
 * The Awards page's Category and Season filters (pace-numbers-awards FR5.1-FR5.3, FR5.6, BR5.6, BR5.7): how
 * the address values resolve, which seasons the Season select lists, and each choice's address. Unknown
 * values fall back to the defaults, matching the edge-cache validators, so a stray value renders the same
 * page as the bare address.
 */
import { AWARD_PAGE_CATEGORIES, isAwardPageCategory, type AwardPageCategory } from './awardCategories';
import { canonicalSeasonNumber } from './compareRows';
import { isDecidedChampionshipSeason } from './results/shared';
import type { Season } from './db/seasons';

export interface AwardsQuery {
  category: AwardPageCategory;
  /** The chosen season's number; null means All. */
  seasonNumber: number | null;
}

/** The seasons that have awards (BR5.7): decided championship seasons, newest first. */
export function awardedSeasons<S extends Pick<Season, 'name' | 'is_current' | 'number'>>(seasons: readonly S[]): S[] {
  return seasons.filter((s) => isDecidedChampionshipSeason(s)).sort((a, b) => b.number - a.number);
}

/**
 * Resolves `category` and `season` (BR5.6): an unknown category is the first one; a season that is not a
 * canonical number of an awarded season is All.
 */
export function resolveAwardsQuery(
  values: { category: string | null; season: string | null },
  awardedSeasonNumbers: readonly number[],
): AwardsQuery {
  const category = isAwardPageCategory(values.category) ? values.category : AWARD_PAGE_CATEGORIES[0];
  const number = canonicalSeasonNumber(values.season);
  return {
    category,
    seasonNumber: number !== null && awardedSeasonNumbers.includes(number) ? number : null,
  };
}

/** The query string for a choice ("" for the defaults), shared by the selects and the fragment address. */
export function awardsQueryString(query: AwardsQuery): string {
  const params = new URLSearchParams();
  if (query.category !== AWARD_PAGE_CATEGORIES[0]) params.set('category', query.category);
  if (query.seasonNumber !== null) params.set('season', String(query.seasonNumber));
  const text = params.toString();
  return text ? `?${text}` : '';
}
