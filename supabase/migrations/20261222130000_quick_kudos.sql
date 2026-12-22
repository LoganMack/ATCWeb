-- One-click kudos from the results table, with details added later (lap-chart-results owner feedback,
-- 2026-12-22).
--
-- Why: a signed-in member can now give a driver kudos with one click on that driver's row. A quick kudos
-- names the session and the cars only (the driver given kudos, plus the giver's own car when they raced in
-- the round); the giver can add the lap, turn, note and clip afterwards. A kudos the giver was one of the
-- cars in must not count towards the giver's own profile total, so each car link now records whether it is
-- the giver's car.
--
-- What:
--   * public.kudos.lap and public.kudos.turn may be null (a quick kudos has neither). Their checks already
--     pass a null.
--   * public.kudos_drivers.is_giver: true on the link for the author's own linked driver. Existing rows are
--     filled from each author's current link, so profile totals are right from the start.
--   * public.submit_kudos(...) (the full Share Kudos form) is unchanged except that it now sets is_giver.
--   * public.give_quick_kudos(p_subsession_id, p_session, p_driver_id): a definer that signed-in callers use
--     to give one driver kudos for one session. It refuses the caller's own driver and a driver who did not
--     race in the round, and returns the existing kudos when the caller already gave this driver kudos in
--     this session (one per driver per session).
--   * public.update_kudos_details(...): a definer that lets the author fill in a kudos (session, lap, turn,
--     note, clip and cars), with the same checks as submit_kudos. Only the author may call it.
--
-- Why in the database: who may give or edit a kudos, and what a kudos may hold, are business rules (team
-- rule), so the functions decide them whatever the page sends. Undo still goes through the existing
-- "author or admin delete kudos" policy.
--
-- Expand only: the code on main keeps working while this applies (it always sends a lap and a turn, and
-- never reads is_giver).
--
-- Undo: supabase/down/20261222130000_quick_kudos.down.sql.

alter table public.kudos alter column lap drop not null;
alter table public.kudos alter column turn drop not null;

alter table public.kudos_drivers add column is_giver boolean not null default false;

comment on column public.kudos_drivers.is_giver is
  'True when this car is the kudos author''s own linked driver. Such a kudos is not counted on that driver''s profile.';

update public.kudos_drivers kd
set is_giver = true
from public.kudos k
join public.profiles p on p.id = k.author_id
where kd.kudos_id = k.id
  and p.driver_id is not null
  and kd.driver_id = p.driver_id;

-- The full Share Kudos form: the body is the one 20261024120000 created, plus is_giver.
create or replace function public.submit_kudos(p_subsession_id bigint, p_session text, p_lap integer,
  p_turn text, p_description text, p_clip_url text, p_driver_ids uuid[]) returns uuid
  language plpgsql security definer
  set search_path = 'public'
  as $_$
