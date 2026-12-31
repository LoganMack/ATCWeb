-- Seasons whose liveries include no active one (all accounts, all seasons), found 2026-12-30.
--
-- Wrong: before 20270101120000_livery_names_and_limit.sql a season could hold liveries with none set active, and
-- moving a livery to another season cleared its mark. Now a season with liveries always has an active one.
--
-- The fix: the newest livery with a car becomes active, which is the one the Spotter Guide already shows for that
-- season. A season whose liveries all lack a car gets its newest.
--
-- Safe to run again: it only touches seasons with no active livery. Run it after the migration is live.

with picked as (
  select distinct on (l.profile_id, l.season_id) l.id
  from public.liveries l
  where not exists (
    select 1 from public.liveries a
    where a.profile_id = l.profile_id and a.season_id = l.season_id and a.is_active
  )
  order by l.profile_id, l.season_id, (l.car_name is not null) desc, l.created_at desc, l.id
)
update public.liveries l set is_active = true
from picked
where l.id = picked.id;

-- The result: no rows.
select l.profile_id, l.season_id, count(*) as liveries
from public.liveries l
group by l.profile_id, l.season_id
having not bool_or(l.is_active);
