/**
 * The Awards page filters (pace-numbers-awards FR5.2, FR5.3, FR5.6, BR5.6, BR5.7): how category and season
 * resolve, which seasons are listed, and each choice's address.
 */
import { describe, expect, it } from 'vitest';
import { awardedSeasons, awardsQueryString, resolveAwardsQuery } from '../../src/lib/awardsQuery';
import {
  AWARD_CATEGORIES,
  AWARD_PAGE_CATEGORIES,
  AWARD_PAGE_CATEGORY_INFO,
  seasonAwardsField,
} from '../../src/lib/awardCategories';

const resolve = (category: string | null, season: string | null) =>
  resolveAwardsQuery({ category, season }, [16, 17]);

describe('resolveAwardsQuery (BR5.6)', () => {
  it('defaults to the first category and All', () => {
    expect(resolve(null, null)).toEqual({ category: 'rookie', seasonNumber: null });
  });

  it('keeps a known category and an awarded season', () => {
    expect(resolve('dominator', '17')).toEqual({ category: 'dominator', seasonNumber: 17 });
    expect(resolve('mostImproved', '16')).toEqual({ category: 'mostImproved', seasonNumber: 16 });
  });

  it('falls back on an unknown category, and on a season that is junk, not canonical or not awarded', () => {
    expect(resolve('mostWins', '17').category).toBe('rookie');
    expect(resolve('rookieOfTheSeason', null).category).toBe('rookie');
    for (const season of ['18', '017', 'abc', '0', '']) expect(resolve('leader', season).seasonNumber, season).toBeNull();
  });
});

describe('awardedSeasons and addresses (BR5.7, FR5.6)', () => {
  it('lists decided championship seasons only, newest first', () => {
    const seasons = [
      { name: 'ATC16', number: 16, is_current: false },
      { name: 'ATC18', number: 18, is_current: true },
      { name: 'Winter Cup', number: 50, is_current: false },
      { name: 'ATC17', number: 17, is_current: false },
    ];
    expect(awardedSeasons(seasons).map((s) => s.name)).toEqual(['ATC17', 'ATC16']);
  });

  it('writes the defaults as the bare address and keeps the rest in the query', () => {
    expect(awardsQueryString({ category: 'rookie', seasonNumber: null })).toBe('');
    expect(awardsQueryString({ category: 'leader', seasonNumber: 17 })).toBe('?category=leader&season=17');
    expect(awardsQueryString({ category: 'rookie', seasonNumber: 16 })).toBe('?season=16');
  });

  it('lists fourteen page categories in page order and maps rookie to its winner field (FR5.2, FR5.8)', () => {
    expect(AWARD_PAGE_CATEGORIES).toHaveLength(14);
    expect(AWARD_PAGE_CATEGORIES.slice(0, 12)).toEqual([...AWARD_CATEGORIES]);
    expect(AWARD_PAGE_CATEGORIES.slice(12)).toEqual(['bestRacecraft', 'mostImproved']);
    expect(AWARD_PAGE_CATEGORY_INFO.bestRacecraft.manual).toBe(true);
    expect(AWARD_PAGE_CATEGORY_INFO.dominator.hasRace).toBe(true);
    expect(seasonAwardsField('rookie')).toBe('rookieOfTheSeason');
    expect(seasonAwardsField('leader')).toBe('leader');
  });
});
