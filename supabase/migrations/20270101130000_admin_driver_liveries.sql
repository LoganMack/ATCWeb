-- Full Admins manage a driver's liveries from the driver's admin page.
--
-- What: a full Admin (not Staff) can do for any account linked to a driver what its owner can do on My Profile:
--   * upload, change and delete rows in public.liveries (new policies liveries_admin_insert, _update and _delete, and
--     the profile_id column on insert, so a row can be filed under the driver's account);
--   * put, replace and delete the files in that account's folder of the liveries bucket (three storage policies;
--     reading them was already allowed);
--   * public.set_my_livery_active(id) for that livery.
--
-- Why in the database: who may write a livery is an access rule. The owner's policies are unchanged, so an account
-- still writes only its own rows and folder. private.liveries_before_write() still sets the driver, holds a season
-- to four and checks the files, whoever uploads.
--
-- Expand only: nothing the code on main uses changes. Undo with
-- supabase/down/20270101130000_admin_driver_liveries.down.sql.

grant insert (profile_id) on table public.liveries to authenticated;

create policy liveries_admin_insert on public.liveries
  for insert to authenticated
  with check (
    (select private.is_full_admin())
    and exists (select 1 from public.profiles p where p.id = profile_id and p.driver_id is not null)
  );

create policy liveries_admin_update on public.liveries
  for update to authenticated
  using ((select private.is_full_admin()))
  with check ((select private.is_full_admin()));

create policy liveries_admin_delete on public.liveries
  for delete to authenticated
  using ((select private.is_full_admin()));

create policy "admin upload liveries" on storage.objects
  for insert to authenticated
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

create policy "admin replace liveries" on storage.objects
  for update to authenticated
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

create policy "admin delete liveries" on storage.objects
  for delete to authenticated
  using (bucket_id = 'liveries' and (select private.is_full_admin()));

-- As in 20270101120000_livery_names_and_limit.sql, except that the livery's account is read first, and a full Admin
-- may act for it. A livery never changes account, so reading it before the lock is safe; its season is read after.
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

comment on function public.set_my_livery_active(uuid) is
  'Makes livery p_id the active one of its account''s season, for its owner or a full Admin.';
