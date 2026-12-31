-- Four liveries per season, livery names, one active livery, and every livery on the Spotter Guide.
--
-- What:
--   * liveries.name, an optional name the owner gives a livery (1 to 40 characters);
--   * private.liveries_before_write() allows four liveries in a season, for any cars, in place of one per car, and
--     makes an arriving livery the active one when its season has none;
--   * when the active livery is deleted or moved away, the newest one left becomes active;
--   * public.set_my_livery_active(id) runs as its owner, and accounts can no longer write is_active themselves;
--   * public.admin_clear_livery_name(id), for full Admins only;
--   * private.spotter_wanted takes every livery that can be pictured, and public.spotter_liveries_shown lists them
--     in the order the guide shows them. public.spotter_renders_shown keeps its one picture per driver and season.
--
-- Why in the database: the limit, the single active livery and who may write a name are business and access rules,
-- so they hold whatever the page sends. A name is not in a picture's fingerprint, so renaming redraws nothing.
--
-- Expand only: the code on main keeps working. It never writes is_active itself, its own one-per-car check only
-- refuses earlier, and spotter_renders_shown keeps its columns and rows. Undo with
-- supabase/down/20270101120000_livery_names_and_limit.down.sql.

-- 1. The name.
alter table public.liveries add column name text;
alter table public.liveries add constraint liveries_name_check
  check (char_length(name) between 1 and 40 and name = btrim(name, E' \t\r\n'));

comment on column public.liveries.name is 'The owner''s name for the livery, or null. Not in the picture''s fingerprint.';

grant update (name) on table public.liveries to authenticated;

-- 2. One account's changes take turns. The lock is taken before the statement locks any row: taken after, two
--    changes could each hold what the other waits for.
create function private.liveries_take_turn() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  if auth.uid() is not null then
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || auth.uid()::text, 0));
  end if;
  return null;
end;
$$;

comment on function private.liveries_take_turn() is
  'Makes one account''s livery changes take turns, before any row is locked.';

revoke all on function private.liveries_take_turn() from public, anon, authenticated;

create trigger liveries_take_turn
  before insert or update or delete on public.liveries
  for each statement execute function private.liveries_take_turn();

-- 3. Four per season, and the arriving livery's active mark. The file checks are as in
--    20261230120000_spotter_guide_seasons.sql.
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

-- 4. The active livery left its season: the newest one left takes over. An after trigger, so a statement that
--    removes the whole account's liveries finds none left and promotes nothing.
create function private.liveries_promote_newest() returns trigger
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

comment on function private.liveries_promote_newest() is
  'Makes the newest livery left in a season active when the active one is deleted or moved away.';

revoke all on function private.liveries_promote_newest() from public, anon, authenticated;

create trigger liveries_promote_after_delete
  after delete on public.liveries
  for each row when (old.is_active)
  execute function private.liveries_promote_newest();

create trigger liveries_promote_after_move
  after update on public.liveries
  for each row when (old.is_active and new.season_id is distinct from old.season_id)
  execute function private.liveries_promote_newest();

-- 5. Set active. It runs as its owner because accounts can no longer write is_active, so it checks the livery is
--    the caller's. The lock comes before the season is read: another change could move the livery in between.
create or replace function public.set_my_livery_active(p_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_owner uuid := auth.uid();
  v_season uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('liveries:' || v_owner::text, 0));
  select l.season_id into v_season
  from public.liveries l
  where l.id = p_id and l.profile_id = v_owner;
  if v_season is null then
    raise exception 'NOT_OWNER: this is not your livery' using errcode = 'P0001';
  end if;
  update public.liveries l set is_active = false
  where l.profile_id = v_owner and l.season_id = v_season and l.is_active and l.id <> p_id;
  update public.liveries l set is_active = true where l.id = p_id and not l.is_active;
end;
$$;

revoke update (is_active) on table public.liveries from authenticated;

-- 6. A full Admin can empty a name, never write one.
create function public.admin_clear_livery_name(p_id uuid) returns table (driver_id uuid, season_id uuid)
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  if not private.is_full_admin() then
    raise exception 'NOT_ALLOWED: only full admins can clear livery names' using errcode = '42501';
  end if;
  return query
    update public.liveries l set name = null where l.id = p_id
    returning l.driver_id, l.season_id;
  if not found then
    raise exception 'NOT_FOUND: no such livery' using errcode = 'P0002';
  end if;
end;
$$;

comment on function public.admin_clear_livery_name(uuid) is
  'Full admins: empties a livery''s name and returns its driver and season, for the activity log.';

revoke all on function public.admin_clear_livery_name(uuid) from public, anon;
grant execute on function public.admin_clear_livery_name(uuid) to authenticated;

-- 7. Every livery that can be pictured, not only one per driver and season. Otherwise as in
--    20261231120000_driver_number_text.sql.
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

-- 8. One picture per driver and season, as before: the active livery's, or the newest one's.
create or replace view public.spotter_renders_shown with (security_invoker = false, security_barrier = true) as
select f.driver_id, f.season_id, f.car_name, f.car_number, r.image_path, f.car_number_text
from (
  select distinct on (w.driver_id, w.season_id)
    w.livery_id, w.driver_id, w.season_id, w.car_name, w.car_number, w.fingerprint, w.car_number_text
  from private.spotter_wanted w
  join public.liveries l on l.id = w.livery_id
  order by w.driver_id, w.season_id, l.is_active desc, l.created_at desc, l.id
) f
join public.spotter_renders r on r.livery_id = f.livery_id and r.fingerprint = f.fingerprint;

-- 9. What the guide cycles through. The first is always listed, so the page knows the driver's car before its
--    picture is made; the others only once they have one.
create view public.spotter_liveries_shown with (security_invoker = false, security_barrier = true) as
select o.driver_id, o.season_id, o.position, o.name, o.car_name, o.car_number_text, o.image_path
from (
  select w.driver_id, w.season_id, l.name, w.car_name, w.car_number_text, r.image_path,
    (row_number() over (
      partition by w.driver_id, w.season_id order by l.is_active desc, l.created_at desc, l.id
    ))::integer as position
  from private.spotter_wanted w
  join public.liveries l on l.id = w.livery_id
  left join public.spotter_renders r on r.livery_id = w.livery_id and r.fingerprint = w.fingerprint
) o
where o.position = 1 or o.image_path is not null;

comment on view public.spotter_liveries_shown is
  'Each driver''s liveries of a season in the order the Spotter Guide shows them: active first, then newest.';

revoke all on table public.spotter_liveries_shown from public, anon, authenticated, service_role;
grant select on table public.spotter_liveries_shown to anon, authenticated;
