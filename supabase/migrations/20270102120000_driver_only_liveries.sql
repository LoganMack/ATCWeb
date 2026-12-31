-- Full Admins keep liveries for drivers who have no account yet.
--
-- What:
--   * public.liveries.profile_id may be null: the livery then belongs to its driver_id, and only full Admins write it;
--   * liveries.folder, the storage folder its files are in: the account's id, or the driver's for a livery uploaded
--     before there was an account. It never changes, so handing a livery over moves no files;
--   * private.liveries_claim(), on public.profiles: linking an account to a driver gives it that driver's liveries;
--   * the limit of four, the single active livery and the file checks count per account, or per driver without one;
--   * storage policies: a full Admin may use a driver's folder, and an account the files of a livery handed to it;
--   * private.drop_driver_only_liveries(), on public.drivers: a deleted driver takes such liveries with them;
--   * the Spotter Guide pictures them (private.spotter_wanted, public.spotter_render_jobs()).
--
-- Why in the database: accounts are linked in several places (sign-up, an approved request, an Admin), and who may
-- read and write a livery is an access rule, so one trigger and the policies decide it whichever way it happens.
--
-- An account that already holds liveries keeps them all when more are handed over, even past four in a season (as for
-- seasons from before the limit), and its own active livery stays the active one.
--
-- Expand only: the code on main always names an account, and its rows get that account's folder. Undo with
-- supabase/down/20270102120000_driver_only_liveries.down.sql.

-- 1. The columns.
alter table public.liveries add column folder uuid;
-- Filling it in is not a change to the livery, so updated_at stays.
alter table public.liveries disable trigger user;
update public.liveries set folder = profile_id;
alter table public.liveries enable trigger user;
alter table public.liveries alter column folder set not null;
alter table public.liveries alter column profile_id drop not null;
alter table public.liveries add constraint liveries_owner_check check (profile_id is not null or driver_id is not null);

comment on column public.liveries.folder is
  'The first part of its files'' paths: the account''s id, or the driver''s when uploaded before there was one.';
comment on column public.liveries.profile_id is
  'The account it belongs to, or null while its driver has none; linking one fills it in (private.liveries_claim).';

create unique index liveries_one_active_per_driver_season on public.liveries (driver_id, season_id)
  where is_active and profile_id is null;

grant insert (driver_id) on table public.liveries to authenticated;

-- 2. The write rules, as in 20270101120000_livery_names_and_limit.sql but per account or driver.
create or replace function private.liveries_before_write() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_owner uuid;
  v_folder text;
  v_count integer;
  v_has_active boolean;
begin
  if tg_op = 'INSERT' then
    -- The files are already in this folder, and stay there when the livery changes hands.
    new.folder := coalesce(new.profile_id, new.driver_id);
    if new.profile_id is not null then
      select p.driver_id into new.driver_id from public.profiles p where p.id = new.profile_id;
    else
      -- An account linked while the files were uploading gets the livery at once.
      perform pg_advisory_xact_lock(hashtextextended('liveries:' || new.driver_id::text, 0));
      select p.id into new.profile_id from public.profiles p
      where p.driver_id = new.driver_id order by p.created_at, p.id limit 1;
    end if;
  end if;
  v_owner := coalesce(new.profile_id, new.driver_id);
  v_folder := new.folder::text || '/' || new.id::text || '/';

  if tg_op = 'INSERT' or new.season_id is distinct from old.season_id then
    -- The statement's lock is the caller's; this one is the owner's, for changes made on their behalf.
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || v_owner::text, 0));
    select count(*), coalesce(bool_or(l.is_active), false) into v_count, v_has_active
    from public.liveries l
    where coalesce(l.profile_id, l.driver_id) = v_owner and l.season_id = new.season_id and l.id <> new.id;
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
  'Sets driver_id and folder, enforces four liveries per season, sets an arriving livery''s active mark and checks stored files.';

create or replace function private.liveries_promote_newest() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_owner uuid := coalesce(old.profile_id, old.driver_id);
begin
  perform pg_advisory_xact_lock(hashtextextended('liveries:' || v_owner::text, 0));
  update public.liveries l set is_active = true
  where l.id = (
      select n.id from public.liveries n
      where coalesce(n.profile_id, n.driver_id) = v_owner and n.season_id = old.season_id
      order by n.created_at desc, n.id
      limit 1
    )
    and not exists (
      select 1 from public.liveries a
      where coalesce(a.profile_id, a.driver_id) = v_owner and a.season_id = old.season_id and a.is_active
    );
  return null;
end;
$$;

