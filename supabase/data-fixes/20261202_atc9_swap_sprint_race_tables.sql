-- ATC9 ruleset: put the two sprint-round tables on the right races.
--
-- What was wrong: 20261202_atc9_old_points_ruleset.sql gave race 1 of an ATC9 sprint round the
-- "FEATURE" table (45, 42, 39 ... 2) and race 2 the "SPRINT" table (25, 23, 21 ... 1). In ATC9
-- the order was the other way round: race 1 was the short "HEAT 1" and paid 25, 23, 21 ... 1,
-- and race 2 was the "FEATURE" and paid 45, 42, 39 ... 2. The master sheet's all_results tab
-- (the source of record at the time) confirms it on every ATC9 sprint race: 355 of 356 rows
-- match this order. ATC10 and ATC11 are the other way round (race 1 is the long race) and are
-- already right.
--
-- Past P20 a classified driver scored 1 in race 1 and 2 in race 2. classified_minimum is per
-- format, so race 1's table carries its 1s out to position 64 and classified_minimum.sprint
-- holds race 2's value (2).
--
-- It also stops the final round being dropped: the ATC9 rulebook (Sporting Code 9.0, Drop
-- Weeks) says "The final week of the season cannot be dropped". The ATC9 ruleset was copied
-- from ATC11, which allows it.
--
-- Updating the ruleset re-scores ATC9 through the scoring triggers. Safe to re-run: it sets
-- the same values each time.

update public.scoring_rulesets
   set can_drop_final_round = false,
       rules = jsonb_set(
                 jsonb_set(rules, '{base_points,sprint}',
                   '[25,23,21,19,17,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]'::jsonb),
                 '{base_points,sprint_race2}',
                 '[45,42,39,36,33,30,28,26,24,22,20,18,16,14,12,10,8,6,4,2]'::jsonb)
 where name = 'ATC9';
