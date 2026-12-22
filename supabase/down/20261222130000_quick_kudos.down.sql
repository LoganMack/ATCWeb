-- Undoes 20261222130000_quick_kudos.sql: drops give_quick_kudos and update_kudos_details, puts back the
-- submit_kudos body 20261024120000 created (without is_giver), drops kudos_drivers.is_giver and makes
-- kudos.lap and kudos.turn required again.
--
-- Data is lost: every kudos without a lap or turn (the quick kudos nobody filled in) is deleted, with its
-- cars, because the columns cannot be required while they hold nulls. Revert the site code first, so nothing
-- calls the new functions or reads is_giver.

drop function public.update_kudos_details(uuid, text, integer, text, text, text, uuid[]);
drop function public.give_quick_kudos(bigint, text, uuid);

create or replace function public.submit_kudos(p_subsession_id bigint, p_session text, p_lap integer,
  p_turn text, p_description text, p_clip_url text, p_driver_ids uuid[]) returns uuid
  language plpgsql security definer
  set search_path = 'public'
  as $_$
declare
  v_id uuid;
  v_uid uuid := auth.uid();
  v_name text;
  v_clip text := nullif(btrim(coalesce(p_clip_url, '')), '');
begin
  if v_uid is null then raise exception 'sign in to share kudos'; end if;
  if p_session is null or p_session !~ '^(race:[0-9]+|qualifying:0|practice:0)$' then
    raise exception 'invalid session';
  end if;
  if p_lap is null or p_lap < 0 then raise exception 'invalid lap'; end if;
  if coalesce(btrim(p_turn), '') = '' or length(p_turn) > 80 then raise exception 'invalid turn'; end if;
  if p_description is not null and length(p_description) > 2000 then raise exception 'description too long'; end if;
  if v_clip is not null and (length(v_clip) > 500 or v_clip !~* '^https?://\S+$') then
    raise exception 'invalid clip link';
  end if;
  if p_driver_ids is null or cardinality(p_driver_ids) = 0 or cardinality(p_driver_ids) > 100 then
    raise exception 'at least one car is required';
  end if;
  if not exists (select 1 from curated_rounds where subsession_id = p_subsession_id) then
    raise exception 'unknown round';
  end if;
  -- A race session must be one this round actually ran (race_score_results has a row
  -- per rostered driver per race), so a direct RPC call can't file 'race:99'.
  if p_session like 'race:%' and not exists (
    select 1 from race_score_results
    where subsession_id = p_subsession_id and race_number = split_part(p_session, ':', 2)::int
  ) then
    raise exception 'invalid session';
  end if;
  if p_lap > 10000 then raise exception 'invalid lap'; end if;

  -- Linked driver's name, else display name — never the email.
  select coalesce(d.name, p.display_name) into v_name
  from auth.users u left join profiles p on p.id = u.id left join drivers d on d.id = p.driver_id
  where u.id = v_uid;

  insert into kudos (subsession_id, session, lap, turn, description, clip_url, author_id, author_name)
  values (p_subsession_id, p_session, p_lap, btrim(p_turn), nullif(btrim(coalesce(p_description, '')), ''), v_clip, v_uid, v_name)
  returning id into v_id;

  -- Only cars that raced in this round (same set as the dialog's picker);
  -- anything else is dropped, and none left aborts the whole kudos.
  insert into kudos_drivers (kudos_id, driver_id)
  select v_id, d.id from drivers d
  where d.id = any (p_driver_ids)
    and exists (select 1 from race_score_results rs where rs.subsession_id = p_subsession_id and rs.driver_id = d.id);
  if not found then raise exception 'no valid cars'; end if;

  return v_id;
end;
$_$;

alter table public.kudos_drivers drop column is_giver;

delete from public.kudos where lap is null or turn is null;
alter table public.kudos alter column lap set not null;
alter table public.kudos alter column turn set not null;