declare
  v_id uuid;
  v_uid uuid := auth.uid();
  v_name text;
  v_own_driver uuid;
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
  select coalesce(d.name, p.display_name), p.driver_id into v_name, v_own_driver
  from auth.users u left join profiles p on p.id = u.id left join drivers d on d.id = p.driver_id
  where u.id = v_uid;

  insert into kudos (subsession_id, session, lap, turn, description, clip_url, author_id, author_name)
  values (p_subsession_id, p_session, p_lap, btrim(p_turn), nullif(btrim(coalesce(p_description, '')), ''), v_clip, v_uid, v_name)
  returning id into v_id;

  -- Only cars that raced in this round (same set as the dialog's picker);
  -- anything else is dropped, and none left aborts the whole kudos.
  insert into kudos_drivers (kudos_id, driver_id, is_giver)
  select v_id, d.id, d.id is not distinct from v_own_driver from drivers d
  where d.id = any (p_driver_ids)
    and exists (select 1 from race_score_results rs where rs.subsession_id = p_subsession_id and rs.driver_id = d.id);
  if not found then raise exception 'no valid cars'; end if;

  return v_id;
end;
$_$;

create function public.give_quick_kudos(p_subsession_id bigint, p_session text, p_driver_id uuid) returns uuid
  language plpgsql security definer
  set search_path = 'public'
  as $_$
declare
  v_id uuid;
  v_uid uuid := auth.uid();
  v_name text;
  v_own_driver uuid;
begin
  if v_uid is null then raise exception 'sign in to share kudos'; end if;
  if p_session is null or p_session !~ '^(race:[0-9]+|qualifying:0|practice:0)$' then
    raise exception 'invalid session';
  end if;
  if not exists (select 1 from curated_rounds where subsession_id = p_subsession_id) then
    raise exception 'unknown round';
  end if;
  if p_session like 'race:%' and not exists (
    select 1 from race_score_results
    where subsession_id = p_subsession_id and race_number = split_part(p_session, ':', 2)::int
  ) then
    raise exception 'invalid session';
  end if;
  if p_driver_id is null or not exists (
    select 1 from race_score_results rs where rs.subsession_id = p_subsession_id and rs.driver_id = p_driver_id
  ) then
    raise exception 'no valid cars';
  end if;

  select coalesce(d.name, p.display_name), p.driver_id into v_name, v_own_driver
  from auth.users u left join profiles p on p.id = u.id left join drivers d on d.id = p.driver_id
  where u.id = v_uid;

  if p_driver_id = v_own_driver then raise exception 'cannot give yourself kudos'; end if;

  -- One per driver per session: two quick clicks (or two tabs) get the same kudos back.
  perform pg_advisory_xact_lock(hashtext('kudos:' || v_uid::text || ':' || p_subsession_id::text));
  select k.id into v_id
  from kudos k
  join kudos_drivers kd on kd.kudos_id = k.id and kd.driver_id = p_driver_id
  where k.author_id = v_uid and k.subsession_id = p_subsession_id and k.session = p_session
  order by k.created_at
  limit 1;
  if v_id is not null then return v_id; end if;

  insert into kudos (subsession_id, session, lap, turn, description, clip_url, author_id, author_name)
  values (p_subsession_id, p_session, null, null, null, null, v_uid, v_name)
  returning id into v_id;

  -- The driver given kudos, plus the giver's own car when it raced in the round.
  insert into kudos_drivers (kudos_id, driver_id, is_giver)
  select v_id, d.id, d.id is not distinct from v_own_driver from drivers d
  where d.id = p_driver_id
     or (d.id = v_own_driver
         and exists (select 1 from race_score_results rs where rs.subsession_id = p_subsession_id and rs.driver_id = d.id));

  return v_id;
end;
$_$;

comment on function public.give_quick_kudos(bigint, text, uuid) is
  'One-click kudos for one driver in one session of a round, from the results table. Returns the kudos id; a second call for the same driver and session returns the first kudos.';

create function public.update_kudos_details(p_kudos_id uuid, p_session text, p_lap integer, p_turn text,
  p_description text, p_clip_url text, p_driver_ids uuid[]) returns uuid
  language plpgsql security definer
  set search_path = 'public'
  as $_$
declare
  v_uid uuid := auth.uid();
  v_subsession_id bigint;
  v_own_driver uuid;
  v_clip text := nullif(btrim(coalesce(p_clip_url, '')), '');
begin
  if v_uid is null then raise exception 'sign in to share kudos'; end if;
  select k.subsession_id into v_subsession_id from kudos k where k.id = p_kudos_id and k.author_id = v_uid
  for update;
  if not found then raise exception 'not your kudos'; end if;

  if p_session is null or p_session !~ '^(race:[0-9]+|qualifying:0|practice:0)$' then
    raise exception 'invalid session';
  end if;
  if p_lap is null or p_lap < 0 or p_lap > 10000 then raise exception 'invalid lap'; end if;
  if coalesce(btrim(p_turn), '') = '' or length(p_turn) > 80 then raise exception 'invalid turn'; end if;
  if p_description is not null and length(p_description) > 2000 then raise exception 'description too long'; end if;
  if v_clip is not null and (length(v_clip) > 500 or v_clip !~* '^https?://\S+$') then
    raise exception 'invalid clip link';
  end if;
  if p_driver_ids is null or cardinality(p_driver_ids) = 0 or cardinality(p_driver_ids) > 100 then
    raise exception 'at least one car is required';
  end if;
  if p_session like 'race:%' and not exists (
    select 1 from race_score_results
    where subsession_id = v_subsession_id and race_number = split_part(p_session, ':', 2)::int
  ) then
    raise exception 'invalid session';
  end if;
  if not exists (
    select 1 from race_score_results rs where rs.subsession_id = v_subsession_id and rs.driver_id = any (p_driver_ids)
  ) then
    raise exception 'no valid cars';
  end if;

  select p.driver_id into v_own_driver from profiles p where p.id = v_uid;

  update kudos
  set session = p_session,
      lap = p_lap,
      turn = btrim(p_turn),
      description = nullif(btrim(coalesce(p_description, '')), ''),
      clip_url = v_clip
  where id = p_kudos_id;

  delete from kudos_drivers kd where kd.kudos_id = p_kudos_id;
  insert into kudos_drivers (kudos_id, driver_id, is_giver)
  select p_kudos_id, d.id, d.id is not distinct from v_own_driver from drivers d
  where d.id = any (p_driver_ids)
    and exists (select 1 from race_score_results rs where rs.subsession_id = v_subsession_id and rs.driver_id = d.id);

  return p_kudos_id;
end;
$_$;

comment on function public.update_kudos_details(uuid, text, integer, text, text, text, uuid[]) is
  'Fills in the author''s own kudos (session, lap, turn, note, clip and cars) with the same checks as submit_kudos.';

revoke all on function public.give_quick_kudos(bigint, text, uuid) from public, anon;
grant execute on function public.give_quick_kudos(bigint, text, uuid) to authenticated, service_role;
revoke all on function public.update_kudos_details(uuid, text, integer, text, text, text, uuid[]) from public, anon;
grant execute on function public.update_kudos_details(uuid, text, integer, text, text, text, uuid[]) to authenticated, service_role;
