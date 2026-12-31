-- Undoes 20270101130000_admin_driver_liveries.sql: only a livery's owner writes it again.
--
-- Revert the site code first. Liveries an Admin uploaded stay, as the driver's own.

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

comment on function public.set_my_livery_active(uuid) is
  'Makes the caller''s livery p_id the active one of its season, clearing the previous one (FR5.7).';

drop policy "admin delete liveries" on storage.objects;
drop policy "admin replace liveries" on storage.objects;
drop policy "admin upload liveries" on storage.objects;

drop policy liveries_admin_delete on public.liveries;
drop policy liveries_admin_update on public.liveries;
drop policy liveries_admin_insert on public.liveries;

revoke insert (profile_id) on table public.liveries from authenticated;
