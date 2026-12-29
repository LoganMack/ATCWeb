-- Undoes 20261230120000_spotter_guide_seasons.sql: three liveries per season again, only active liveries
-- pictured, four cars, and no spotter_season_drivers.
--
-- Revert the site code first. Liveries for the [Legacy] Audi lose their car, because the old check refuses it; a
-- season that already holds more than three liveries keeps them.

drop view public.spotter_season_drivers;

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
  select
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
  where l.is_active and l.car_name is not null and not coalesce(s.hide_name, false)
) w
where w.car_number is not null;

create or replace function private.liveries_before_write() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_folder text := new.profile_id::text || '/' || new.id::text || '/';
  v_count integer;
begin
  if tg_op = 'INSERT' then
    select p.driver_id into new.driver_id from public.profiles p where p.id = new.profile_id;
  end if;

  if tg_op = 'INSERT' or new.season_id is distinct from old.season_id then
    -- Two uploads from one account take turns, so neither sees a stale count.
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || new.profile_id::text, 0));
    select count(*) into v_count
    from public.liveries l
    where l.profile_id = new.profile_id and l.season_id = new.season_id and l.id <> new.id;
    if v_count >= 3 then
      raise exception 'LIMIT_REACHED: a season holds at most 3 liveries' using errcode = 'P0001';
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
  'Sets driver_id, enforces 3 liveries per season, clears is_active on a season move and checks stored files.';

update public.liveries set car_name = null where car_name = '[Legacy] Audi RS3 LMS TCR';
alter table public.liveries drop constraint liveries_car_name_check;
alter table public.liveries add constraint liveries_car_name_check check (car_name in (
  'Hyundai Veloster N TCR', 'Hyundai Elantra N TCR', 'Honda Civic Type R TCR', 'Audi RS3 LMS Gen2 TCR'
));