-- 3. Set active, as in 20270101130000_admin_driver_liveries.sql but per account or driver.
create or replace function public.set_my_livery_active(p_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_owner uuid;
  v_season uuid;
begin
  select coalesce(l.profile_id, l.driver_id) into v_owner
  from public.liveries l
  where l.id = p_id and (l.profile_id = auth.uid() or private.is_full_admin());
  if v_owner is not null then
    perform pg_advisory_xact_lock(hashtextextended('liveries:' || v_owner::text, 0));
    -- Read again: it may have been handed to an account in between.
    select coalesce(l.profile_id, l.driver_id), l.season_id into v_owner, v_season
    from public.liveries l where l.id = p_id;
  end if;
  if v_season is null then
    raise exception 'NOT_OWNER: this is not your livery' using errcode = 'P0001';
  end if;
  update public.liveries l set is_active = false
  where coalesce(l.profile_id, l.driver_id) = v_owner and l.season_id = v_season and l.is_active and l.id <> p_id;
  update public.liveries l set is_active = true where l.id = p_id and not l.is_active;
end;
$$;

-- 4. Handing over.
create function private.liveries_claim() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('liveries:' || new.driver_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('liveries:' || new.id::text, 0));
  update public.liveries l
  set profile_id = new.id,
    is_active = l.is_active and not exists (
      select 1 from public.liveries a
      where a.profile_id = new.id and a.season_id = l.season_id and a.is_active
    )
  where l.profile_id is null and l.driver_id = new.driver_id;
  return null;
end;
$$;

comment on function private.liveries_claim() is
  'Gives a newly linked account the liveries Admins kept for its driver.';

revoke all on function private.liveries_claim() from public, anon, authenticated;

create trigger liveries_claim_on_insert
  after insert on public.profiles
  for each row when (new.driver_id is not null)
  execute function private.liveries_claim();

create trigger liveries_claim_on_link
  after update on public.profiles
  for each row when (new.driver_id is not null and new.driver_id is distinct from old.driver_id)
  execute function private.liveries_claim();

-- 5. Without its driver such a livery would belong to nobody. The site deletes the files.
create function private.drop_driver_only_liveries() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  delete from public.liveries l where l.driver_id = old.id and l.profile_id is null;
  return old;
end;
$$;

comment on function private.drop_driver_only_liveries() is
  'Deletes the liveries kept for a driver without an account when the driver is deleted.';

revoke all on function private.drop_driver_only_liveries() from public, anon, authenticated;

create trigger drop_driver_only_liveries
  before delete on public.drivers
  for each row execute function private.drop_driver_only_liveries();

-- 6. Who may write. The owner's own policies are unchanged.
alter policy liveries_admin_insert on public.liveries
  with check (
    (select private.is_full_admin())
    and case
      when profile_id is not null
        then exists (select 1 from public.profiles p where p.id = profile_id and p.driver_id is not null)
      else exists (select 1 from public.drivers d where d.id = driver_id and not d.is_ai)
    end
  );

alter policy "admin upload liveries" on storage.objects
  with check (
    bucket_id = 'liveries'
    and (select private.is_full_admin())
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) in ('base.tga.gz', 'spec.mip.gz', 'thumb', 'preview')
    and (
      exists (
        select 1 from public.profiles p
        where p.id::text = (storage.foldername(objects.name))[1] and p.driver_id is not null
      )
      or exists (
        select 1 from public.drivers d where d.id::text = (storage.foldername(objects.name))[1] and not d.is_ai
      )
    )
  );

alter policy "admin replace liveries" on storage.objects
  using (bucket_id = 'liveries' and (select private.is_full_admin()))
  with check (
    bucket_id = 'liveries'
    and (select private.is_full_admin())
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) in ('base.tga.gz', 'spec.mip.gz', 'thumb', 'preview')
    and (
      exists (
        select 1 from public.profiles p
        where p.id::text = (storage.foldername(objects.name))[1] and p.driver_id is not null
      )
      or exists (
        select 1 from public.drivers d where d.id::text = (storage.foldername(objects.name))[1] and not d.is_ai
      )
    )
  );

-- objects.name in full: public.liveries has a name column too.
create policy "owner use liveries handed over" on storage.objects
  for all to authenticated
  using (
    bucket_id = 'liveries'
    and exists (
      select 1 from public.liveries l
      where l.id::text = (storage.foldername(objects.name))[2]
        and l.folder::text = (storage.foldername(objects.name))[1]
        and l.profile_id = (select auth.uid())
    )
  )
  with check (
    bucket_id = 'liveries'
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) in ('base.tga.gz', 'spec.mip.gz', 'thumb', 'preview')
    and exists (
      select 1 from public.liveries l
      where l.id::text = (storage.foldername(objects.name))[2]
        and l.folder::text = (storage.foldername(objects.name))[1]
        and l.profile_id = (select auth.uid())
    )
  );

-- 7. The Spotter Guide. A livery without an account counts only while its driver has none, so a driver who hides
--    their name is never shown through one.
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
  left join public.profiles p on p.driver_id = l.driver_id and (l.profile_id is null or p.id = l.profile_id)
  join public.drivers d on d.id = l.driver_id and not d.is_ai
  left join public.driver_season_car_numbers n on n.driver_id = l.driver_id and n.season_id = l.season_id
  left join public.account_settings s on s.profile_id = l.profile_id
  where l.car_name is not null and (p.id is null) = (l.profile_id is null) and not coalesce(s.hide_name, false)
) w
where w.car_number is not null;

create or replace function public.spotter_render_jobs()
  returns table (livery_id uuid, file_path text, car_name text, car_number text, fingerprint text)
  language sql stable security definer
  set search_path = ''
  as $$
  select w.livery_id, l.folder::text || '/' || w.livery_id::text || '/base.tga.gz',
    w.car_name, w.car_number_text, w.fingerprint
  from private.spotter_wanted w
  join public.liveries l on l.id = w.livery_id
  where not exists (
    select 1 from public.spotter_renders r
    where r.livery_id = w.livery_id and r.fingerprint = w.fingerprint
  )
  order by w.livery_id;
$$;
