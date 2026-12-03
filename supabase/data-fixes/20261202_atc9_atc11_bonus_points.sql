-- Turn on the ATC9, ATC10 and ATC11 bonus points, 1 point each, as their rulebooks set them.
--
-- Needs migration 20261203130000_round_bonus_scopes.sql on production first (it adds the
-- class_pole "scope" setting and per-round Sublime Finesse, lap led and Naked Aggression). Before
-- that migration the new keys are ignored.
--
-- What was wrong: the three rulesets were copied from ATC11's with every bonus off, so the site
-- shows no bonus points for these seasons. The rulebooks award five bonuses, 1 point each:
--   * Pole Position: the driver who qualifies on pole (the whole field, not each class).
--   * Fast Lap: the fastest lap in any race of the round (once per round, any finishing position).
--   * Sublime Finesse: 3 incidents or fewer, with more than 50% of the leader's laps.
--   * One Lap Led: leading at least one lap.
--   * Naked Aggression: the most net positions gained.
-- ATC9 (rulebook 9.0) scores Sublime Finesse, One Lap Led and Naked Aggression once per round,
-- over the whole round. ATC10 and ATC11 score them per race session (the owner chose the
-- rulebooks' wording over the master sheet, 2026-12-02).
--
-- Fast Lap uses fastest_lap per round with top_x 999 so any finisher can win it; like every
-- once-per-round award it is paid on the round's first race.
--
-- Updating a ruleset re-scores its seasons through the scoring triggers. Safe to re-run: it sets
-- the same values each time.

update public.scoring_rulesets r
   set rules = jsonb_set(r.rules, '{bonuses}', coalesce(r.rules -> 'bonuses', '{}'::jsonb) || jsonb_build_object(
         'class_pole', jsonb_build_object('enabled', true, 'per', 'round', 'scope', 'overall',
                                          'source', 'qualifying', 'sprint', 1, 'endurance', 1),
         'fastest_lap', jsonb_build_object('enabled', true, 'per', 'round', 'top_x', 999,
                                           'sprint', 1, 'endurance', 1),
         'sublime_finesse', jsonb_build_object('enabled', true, 'per', v.per, 'max_incidents', 3,
                                               'requires_classified', true, 'sprint', 1, 'endurance', 1),
         'lap_led', jsonb_build_object('enabled', true, 'per', v.per, 'sprint', 1, 'endurance', 1),
         'naked_aggression', jsonb_build_object('enabled', true, 'per', v.per, 'sprint', 1, 'endurance', 1)
       ))
  from (values ('ATC9', 'round'), ('ATC10', 'race'), ('ATC11', 'race')) v(name, per)
 where r.name = v.name;
