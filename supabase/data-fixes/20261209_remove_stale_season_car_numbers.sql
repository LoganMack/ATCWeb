-- Remove saved per-season car numbers for finished seasons the driver never raced (intent
-- 261209-driver-edit-season-leade; FR2.4, NFR3; rule BR2.5 a).
--
-- What was wrong: Admin > Drivers used to list every season, so drivers were given numbers
-- (driver_season_car_numbers rows) in seasons they never took part in. Those rows still hold the number in
-- that season, so nobody else can be given it there. Since this change every reader ignores such a row
-- (BR2.2), so the site is already correct; this file only tidies the rows away.
--
-- A row is deleted only when all of these hold:
--   - its season is not the current season (the championship season marked current, else the newest
--     championship season, the same choice as the homepage Standings card), and not marked current either;
--   - the driver has no result at all in any round attached to that season: no scored row and no raw
--     uploaded row, exhibition and test rounds included, so a real participant never looks absent;
--   - every round of the season is linked to it: no round still carries the season's name as its free-text
--     season_label without a season_id (an orphan whose results could belong to the driver).
--
-- Safe to re-run: it deletes whatever is stale when it runs and nothing else; a second run finds nothing.
-- Run the SELECT first and check the list, then run the DELETE. Apply by hand (README.md); CI never runs it.

-- 1. What would be deleted -------------------------------------------------------------------------------
with current_season as (
  select s.id from public.seasons s
  where s.name ~* '^\s*ATC[0-9]+\s*$'
  order by s.is_current desc, s.number desc
  limit 1
),
stale as (
  select o.driver_id, o.season_id, o.car_number
  from public.driver_season_car_numbers o
  join public.seasons s on s.id = o.season_id
  join public.drivers d on d.id = o.driver_id
  where not s.is_current
    and o.season_id not in (select id from current_season)
    and not exists (
      select 1 from public.race_score_results r
      left join public.curated_rounds cr on cr.subsession_id = r.subsession_id
      where r.driver_id = o.driver_id and (r.season_id = o.season_id or cr.season_id = o.season_id)
    )
    and not exists (
      select 1 from public.curated_race_results rr
      join public.curated_rounds cr on cr.subsession_id = rr.subsession_id
      where cr.season_id = o.season_id and d.iracing_cust_id is not null and rr.cust_id = d.iracing_cust_id
    )
    and not exists (
      select 1 from public.curated_rounds cr
      where cr.season_id is null and lower(btrim(cr.season_label)) = lower(btrim(s.name))
    )
)
select s.name as season, d.name as driver, st.car_number
from stale st
join public.seasons s on s.id = st.season_id
join public.drivers d on d.id = st.driver_id
order by s.number, st.car_number;

-- 2. Delete them (the same conditions) -------------------------------------------------------------------
with current_season as (
  select s.id from public.seasons s
  where s.name ~* '^\s*ATC[0-9]+\s*$'
  order by s.is_current desc, s.number desc
  limit 1
)
delete from public.driver_season_car_numbers o
using public.seasons s, public.drivers d
where s.id = o.season_id
  and d.id = o.driver_id
  and not s.is_current
  and o.season_id not in (select id from current_season)
  and not exists (
    select 1 from public.race_score_results r
    left join public.curated_rounds cr on cr.subsession_id = r.subsession_id
    where r.driver_id = o.driver_id and (r.season_id = o.season_id or cr.season_id = o.season_id)
  )
  and not exists (
    select 1 from public.curated_race_results rr
    join public.curated_rounds cr on cr.subsession_id = rr.subsession_id
    where cr.season_id = o.season_id and d.iracing_cust_id is not null and rr.cust_id = d.iracing_cust_id
  )
  and not exists (
    select 1 from public.curated_rounds cr
    where cr.season_id is null and lower(btrim(cr.season_label)) = lower(btrim(s.name))
  );
