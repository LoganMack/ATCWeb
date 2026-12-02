-- ATC10 and ATC11 rulesets from the old points system.
--
-- What was wrong: seasons ATC10 (10 rounds) and ATC11 (12 rounds) score with the "ATC 17-18"
-- ruleset (200/100-point tables, class podium points, class pole and Sublime Finesse bonuses).
-- Both seasons actually ran under the older system recorded in the master sheet, tab
-- `oldPtSystem`, columns "S11 POINT SYSTEM" (AY:BG) and "S10 POINT SYSTEM" (BI:BS).
--
-- How the sheet maps onto a ruleset:
--   * "ALPHA/SPECIAL" is the single race of an endurance round      -> base_points.endurance
--   * "FEATURE" is race 1 of a sprint round                          -> base_points.sprint
--   * "SPRINT" is race 2 of a sprint round                           -> base_points.sprint_race2
--   * the "50% LAPS" / ">30" value is what a classified driver past the table scores
--                                                                   -> classified_minimum
--   * ATC10 "SPECIAL (OKAYAMA)" is every race of the 3-race Okayama round (subsession 66716784)
--                                                                   -> race_overrides
--   * the sheet lists no bonuses or class podium points for these seasons, so all are off.
--
-- classified_minimum is per format, not per race, but ATC10's Feature and Sprint differ
-- (5 and 1). So ATC10's Sprint table carries its ">30 = 1" explicitly out to position 64, and
-- classified_minimum.sprint holds the Feature value (5).
--
-- The "ATC11" ruleset already exists (unassigned) and matches the sheet; step 1 re-asserts its
-- points so this file does not depend on that. Assigning a season re-scores its rounds through
-- the scoring triggers, so ATC10 and ATC11 standings change when step 3 runs.
--
-- Safe to re-run: step 1 sets the same values, step 2 inserts only when missing, step 3 only
-- updates a season still on another ruleset.

begin;

-- 1. ATC11: Alpha/Special 100..20, Feature 65..5, Sprint 35..5; past P30: 10 / 5 / 5.
update public.scoring_rulesets
   set rules = rules
     || jsonb_build_object(
          'base_points', jsonb_build_object(
            'endurance', '[100,94,90,86,82,78,74,70,66,62,58,56,54,52,50,48,46,44,42,40,38,36,34,32,30,28,26,24,22,20]'::jsonb,
            'sprint', '[65,61,58,55,52,49,46,43,40,37,34,32,30,28,26,24,22,20,18,16,14,13,12,11,10,9,8,7,6,5]'::jsonb,
            'sprint_race2', '[35,33,32,31,30,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,8,7,6,5]'::jsonb
          ),
          'classified_minimum', '{"endurance":10,"sprint":5}'::jsonb
        )
 where name = 'ATC11';

-- 2. ATC10: a copy of ATC11 with ATC10's tables.
--    Alpha/Special 100..20 (past P30: 10), Feature 70..15 (past P30: 5),
--    Sprint 30..1 (past P30: 1), Okayama special 33,29..1 for all three races (past P30: 1).
insert into public.scoring_rulesets (name, rules, is_default, can_drop_final_round)
select 'ATC10',
       (src.rules - 'race_overrides')
         || jsonb_build_object(
              'base_points', jsonb_build_object(
                'endurance', '[100,94,90,86,82,78,74,70,66,62,58,56,54,52,50,48,46,44,42,40,38,36,34,32,30,28,26,24,22,20]'::jsonb,
                'sprint', '[70,66,63,60,57,54,51,48,45,42,39,37,35,33,31,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15]'::jsonb,
                'sprint_race2', '[30,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]'::jsonb
              ),
              'classified_minimum', '{"endurance":10,"sprint":5}'::jsonb,
              'race_overrides', jsonb_build_object(
                'subsession_ids', '[66716784]'::jsonb,
                'base_points', jsonb_build_object(
                  '1', '[33,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1]'::jsonb,
                  '2', '[33,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1]'::jsonb,
                  '3', '[33,29,28,27,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1]'::jsonb
                ),
                'classified_minimum', '{"1":1,"2":1,"3":1}'::jsonb
              )
            ),
       false,
       src.can_drop_final_round
  from public.scoring_rulesets src
 where src.name = 'ATC11'
   and not exists (select 1 from public.scoring_rulesets where name = 'ATC10');

-- 3. Point each season at its ruleset (re-scores its rounds).
update public.seasons s
   set scoring_ruleset_id = r.id
  from public.scoring_rulesets r
 where (s.name, r.name) in (('ATC10', 'ATC10'), ('ATC11', 'ATC11'))
   and s.scoring_ruleset_id is distinct from r.id;

commit;
