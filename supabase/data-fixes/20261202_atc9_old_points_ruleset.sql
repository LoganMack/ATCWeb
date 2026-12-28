-- ATC9 ruleset from the old points system.
--
-- What was wrong: season ATC9 (14 rounds, Sep to Dec 2023) scores with the "ATC 17-18" ruleset
-- (200/100-point tables, class podium points, class pole and Sublime Finesse bonuses). It
-- actually ran under the older system recorded in the master sheet, tab `oldPtSystem`, column
-- block "S9 POINT SYSTEM" (BV:CD). ATC10 and ATC11 were corrected the same way in
-- 20261202_atc10_atc11_old_points_rulesets.sql.
--
-- How the sheet maps onto a ruleset:
--   * "ALPHA" is the single race of an endurance round: 70, 66, 62 ... 3 (P1-20)
--                                                                   -> base_points.endurance
--   * "FEATURE" is race 1 of a sprint round: 45, 42, 39 ... 2      -> base_points.sprint
--   * "SPRINT" is race 2 of a sprint round: 25, 23, 21 ... 1       -> base_points.sprint_race2
--   * the "50% LAPS" value (3 / 2 / 1) is what a classified driver past P20 scores
--                                                                   -> classified_minimum
--   * the sheet lists no bonuses or class podium points for this season, so all are off.
--
-- classified_minimum is per format, not per race, but the Feature and Sprint values differ
-- (2 and 1). So the Sprint table carries its "1 past P20" explicitly out to position 64, and
-- classified_minimum.sprint holds the Feature value (2).
--
-- Every other setting is copied from the "ATC11" ruleset, the same as ATC10. Assigning the
-- season re-scores its rounds through the scoring triggers, so ATC9 standings change when
-- step 2 runs.
--
-- Safe to re-run: step 1 inserts only when missing, step 2 only updates a season still on
-- another ruleset.

begin;

-- 1. ATC9: a copy of ATC11 with ATC9's tables.
insert into public.scoring_rulesets (name, rules, is_default, can_drop_final_round)
select 'ATC9',
       (src.rules - 'race_overrides')
         || jsonb_build_object(
              'base_points', jsonb_build_object(
                'endurance', '[70,66,62,58,54,50,46,42,38,34,30,27,24,21,18,15,12,9,6,3]'::jsonb,
                'sprint', '[45,42,39,36,33,30,28,26,24,22,20,18,16,14,12,10,8,6,4,2]'::jsonb,
                'sprint_race2', '[25,23,21,19,17,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]'::jsonb
              ),
              'classified_minimum', '{"endurance":3,"sprint":2}'::jsonb
            ),
       false,
       src.can_drop_final_round
  from public.scoring_rulesets src
 where src.name = 'ATC11'
   and not exists (select 1 from public.scoring_rulesets where name = 'ATC9');

-- 2. Point the season at its ruleset (re-scores its rounds).
update public.seasons s
   set scoring_ruleset_id = r.id
  from public.scoring_rulesets r
 where s.name = 'ATC9'
   and r.name = 'ATC9'
   and s.scoring_ruleset_id is distinct from r.id;

commit;
