-- Undo for 20261215120000_race_position_adjustments.sql.
--
-- Removes the re-import trigger, set_race_results, apply_race_positions, the position_change type and the
-- pins table, and puts curated_race_results_shown (and round_best_laps_shown, which reads it) back exactly as
-- 20261119120000_race_incident_adjustments.sql and 20261118120000_records_text_polls.sql define them.
--
-- Every moved race goes back to the imported order: adjusted_position is cleared on every row that has one.
-- The migration refused to apply while any row held an adjusted_position of its own, so every value cleared
-- here was written by this feature. That UPDATE fires the scoring triggers, which re-score the affected
-- rounds. Export public.race_position_adjustments first if the moves matter.

-- 1. The trigger and its function
drop trigger if exists reapply_race_positions on public.curated_race_results;
drop function if exists private.reapply_race_positions();

-- 2. The write function, its type and the apply function
drop function if exists public.set_race_results(bigint, integer, jsonb, jsonb);
drop type if exists private.position_change;
drop function if exists private.apply_race_positions(bigint, integer);

-- 3. The views (a column can't be removed with create or replace)
drop view if exists public.round_best_laps_shown;
drop view if exists public.curated_race_results_shown;

-- 4. curated_race_results_shown as 20261119120000_race_incident_adjustments.sql defines it
create view public.curated_race_results_shown with (security_invoker = false, security_barrier = true) as
select
  r.subsession_id,
  r.race_number,
  case when h.name_hidden then private.hidden_cust_id(rd.id) else r.cust_id end as cust_id,
  case when h.name_hidden then 'Hidden Driver' else r.display_name end as display_name,
  r.car_name,
  r.car_class_name,
  r.finish_position,
  r.starting_position,
  r.laps_complete,
  r.laps_led,
  r.interval_ten_thousandths,
  r.average_lap_ten_thousandths,
  r.best_lap_ten_thousandths,
  r.incidents,
  r.reason_out,
  r.penalty_points,
  r.adjusted_position,
  r.created_at,
  r.updated_at,
  case when rd.id is null then null else rd.id end as roster_driver_id,
  case when a.original_incidents is distinct from r.incidents then a.original_incidents end as original_incidents
from public.curated_race_results r
left join public.drivers rd on rd.iracing_cust_id = r.cust_id
left join private.hidden_drivers h on h.driver_id = rd.id
left join public.race_incident_adjustments a
  on a.subsession_id = r.subsession_id and a.race_number = r.race_number and a.cust_id = r.cust_id;

comment on view public.curated_race_results_shown is
  'curated_race_results for pages (U4): a hidden roster driver shows as "Hidden Driver" with a stand-in cust_id. '
  'original_incidents is the imported count when an admin changed it, otherwise null.';

revoke all on table public.curated_race_results_shown from public, anon, authenticated, service_role;
grant select on table public.curated_race_results_shown to anon, authenticated, service_role;

-- 5. round_best_laps_shown as 20261118120000_records_text_polls.sql defines it
create view public.round_best_laps_shown with (security_invoker = false, security_barrier = true) as
select distinct on (r.subsession_id, s.class_id)
  r.subsession_id,
  s.class_id,
  r.best_lap_ten_thousandths,
  r.race_number,
  r.finish_position,
  r.cust_id,
  r.roster_driver_id,
  r.display_name,
  r.car_name,
  cr.track_name,
  cr.layout,
  cr.start_time
from public.curated_race_results_shown r
join public.curated_rounds cr on cr.subsession_id = r.subsession_id
left join public.race_score_results s
  on s.subsession_id = r.subsession_id
  and s.race_number = r.race_number
  and s.driver_id = r.roster_driver_id
where r.best_lap_ten_thousandths > 0
  and not exists (
    select 1 from public.round_overrides o
    where o.subsession_id = r.subsession_id and (o.is_exhibition or o.is_test)
  )
order by r.subsession_id, s.class_id, r.best_lap_ten_thousandths, r.race_number, r.finish_position;

comment on view public.round_best_laps_shown is
  'Fastest lap per round and class (class null = no scored class) from the masked race results; exhibition '
  'and test rounds and empty laps left out. Pages build track records from it.';

revoke all on table public.round_best_laps_shown from public, anon, authenticated;
grant select on table public.round_best_laps_shown to anon, authenticated;

-- 6. The pins table
drop table if exists public.race_position_adjustments;

-- 7. Every race back to the imported order (re-scored by the existing triggers)
update public.curated_race_results set adjusted_position = null where adjusted_position is not null;
