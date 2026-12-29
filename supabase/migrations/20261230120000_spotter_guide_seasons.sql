-- Spotter Guide seasons, and one livery per car per season.
--
-- What:
--   * liveries may also be for the [Legacy] Audi RS3 LMS TCR, the Audi raced from ATC1 to ATC17;
--   * private.liveries_before_write() allows one livery per car in each season, in place of three liveries per
--     season. The refusal keeps its code, LIMIT_REACHED;
--   * private.spotter_wanted takes the active livery of a season, or the newest one when none is active, so an
--     uploaded livery reaches the guide without a second step;
--   * public.spotter_season_drivers, who raced in each season, with their last car and class of that season.
--
-- Why in the database: the limit is a business rule, so it holds whatever the page sends. The view gives away
-- nothing new: every race's drivers, cars and classes are already public. Names are not in it.
--
-- Expand only: the code on main keeps working. Its uploads always name a car, and its own three-per-season check
-- only refuses earlier. Undo with supabase/down/20261230120000_spotter_guide_seasons.down.sql.

-- 1. The fifth car.
alter table public.liveries drop constraint liveries_car_name_check;
alter table public.liveries add constraint liveries_car_name_check check (car_name in (
  'Hyundai Veloster N TCR', 'Hyundai Elantra N TCR', 'Honda Civic Type R TCR', 'Audi RS3 LMS Gen2 TCR',
  '[Legacy] Audi RS3 LMS TCR'
));

-- 2. One livery per car and season. Only the limit differs from 20261106120000_liveries.sql.
create or replace function private.liveries_before_write() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_folder text := new.profile_id::text || '/' || new.id::text || '/';
begin
  if tg_op = 'INSERT' then
    select p.driver_id into new.driver_id from public.profiles p where p.id = new.profile_id;
  end if;

  if tg_op = 'INSERT' or new.season_id is distinct from old.season_id or new.car_name is distinct from old.car_name then
    -- Two uploads from one account take turns, so neither misses the other's row.
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || new.profile_id::text, 0));
    if exists (
      select 1 from public.liveries l
      where l.profile_id = new.profile_id
        and l.season_id = new.season_id
        and l.car_name is not distinct from new.car_name
        and l.id <> new.id
    ) then
      raise exception 'LIMIT_REACHED: a season holds one livery per car' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.season_id is distinct from old.season_id then
    new.is_active := false;
  end if;

  if tg_op = 'INSERT' and (
    select count(*) from storage.objects o
    where o.bucket_id = 'liveries'
      and o.name in (v_folder || 'base.tga.gz', v_folder || 'thumb', v_folder || 'preview')
  ) < 3 then
    raise exception 'FILES_MISSING: upload the livery files first' using errcode = 'P0001';
  end if;

  if new.mip_name is not null
    and (tg_op = 'INSERT' or new.mip_name is distinct from old.mip_name or new.mip_size is distinct from old.mip_size)
    and not exists (
      select 1 from storage.objects o where o.bucket_id = 'liveries' and o.name = v_folder || 'spec.mip.gz'
    ) then
    raise exception 'FILES_MISSING: upload the spec map first' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

comment on function private.liveries_before_write() is
  'Sets driver_id, enforces one livery per car and season, clears is_active on a season move and checks stored files.';

-- 3. The livery each driver is pictured in: one per season.
create or replace view private.spotter_wanted as
select
  w.livery_id,
  w.profile_id,
  w.driver_id,
  w.season_id,
  w.car_name,
  w.car_number,
  md5(w.livery_id::text || '|' || w.car_name || '|' || w.car_number::text) as fingerprint
from (
  select distinct on (l.driver_id, l.season_id)
    l.id as livery_id,
    l.profile_id,
    l.driver_id,
    l.season_id,
    l.car_name,
    coalesce(n.car_number, d.car_number) as car_number
  from public.liveries l
  join public.profiles p on p.id = l.profile_id and p.driver_id = l.driver_id
  join public.drivers d on d.id = l.driver_id and not d.is_ai
  left join public.driver_season_car_numbers n on n.driver_id = l.driver_id and n.season_id = l.season_id
  left join public.account_settings s on s.profile_id = l.profile_id
  where l.car_name is not null and not coalesce(s.hide_name, false)
  order by l.driver_id, l.season_id, l.is_active desc, l.created_at desc, l.id
) w
where w.car_number is not null;

-- 4. Who a past season lists. A driver the last round didn't score has no class here.
create view public.spotter_season_drivers with (security_invoker = false, security_barrier = true) as
select distinct on (c.season_id, d.id) c.season_id, d.id as driver_id, r.car_name, k.name as class_name
from public.curated_race_results r
join public.curated_rounds c on c.subsession_id = r.subsession_id
join public.drivers d on d.iracing_cust_id = r.cust_id
left join public.round_driver_stats s on s.subsession_id = r.subsession_id and s.driver_id = d.id
left join public.driver_classes k on k.id = s.class_id
where not d.is_ai and c.season_id is not null
order by c.season_id, d.id, c.start_time desc, r.race_number desc;

comment on view public.spotter_season_drivers is
  'Each driver who raced in a season, with the last car and class they raced in it (Spotter Guide).';

revoke all on table public.spotter_season_drivers from public, anon, authenticated, service_role;
grant select on table public.spotter_season_drivers to anon, authenticated;
