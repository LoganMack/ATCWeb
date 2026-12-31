-- Undoes 20270101120000_livery_names_and_limit.sql: one livery per car and season again, no names, accounts writing is_active
-- themselves, and one pictured livery per driver and season.
--
-- Revert the site code first. Every livery name is lost. A season that already holds two liveries for one car
-- keeps them.

drop view public.spotter_liveries_shown;

create or replace view private.spotter_wanted as
select
  w.livery_id,
  w.profile_id,
  w.driver_id,
  w.season_id,
  w.car_name,
  w.car_number,
  md5(w.livery_id::text || '|' || w.car_name || '|' || w.car_number_text) as fingerprint,
  w.car_number_text
from (
  select distinct on (l.driver_id, l.season_id)
    l.id as livery_id,
    l.profile_id,
    l.driver_id,
    l.season_id,
    l.car_name,
    coalesce(n.car_number, d.car_number) as car_number,
    coalesce(n.car_number_text, d.car_number_text) as car_number_text
  from public.liveries l
  join public.profiles p on p.id = l.profile_id and p.driver_id = l.driver_id
  join public.drivers d on d.id = l.driver_id and not d.is_ai
  left join public.driver_season_car_numbers n on n.driver_id = l.driver_id and n.season_id = l.season_id
  left join public.account_settings s on s.profile_id = l.profile_id
  where l.car_name is not null and not coalesce(s.hide_name, false)
  order by l.driver_id, l.season_id, l.is_active desc, l.created_at desc, l.id
) w
where w.car_number is not null;

create or replace view public.spotter_renders_shown with (security_invoker = false, security_barrier = true) as
select w.driver_id, w.season_id, w.car_name, w.car_number, r.image_path, w.car_number_text
from public.spotter_renders r
join private.spotter_wanted w on w.livery_id = r.livery_id and w.fingerprint = r.fingerprint;

drop function public.admin_clear_livery_name(uuid);

create or replace function public.set_my_livery_active(p_id uuid) returns void
  language plpgsql
  set search_path = ''
  as $$
declare
  v_season uuid;
begin
  select l.season_id into v_season
  from public.liveries l
  where l.id = p_id and l.profile_id = (select auth.uid());
  if v_season is null then
    raise exception 'NOT_OWNER: this is not your livery' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('liveries:' || (select auth.uid())::text, 0));
  update public.liveries l set is_active = false
  where l.profile_id = (select auth.uid()) and l.season_id = v_season and l.is_active and l.id <> p_id;
  update public.liveries l set is_active = true where l.id = p_id;
end;
$$;

grant update (is_active) on table public.liveries to authenticated;

drop trigger liveries_promote_after_move on public.liveries;
drop trigger liveries_promote_after_delete on public.liveries;
drop function private.liveries_promote_newest();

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

drop trigger liveries_take_turn on public.liveries;
drop function private.liveries_take_turn();

alter table public.liveries drop column name;
