-- Unlink two rounds from ATC9 that were not part of the season.
--
-- Rounds: VIR, 2023-09-11 (subsession 63653651, 36 drivers) and Barber, 2023-10-23
-- (subsession 64487444, a single driver who did not finish).
--
-- What was wrong: the site counts both in ATC9 standings, so ATC9 had 14 rounds instead of 12.
-- The master sheet's all_results tab (the source of record at the time) lists 12 ATC9 rounds,
-- starting with VIR on 2023-09-18, and has neither of these sessions. The VIR session's own
-- calendar event is already an exhibition with no season. The owner confirmed
-- they should leave ATC9 (2026-12-02).
--
-- Only the season link is cleared. The rounds and their results stay in the database. Clearing
-- the link re-scores ATC9 through the scoring triggers. Safe to re-run: it only touches the two
-- rounds while they are still linked to ATC9.

update public.curated_rounds cr
   set season_id = null
  from public.seasons s
 where s.id = cr.season_id
   and s.name = 'ATC9'
   and cr.subsession_id in (63653651, 64487444);
