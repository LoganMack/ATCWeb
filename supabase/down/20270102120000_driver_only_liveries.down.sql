-- Undoes 20270102120000_driver_only_liveries.sql: every livery belongs to an account again.
--
-- Revert the site code first. It stops, changing nothing, while any livery is kept for a driver without an account or
-- has its files in a driver's folder: the older code cannot find those files. An Admin deletes them on the drivers'
-- pages (or their files are moved) before this runs.

do $$
begin
  if exists (select 1 from public.liveries where profile_id is distinct from folder) then
    raise exception 'liveries uploaded for drivers without an account still exist; delete or move them first';
  end if;
end $$;

create or replace function public.spotter_render_jobs()
  returns table (livery_id uuid, file_path text, car_name text, car_number text, fingerprint text)
  language sql stable security definer
  set search_path = ''
  as $$
  select w.livery_id, w.profile_id::text || '/' || w.livery_id::text || '/base.tga.gz',
    w.car_name, w.car_number_text, w.fingerprint
  from private.spotter_wanted w
  where not exists (
    select 1 from public.spotter_renders r
    where r.livery_id = w.livery_id and r.fingerprint = w.fingerprint
  )
  order by w.livery_id;
$$;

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
  select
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
) w
where w.car_number is not null;

drop policy "owner use liveries handed over" on storage.objects;

alter policy "admin replace liveries" on storage.objects
  using (bucket_id = 'liveries' and (select private.is_full_admin()))
  with check (
    bucket_id = 'liveries'
    and (select private.is_full_admin())
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) in ('base.tga.gz', 'spec.mip.gz', 'thumb', 'preview')
    and exists (
      select 1 from public.profiles p
      where p.id::text = (storage.foldername(name))[1] and p.driver_id is not null
    )
  );

alter policy "admin upload liveries" on storage.objects
  with check (
    bucket_id = 'liveries'
    and (select private.is_full_admin())
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) in ('base.tga.gz', 'spec.mip.gz', 'thumb', 'preview')
    and exists (
      select 1 from public.profiles p
      where p.id::text = (storage.foldername(name))[1] and p.driver_id is not null
    )
  );

alter policy liveries_admin_insert on public.liveries
  with check (
    (select private.is_full_admin())
    and exists (select 1 from public.profiles p where p.id = profile_id and p.driver_id is not null)
  );

drop trigger drop_driver_only_liveries on public.drivers;
drop function private.drop_driver_only_liveries();
drop trigger liveries_claim_on_link on public.profiles;
drop trigger liveries_claim_on_insert on public.profiles;
drop function private.liveries_claim();

create or replace function public.set_my_livery_active(p_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_owner uuid;
  v_season uuid;
begin
  select l.profile_id into v_owner
  from public.liveries l
  where l.id = p_id and (l.profile_id = auth.uid() or private.is_full_admin());
  if v_owner is not null then
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || v_owner::text, 0));
    select l.season_id into v_season from public.liveries l where l.id = p_id;
  end if;
  if v_season is null then
    raise exception 'NOT_OWNER: this is not your livery' using errcode = 'P0001';
  end if;
  update public.liveries l set is_active = false
  where l.profile_id = v_owner and l.season_id = v_season and l.is_active and l.id <> p_id;
  update public.liveries l set is_active = true where l.id = p_id and not l.is_active;
end;
$$;

create or replace function private.liveries_promote_newest() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('liveries:' || old.profile_id::text, 0));
  update public.liveries l set is_active = true
  where l.id = (
      select n.id from public.liveries n
      where n.profile_id = old.profile_id and n.season_id = old.season_id
      order by n.created_at desc, n.id
      limit 1
    )
    and not exists (
      select 1 from public.liveries a
      where a.profile_id = old.profile_id and a.season_id = old.season_id and a.is_active
    );
  return null;
end;
$$;

create or replace function private.liveries_before_write() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_folder text := new.profile_id::text || '/' || new.id::text || '/';
  v_count integer;
  v_has_active boolean;
begin
  if tg_op = 'INSERT' then
    select p.driver_id into new.driver_id from public.profiles p where p.id = new.profile_id;
  end if;

  if tg_op = 'INSERT' or new.season_id is distinct from old.season_id then
    -- The statement's lock is the caller's; this one is the owner's, for changes made on their behalf.
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || new.profile_id::text, 0));
    select count(*), coalesce(bool_or(l.is_active), false) into v_count, v_has_active
    from public.liveries l
    where l.profile_id = new.profile_id and l.season_id = new.season_id and l.id <> new.id;
    if v_count >= 4 then
      raise exception 'LIMIT_REACHED: a season holds at most 4 liveries' using errcode = 'P0001';
    end if;
    new.is_active := not v_has_active;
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
  'Sets driver_id, enforces four liveries per season, sets an arriving livery''s active mark and checks stored files.';

revoke insert (driver_id) on table public.liveries from authenticated;
drop index public.liveries_one_active_per_driver_season;
alter table public.liveries drop constraint liveries_owner_check;
alter table public.liveries alter column profile_id set not null;
comment on column public.liveries.profile_id is null;
alter table public.liveries drop column folder;
