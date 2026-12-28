-- Lap chart fixtures for 20261222120000_session_lap_charts.sql (lap-chart-results BR1.1, BR1.3, BR1.7, BR1.9,
-- BR3.1; NFR7, NFR9): the table, view and function settings and grants; no direct reads or writes for anon
-- or a member; Staff saving and replacing with the version going 1 -> 2 and the old original kept linked;
-- Staff refused delete and a full Admin deleting; every BR1.3 refusal in order, including numbers that are
-- not JSON integers; the masked view per caller; the original-file path swap; the lap-charts bucket per
-- caller, with Staff deleting only files no chart points at; the cascade when a round is deleted; and a
-- Staff replace removing the old original end to end (L01-L12); and the sync server
-- adding a chart only where there is none, with unknown fields such as display_name dropped (L13).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/lap-charts-fixtures.sql
--
-- Same conventions as media-graphics-categories-fixtures.sql (supabase/checks/README.md): every assertion
-- calls lap_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each
-- case runs after `savepoint fixture` and is undone with `rollback to savepoint fixture`. Callers are
-- impersonated with request.jwt.claims and the role setting. Storage objects are written straight into
-- storage.objects, as the Storage API does under the caller's role.
--
-- Base data: drivers Lc Hidden #61 (iRacing 990100001, linked to account h, which hides the name) and
-- Lc Visible #62 (990100002, linked to account l). Accounts: a full Admin, Staff, h, l and u (no driver).
-- Round 9922001 at Lc Park with one race result for each driver.

begin;

set local client_min_messages = notice;

-- Newer Storage versions refuse a direct delete from storage.objects unless this is set; older ones ignore it.
set local storage.allow_delete_query = 'true';

create schema lap_fixture;

create function lap_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'lap chart fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- Switches to p_who ('anon' or an account id) for the rest of the transaction-local scope.
create function lap_fixture.become(p_who text) returns void
  language plpgsql as $$
begin
  if p_who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('role', 'anon', true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
end;
$$;

create function lap_fixture.reset() returns void
  language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- The first text value p_sql returns as p_who, or 'error <SQLSTATE>: <message>'. On an error the block's own
-- rollback puts the role and the claims back.
create function lap_fixture.text_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  perform lap_fixture.become(p_who);
  execute p_sql into v;
  perform lap_fixture.reset();
  return v;
exception when others then
  return 'error ' || sqlstate || ': ' || sqlerrm;
end;
$$;

-- 'ok', or the SQLSTATE p_sql fails with as p_who.
create function lap_fixture.state_as(p_who text, p_sql text) returns text
  language plpgsql as $$
begin
  perform lap_fixture.become(p_who);
  execute p_sql;
  perform lap_fixture.reset();
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- One driver's compact record: p_laps laps of 90 s, crossings from 100 s, no flags.
create function lap_fixture.driver(p_cust_id bigint, p_laps integer) returns jsonb
  language sql as $$
  select jsonb_build_object(
    'cust_id', p_cust_id,
    'car_number', '6',
    'lap_times', coalesce((select jsonb_agg(900000) from generate_series(1, p_laps)), '[]'::jsonb),
    'flags', coalesce((select jsonb_agg(0) from generate_series(1, p_laps)), '[]'::jsonb),
    'crossings', (select jsonb_agg(1000000 + k * 900000 order by k) from generate_series(0, p_laps) k)
  );
$$;

create function lap_fixture.summary(p_cust_id bigint, p_laps integer) returns jsonb
  language sql as $$
  select jsonb_build_object('cust_id', p_cust_id, 'pit_stops', 0, 'laps', p_laps);
$$;

-- The save call as text, for p_who to run.
create function lap_fixture.save_sql(p_session text, p_race integer, p_drivers jsonb, p_summaries jsonb,
  p_round bigint default 9922001) returns text
  language sql as $$
  select format(
    'select s.version::text from public.save_session_lap_chart(%s, %L, %s, %s, %L::jsonb, %L::jsonb) s',
    p_round, p_session, p_race, p_round, p_drivers, p_summaries);
$$;

create function lap_fixture.two_drivers() returns jsonb
  language sql as $$
  select jsonb_build_array(lap_fixture.driver(990100001, 3), lap_fixture.driver(990100002, 3));
$$;

create function lap_fixture.two_summaries() returns jsonb
  language sql as $$
  select jsonb_build_array(lap_fixture.summary(990100001, 3), lap_fixture.summary(990100002, 3));
$$;

-- The helpers switch back to the caller's role while impersonating anon or authenticated, so those roles
-- must reach them (as in media-graphics-categories-fixtures.sql).
grant usage on schema lap_fixture to anon, authenticated;
grant execute on all functions in schema lap_fixture to anon, authenticated;

-- Base data ------------------------------------------------------------------------------------

-- No scoring or round-stats side effects from the rows below.
update public.scoring_settings set triggers_enabled = false;

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (861, 'Active')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 861, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.drivers (id, name, car_number, status_id, class_id, iracing_cust_id, is_ai) values
  ('99999999-0000-0000-0000-000000000861', 'Lc Hidden', 61,
   (select id from public.driver_statuses where name = 'Active'), (select id from public.driver_classes where name = 'Alpha'),
   990100001, false),
  ('99999999-0000-0000-0000-000000000862', 'Lc Visible', 62,
   (select id from public.driver_statuses where name = 'Active'), (select id from public.driver_classes where name = 'Alpha'),
   990100002, false);

-- The auth.users insert creates a 'driver' profile; the admin, Staff and linked accounts are re-inserted,
-- because as postgres the profiles guard refuses a role or driver change.
insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000861', 'lap-admin@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000862', 'lap-staff@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000863', 'lap-h@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000864', 'lap-l@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000865', 'lap-u@example.invalid');
delete from public.profiles where id in ('eeeeeeee-0000-0000-0000-000000000861', 'eeeeeeee-0000-0000-0000-000000000862',
                                         'eeeeeeee-0000-0000-0000-000000000863', 'eeeeeeee-0000-0000-0000-000000000864');
insert into public.profiles (id, role) values
  ('eeeeeeee-0000-0000-0000-000000000861', 'admin'),
  ('eeeeeeee-0000-0000-0000-000000000862', 'staff');
insert into public.profiles (id, role, driver_id) values
  ('eeeeeeee-0000-0000-0000-000000000863', 'driver', '99999999-0000-0000-0000-000000000861'),
  ('eeeeeeee-0000-0000-0000-000000000864', 'driver', '99999999-0000-0000-0000-000000000862');
insert into public.profiles (id, role) values ('eeeeeeee-0000-0000-0000-000000000865', 'driver')
  on conflict (id) do nothing;

insert into public.account_settings (profile_id, hide_name, hide_profile) values
  ('eeeeeeee-0000-0000-0000-000000000863', true, false);

insert into public.curated_rounds (subsession_id, start_time, track_name) values
  (9922001, '2026-12-01 18:00+00', 'Lc Park');
insert into public.curated_race_results (subsession_id, race_number, cust_id, display_name, finish_position) values
  (9922001, 1, 990100001, 'Lc Hidden', 1),
  (9922001, 1, 990100002, 'Lc Visible', 2);

savepoint fixture;

-- L01 Settings and grants: RLS on, no direct writes, definers with an empty search_path (BR1.1, NFR9) ------
do $$
declare
  v_fn text;
  v_priv text;
  v_role text;
begin
  perform lap_fixture.expect('L01 row level security',
    (select relrowsecurity from pg_class where oid = 'public.session_lap_charts'::regclass), true);
  foreach v_role in array array['anon', 'authenticated'] loop
    foreach v_priv in array array['insert', 'update', 'delete', 'truncate'] loop
      perform lap_fixture.expect('L01 no ' || v_priv || ' on the table for ' || v_role,
        has_table_privilege(v_role, 'public.session_lap_charts', v_priv), false);
    end loop;
  end loop;
  perform lap_fixture.expect('L01 no table select for anon',
    has_table_privilege('anon', 'public.session_lap_charts', 'select'), false);
  foreach v_fn in array array['public.save_session_lap_chart(bigint,text,integer,bigint,jsonb,jsonb)',
                              'public.set_session_lap_chart_original(bigint,text,integer,integer,text)',
                              'public.delete_session_lap_chart(bigint,text,integer)'] loop
    perform lap_fixture.expect('L01 security definer: ' || v_fn,
      (select prosecdef from pg_proc where oid = v_fn::regprocedure), true);
    perform lap_fixture.expect('L01 search_path set: ' || v_fn,
      (select coalesce('search_path=""' = any (proconfig), false) from pg_proc where oid = v_fn::regprocedure), true);
    perform lap_fixture.expect('L01 no execute for anon: ' || v_fn,
      has_function_privilege('anon', v_fn, 'execute'), false);
    perform lap_fixture.expect('L01 execute for authenticated: ' || v_fn,
      has_function_privilege('authenticated', v_fn, 'execute'), true);
  end loop;
  -- The storage delete helper: a definer with an empty search_path that only signed-in callers reach.
  perform lap_fixture.expect('L01 helper is a security definer',
    (select prosecdef from pg_proc where oid = 'private.is_unreferenced_lap_chart_object(text)'::regprocedure), true);
  perform lap_fixture.expect('L01 helper search_path set',
    (select coalesce('search_path=""' = any (proconfig), false)
     from pg_proc where oid = 'private.is_unreferenced_lap_chart_object(text)'::regprocedure), true);
  perform lap_fixture.expect('L01 no helper execute for anon',
    has_function_privilege('anon', 'private.is_unreferenced_lap_chart_object(text)', 'execute'), false);
  perform lap_fixture.expect('L01 helper execute for authenticated',
    has_function_privilege('authenticated', 'private.is_unreferenced_lap_chart_object(text)', 'execute'), true);
  perform lap_fixture.expect('L01 view runs as owner behind a security barrier',
    (select coalesce('security_barrier=true' = any (reloptions), false)
       and not coalesce('security_invoker=true' = any (reloptions), false)
     from pg_class where oid = 'public.session_lap_charts_shown'::regclass), true);
  foreach v_role in array array['anon', 'authenticated'] loop
    perform lap_fixture.expect('L01 view select for ' || v_role,
      has_table_privilege(v_role, 'public.session_lap_charts_shown', 'select'), true);
    perform lap_fixture.expect('L01 no view insert for ' || v_role,
      has_table_privilege(v_role, 'public.session_lap_charts_shown', 'insert'), false);
  end loop;
  perform lap_fixture.expect('L01 bucket private, 5 MB, gzip only',
    (select concat_ws('|', public::text, file_size_limit, array_to_string(allowed_mime_types, ','))
     from storage.buckets where id = 'lap-charts'), 'false|5242880|application/gzip');
  raise notice 'ok L01 settings and grants';
end $$;
rollback to savepoint fixture;

-- L02 Anon and a member read nothing from the table and cannot write or save (BR1.1, BR3.1) -------------
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries)
values (9922001, 'race', 1, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries());
do $$
begin
  perform lap_fixture.expect('L02 anon table read refused',
    lap_fixture.state_as('anon', 'select count(*) from public.session_lap_charts'), '42501');
  perform lap_fixture.expect('L02 member reads no rows',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000865', 'select count(*)::text from public.session_lap_charts'), '0');
  perform lap_fixture.expect('L02 linked driver reads no rows',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000864', 'select count(*)::text from public.session_lap_charts'), '0');
  perform lap_fixture.expect('L02 member insert refused',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000865',
      $q$insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
           driver_count, drivers, summaries) values (9922001, 'qualifying', 0, 1, 1, 1, '[]', '[]')$q$), '42501');
  perform lap_fixture.expect('L02 member update refused',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000865',
      'update public.session_lap_charts set version = 9 where subsession_id = 9922001'), '42501');
  perform lap_fixture.expect('L02 anon save refused',
    lap_fixture.state_as('anon', lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries())),
    '42501');
  perform lap_fixture.expect('L02 member save refused',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000865',
      lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries())), '42501');
  perform lap_fixture.expect('L02 Staff reads the row through its policy',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000862', 'select count(*)::text from public.session_lap_charts'), '1');
  perform lap_fixture.expect('L02 version unchanged', (select version from public.session_lap_charts), 1);
  raise notice 'ok L02 no direct reads or writes';
end $$;
rollback to savepoint fixture;

-- L03 Staff save and replace: version 1 then 2, the old original still linked after the replace (BR1.7,
--     BR1.9) ---------------------------------------------------------------------------------------------
do $$
begin
  perform lap_fixture.expect('L03 first save',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000862',
      lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries())), '1');
  perform lap_fixture.expect('L03 stored values',
    (select concat_ws('|', c.lap_count, c.driver_count, c.uploaded_by, c.source_subsession_id)
     from public.session_lap_charts c where c.subsession_id = 9922001),
    '3|2|eeeeeeee-0000-0000-0000-000000000862|9922001');
  update public.session_lap_charts set original_path = '9922001/race-1-old.json.gz' where subsession_id = 9922001;
  perform lap_fixture.expect('L03 replace returns version 2',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000862',
      lap_fixture.save_sql('race', 1, jsonb_build_array(lap_fixture.driver(990100001, 4)),
        jsonb_build_array(lap_fixture.summary(990100001, 4)))), '2');
  -- The old original stays linked until set_session_lap_chart_original records the new one (L08, L12).
  perform lap_fixture.expect('L03 replaced row keeps the old original',
    (select concat_ws('|', c.version, c.lap_count, c.driver_count, coalesce(c.original_path, '-'))
     from public.session_lap_charts c where c.subsession_id = 9922001), '2|4|1|9922001/race-1-old.json.gz');
  perform lap_fixture.expect('L03 one row per session',
    (select count(*)::int from public.session_lap_charts), 1);
  perform lap_fixture.expect('L03 a full Admin saves qualifying',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000861',
      lap_fixture.save_sql('qualifying', 0, lap_fixture.two_drivers(), lap_fixture.two_summaries())), '1');
  raise notice 'ok L03 save and replace';
end $$;
rollback to savepoint fixture;

-- L04 Staff cannot delete; a full Admin can, and gets the original's path back (BR1.1) -------------------
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries, original_path)
values (9922001, 'race', 1, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries(),
  '9922001/race-1-abc.json.gz');
do $$
begin
  perform lap_fixture.expect('L04 Staff delete refused',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000862',
      'select public.delete_session_lap_chart(9922001, ''race'', 1)'), '42501');
  perform lap_fixture.expect('L04 still there', (select count(*)::int from public.session_lap_charts), 1);
  perform lap_fixture.expect('L04 full Admin deletes',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000861',
      'select public.delete_session_lap_chart(9922001, ''race'', 1)'), '9922001/race-1-abc.json.gz');
  perform lap_fixture.expect('L04 gone', (select count(*)::int from public.session_lap_charts), 0);
  perform lap_fixture.expect('L04 deleting again is not found',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000861',
      'select public.delete_session_lap_chart(9922001, ''race'', 1)'), 'P0002');
  raise notice 'ok L04 delete';
end $$;
rollback to savepoint fixture;

-- L05 Every BR1.3 refusal, with its message, and nothing saved -------------------------------------------
do $$
declare
  c_staff constant text := 'eeeeeeee-0000-0000-0000-000000000862';
  v_many jsonb := (select jsonb_agg(lap_fixture.driver(990200000 + g, 1)) from generate_series(1, 81) g);
  v_many_summaries jsonb := (select jsonb_agg(lap_fixture.summary(990200000 + g, 1)) from generate_series(1, 81) g);
begin
  perform lap_fixture.expect('L05 unknown session',
    left(lap_fixture.text_as(c_staff, lap_fixture.save_sql('heat', 0, lap_fixture.two_drivers(), lap_fixture.two_summaries())), 40),
    'error 22023: INVALID: unknown session');
  perform lap_fixture.expect('L05 race number 0 for a race',
    left(lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 0, lap_fixture.two_drivers(), lap_fixture.two_summaries())), 41),
    'error 22023: INVALID: the race number doe');
  perform lap_fixture.expect('L05 81 drivers',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1, v_many, v_many_summaries)),
    'error 22023: INVALID: too many drivers (81, max 80)');
  perform lap_fixture.expect('L05 duplicate cust_id',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(lap_fixture.driver(990100001, 2), lap_fixture.driver(990100001, 2)), lap_fixture.two_summaries())),
    'error 22023: INVALID: a driver appears more than once');
  perform lap_fixture.expect('L05 negative cust_id',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(lap_fixture.driver(-5, 2)), jsonb_build_array(lap_fixture.summary(-5, 2)))),
    'error 22023: INVALID: every driver needs a positive whole cust_id');
  -- Numbers that are not JSON integers are refused before any cast, with the usual INVALID refusal rather
  -- than 22P02 from '1.0'::bigint.
  perform lap_fixture.expect('L05 cust_id 1.0',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{cust_id}', '990100001.0')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: every driver needs a positive whole cust_id');
  perform lap_fixture.expect('L05 cust_id as a string',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{cust_id}', '"990100001"')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: every driver needs a positive whole cust_id');
  perform lap_fixture.expect('L05 lap time 900000.0',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{lap_times,0}', '900000.0')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: a lap time is out of range');
  perform lap_fixture.expect('L05 flag 0.0',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{flags,0}', '0.0')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: a lap flag is not a whole number');
  perform lap_fixture.expect('L05 crossing 1000000.0',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{crossings,0}', '1000000.0')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: a crossing time is not a whole number');
  perform lap_fixture.expect('L05 summary cust_id 1.0',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(lap_fixture.driver(990100001, 3)),
      jsonb_build_array(jsonb_set(lap_fixture.summary(990100001, 3), '{cust_id}', '990100001.0')))),
    'error 22023: INVALID: a driver summary does not match the drivers');
  perform lap_fixture.expect('L05 301 laps',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('practice', 0,
      jsonb_build_array(lap_fixture.driver(990100001, 301)), jsonb_build_array(lap_fixture.summary(990100001, 300)))),
    'error 22023: INVALID: too many laps (301, max 300)');
  perform lap_fixture.expect('L05 lengths do not line up',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{flags}', '[0, 0]')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: lap times, flags and crossings do not line up');
  perform lap_fixture.expect('L05 lap time out of range',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{lap_times,1}', '5')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: a lap time is out of range');
  perform lap_fixture.expect('L05 crossings going backwards',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1,
      jsonb_build_array(jsonb_set(lap_fixture.driver(990100001, 3), '{crossings,2}', '10')),
      jsonb_build_array(lap_fixture.summary(990100001, 3)))),
    'error 22023: INVALID: crossing times go backwards');
  perform lap_fixture.expect('L05 summaries not matching the drivers',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(),
      jsonb_build_array(lap_fixture.summary(990100001, 3), lap_fixture.summary(990100009, 3)))),
    'error 22023: INVALID: a driver summary does not match the drivers');
  perform lap_fixture.expect('L05 unknown round',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries(), 9922999)),
    'error P0002: NOT_FOUND: no such round');
  perform lap_fixture.expect('L05 nothing saved', (select count(*)::int from public.session_lap_charts), 0);
  raise notice 'ok L05 upload checks';
end $$;
rollback to savepoint fixture;

-- L06 Anon reads the view with the hidden driver's id masked, the same stand-in as the results view (BR3.1)
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries, original_path)
values (9922001, 'race', 1, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries(),
  '9922001/race-1-abc.json.gz');
do $$
declare
  v_masked text;
begin
  v_masked := lap_fixture.text_as('anon',
    'select cust_id::text from public.curated_race_results_shown where subsession_id = 9922001 and finish_position = 1');
  perform lap_fixture.expect('L06 the results view masks the hidden driver', v_masked::bigint < 0, true);
  perform lap_fixture.expect('L06 drivers masked for anon',
    lap_fixture.text_as('anon', $q$select string_agg(d ->> 'cust_id', ',' order by o)
      from public.session_lap_charts_shown v, jsonb_array_elements(v.drivers) with ordinality x (d, o)$q$),
    v_masked || ',990100002');
  perform lap_fixture.expect('L06 summaries masked for anon',
    lap_fixture.text_as('anon', $q$select string_agg(d ->> 'cust_id', ',' order by o)
      from public.session_lap_charts_shown v, jsonb_array_elements(v.summaries) with ordinality x (d, o)$q$),
    v_masked || ',990100002');
  perform lap_fixture.expect('L06 the real id appears nowhere for anon',
    lap_fixture.text_as('anon', $q$select (position('990100001' in v::text) > 0)::text from public.session_lap_charts_shown v$q$),
    'false');
  perform lap_fixture.expect('L06 a member sees the same mask',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000865',
      $q$select v.drivers -> 0 ->> 'cust_id' from public.session_lap_charts_shown v$q$), v_masked);
  perform lap_fixture.expect('L06 the laps survive masking',
    lap_fixture.text_as('anon', $q$select (v.drivers -> 0 -> 'lap_times')::text from public.session_lap_charts_shown v$q$),
    '[900000, 900000, 900000]');
  perform lap_fixture.expect('L06 no file path, uploader or source id in the view',
    (select count(*)::int from information_schema.columns
     where table_schema = 'public' and table_name = 'session_lap_charts_shown'
       and column_name in ('original_path', 'uploaded_by', 'source_subsession_id')), 0);
  perform lap_fixture.expect('L06 the view cannot be written',
    lap_fixture.state_as('anon', 'delete from public.session_lap_charts_shown') <> 'ok', true);
  raise notice 'ok L06 masked view for anon';
end $$;
rollback to savepoint fixture;

-- L07 A linked driver, Staff and a full Admin see the real ids (BR3.1) ------------------------------------
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries)
values (9922001, 'race', 1, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries());
do $$
declare
  v_who text;
begin
  foreach v_who in array array['eeeeeeee-0000-0000-0000-000000000864', 'eeeeeeee-0000-0000-0000-000000000862',
                               'eeeeeeee-0000-0000-0000-000000000861'] loop
    perform lap_fixture.expect('L07 real ids for ' || v_who,
      lap_fixture.text_as(v_who, $q$select string_agg(d ->> 'cust_id', ',' order by o)
        from public.session_lap_charts_shown v, jsonb_array_elements(v.drivers) with ordinality x (d, o)$q$),
      '990100001,990100002');
  end loop;
  -- Turning the setting off ends the mask at once.
  update public.account_settings set hide_name = false where profile_id = 'eeeeeeee-0000-0000-0000-000000000863';
  perform lap_fixture.expect('L07 unhidden for anon',
    lap_fixture.text_as('anon', $q$select v.drivers -> 0 ->> 'cust_id' from public.session_lap_charts_shown v$q$),
    '990100001');
  raise notice 'ok L07 privileged callers';
end $$;
rollback to savepoint fixture;

-- L08 The original file's path: the path rule, the file must exist, only the saved version, and the swap
--     returns the path it replaced (BR1.9) -------------------------------------------------------------
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries, version)
values (9922001, 'race', 1, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries(), 2);
insert into storage.objects (bucket_id, name) values
  ('lap-charts', '9922001/race-1-0f0f-aa.json.gz'),
  ('lap-charts', '9922001/race-1-0f0f-bb.json.gz');
do $$
declare
  c_staff constant text := 'eeeeeeee-0000-0000-0000-000000000862';
begin
  perform lap_fixture.expect('L08 a path outside the round refused',
    lap_fixture.state_as(c_staff, $q$select public.set_session_lap_chart_original(9922001, 'race', 1, 2, '1/race-1-x.json.gz')$q$),
    '22023');
  perform lap_fixture.expect('L08 a missing file refused',
    lap_fixture.state_as(c_staff, $q$select public.set_session_lap_chart_original(9922001, 'race', 1, 2, '9922001/race-1-none.json.gz')$q$),
    'P0001');
  perform lap_fixture.expect('L08 an older version refused',
    lap_fixture.text_as(c_staff, $q$select public.set_session_lap_chart_original(9922001, 'race', 1, 1, '9922001/race-1-0f0f-aa.json.gz')$q$),
    'error P0001: STALE: a newer lap chart was saved');
  perform lap_fixture.expect('L08 a member refused',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000865',
      $q$select public.set_session_lap_chart_original(9922001, 'race', 1, 2, '9922001/race-1-0f0f-aa.json.gz')$q$), '42501');
  perform lap_fixture.expect('L08 Staff records the first original, replacing nothing',
    lap_fixture.text_as(c_staff,
      $q$select coalesce(public.set_session_lap_chart_original(9922001, 'race', 1, 2, '9922001/race-1-0f0f-aa.json.gz'), '-')$q$),
    '-');
  perform lap_fixture.expect('L08 stored', (select original_path from public.session_lap_charts), '9922001/race-1-0f0f-aa.json.gz');
  perform lap_fixture.expect('L08 a second original swaps in and returns the first',
    lap_fixture.text_as(c_staff,
      $q$select public.set_session_lap_chart_original(9922001, 'race', 1, 2, '9922001/race-1-0f0f-bb.json.gz')$q$),
    '9922001/race-1-0f0f-aa.json.gz');
  perform lap_fixture.expect('L08 swapped', (select original_path from public.session_lap_charts), '9922001/race-1-0f0f-bb.json.gz');
  raise notice 'ok L08 original path';
end $$;
rollback to savepoint fixture;

-- L09 The bucket: anon and a member nothing; Staff read and upload, never rename the live original, and
--     delete only a file no chart points at; a full Admin deletes anything (BR1.1, BR1.9) ----------------------------------
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries, original_path)
values (9922001, 'race', 1, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries(),
  '9922001/race-1-seed.json.gz');
insert into storage.objects (bucket_id, name) values ('lap-charts', '9922001/race-1-seed.json.gz');
do $$
begin
  perform lap_fixture.expect('L09 anon upload refused',
    lap_fixture.state_as('anon', $q$insert into storage.objects (bucket_id, name) values ('lap-charts', '9922001/a.json.gz')$q$),
    '42501');
  perform lap_fixture.expect('L09 member upload refused',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000865',
      $q$insert into storage.objects (bucket_id, name) values ('lap-charts', '9922001/m.json.gz')$q$), '42501');
  perform lap_fixture.expect('L09 member reads nothing',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000865',
      $q$select count(*)::text from storage.objects where bucket_id = 'lap-charts'$q$), '0');
  perform lap_fixture.expect('L09 Staff upload',
    lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000862',
      $q$insert into storage.objects (bucket_id, name) values ('lap-charts', '9922001/s.json.gz')$q$), 'ok');
  perform lap_fixture.expect('L09 Staff reads both',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000862',
      $q$select count(*)::text from storage.objects where bucket_id = 'lap-charts'$q$), '2');
  -- Anon either lacks the table privilege or has no delete policy; either way nothing goes.
  perform lap_fixture.text_as('anon',
    $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' returning 1) select count(*)::text from d$q$);
  perform lap_fixture.expect('L09 anon deletes nothing',
    (select count(*)::int from storage.objects where bucket_id = 'lap-charts'), 2);
  perform lap_fixture.expect('L09 member deletes nothing',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000865',
      $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' returning 1) select count(*)::text from d$q$), '0');
  -- No update policy, so a rename either errors or touches no row; either way the live name stays.
  perform lap_fixture.state_as('eeeeeeee-0000-0000-0000-000000000862',
    $q$update storage.objects set name = '9922001/moved.json.gz'
       where bucket_id = 'lap-charts' and name = '9922001/race-1-seed.json.gz'$q$);
  perform lap_fixture.expect('L09 Staff cannot rename the live original',
    (select count(*)::int from storage.objects where bucket_id = 'lap-charts' and name = '9922001/race-1-seed.json.gz'), 1);
  perform lap_fixture.expect('L09 Staff cannot delete the live original',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000862',
      $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' and name = '9922001/race-1-seed.json.gz'
         returning 1) select count(*)::text from d$q$), '0');
  perform lap_fixture.expect('L09 Staff deletes the unreferenced file only',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000862',
      $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' returning name)
         select string_agg(name, ',') from d$q$), '9922001/s.json.gz');
  perform lap_fixture.expect('L09 the live original is still there',
    (select string_agg(name, ',') from storage.objects where bucket_id = 'lap-charts'), '9922001/race-1-seed.json.gz');
  perform lap_fixture.expect('L09 full Admin deletes the live original too',
    lap_fixture.text_as('eeeeeeee-0000-0000-0000-000000000861',
      $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' returning 1) select count(*)::text from d$q$), '1');
  raise notice 'ok L09 bucket policies';
end $$;
rollback to savepoint fixture;

-- L10 The base table holds no names and the view shows nothing for a round with no chart (NFR7) -----------
do $$
begin
  perform lap_fixture.expect('L10 no name columns',
    (select count(*)::int from information_schema.columns
     where table_schema = 'public' and table_name in ('session_lap_charts', 'session_lap_charts_shown')
       and column_name in ('name', 'display_name', 'driver_name')), 0);
  perform lap_fixture.expect('L10 empty view for anon',
    lap_fixture.text_as('anon', 'select count(*)::text from public.session_lap_charts_shown'), '0');
  raise notice 'ok L10 no names';
end $$;
rollback to savepoint fixture;

-- L11 Deleting a round removes its lap charts (expand-only FK with cascade) ------------------------------
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries)
values (9922001, 'practice', 0, 9922001, 3, 2, lap_fixture.two_drivers(), lap_fixture.two_summaries());
do $$
begin
  delete from public.curated_race_results where subsession_id = 9922001;
  delete from public.curated_rounds where subsession_id = 9922001;
  perform lap_fixture.expect('L11 cascaded', (select count(*)::int from public.session_lap_charts), 0);
  raise notice 'ok L11 cascade';
end $$;
rollback to savepoint fixture;

-- L12 A Staff replace end to end, as the site runs it: save, upload, swap, then remove the old original
--     (BR1.7, BR1.9). Before the swap the old file is live and Staff cannot remove it; after it, they can.
do $$
declare
  c_staff constant text := 'eeeeeeee-0000-0000-0000-000000000862';
begin
  perform lap_fixture.expect('L12 first save',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries())), '1');
  perform lap_fixture.expect('L12 first upload',
    lap_fixture.state_as(c_staff,
      $q$insert into storage.objects (bucket_id, name) values ('lap-charts', '9922001/race-1-aaaa.json.gz')$q$), 'ok');
  perform lap_fixture.expect('L12 first original recorded',
    lap_fixture.text_as(c_staff,
      $q$select coalesce(public.set_session_lap_chart_original(9922001, 'race', 1, 1, '9922001/race-1-aaaa.json.gz'), '-')$q$),
    '-');
  perform lap_fixture.expect('L12 replace',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries())), '2');
  perform lap_fixture.expect('L12 old original still linked and safe from Staff',
    lap_fixture.text_as(c_staff,
      $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' and name = '9922001/race-1-aaaa.json.gz'
         returning 1) select count(*)::text from d$q$), '0');
  perform lap_fixture.expect('L12 second upload',
    lap_fixture.state_as(c_staff,
      $q$insert into storage.objects (bucket_id, name) values ('lap-charts', '9922001/race-1-bbbb.json.gz')$q$), 'ok');
  perform lap_fixture.expect('L12 swap returns the old original',
    lap_fixture.text_as(c_staff,
      $q$select public.set_session_lap_chart_original(9922001, 'race', 1, 2, '9922001/race-1-bbbb.json.gz')$q$),
    '9922001/race-1-aaaa.json.gz');
  perform lap_fixture.expect('L12 Staff removes the old original',
    lap_fixture.text_as(c_staff,
      $q$with d as (delete from storage.objects where bucket_id = 'lap-charts' and name = '9922001/race-1-aaaa.json.gz'
         returning 1) select count(*)::text from d$q$), '1');
  perform lap_fixture.expect('L12 only the new original is left',
    (select string_agg(name, ',') from storage.objects where bucket_id = 'lap-charts'), '9922001/race-1-bbbb.json.gz');
  raise notice 'ok L12 replace removes the old original';
end $$;
rollback to savepoint fixture;

-- L13 The sync server adds a chart only where there is none (20261228120000_server_lap_charts.sql) -----------
do $$
declare
  c_staff constant text := 'eeeeeeee-0000-0000-0000-000000000862';
  c_add constant text := 'public.add_session_lap_chart(bigint,text,integer,jsonb,jsonb)';
  c_write constant text := 'private.write_session_lap_chart(bigint,text,integer,bigint,jsonb,jsonb,boolean)';
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    perform lap_fixture.expect('L13 no add for ' || v_role, has_function_privilege(v_role, c_add, 'execute'), false);
  end loop;
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    perform lap_fixture.expect('L13 no shared write for ' || v_role, has_function_privilege(v_role, c_write, 'execute'), false);
  end loop;
  perform set_config('role', 'service_role', true);
  if not public.add_session_lap_chart(9922001, 'race', 1, '[{"cust_id":990100001,"car_number":"6","lap_times":[900000],"flags":[0],"crossings":[1000000,1900000]}]',
      '[{"cust_id":990100001,"pit_stops":0,"laps":1}]') then
    raise exception 'lap chart fixture failed: L13 first add should return true';
  end if;
  if public.add_session_lap_chart(9922001, 'race', 1, '[{"cust_id":990100002,"car_number":"7","lap_times":[900000],"flags":[0],"crossings":[1000000,1900000]}]',
      '[{"cust_id":990100002,"pit_stops":0,"laps":1}]') then
    raise exception 'lap chart fixture failed: L13 second add should return false';
  end if;
  begin
    perform public.add_session_lap_chart(9922001, 'race', 2, '[]', '[]');
    raise exception 'lap chart fixture failed: L13 an empty chart was accepted';
  exception when invalid_parameter_value then
    null;
  end;
  perform set_config('role', 'none', true);
  perform lap_fixture.expect('L13 the first chart is untouched',
    (select c.version || ':' || (c.drivers -> 0 ->> 'cust_id') || ':' || c.source_subsession_id
     from public.session_lap_charts c where c.subsession_id = 9922001 and c.race_number = 1), '1:990100001:9922001');
  -- Only the known fields are stored: the public view masks cust_id and nothing else.
  perform set_config('role', 'service_role', true);
  if not public.add_session_lap_chart(9922001, 'race', 2, '[{"cust_id":990100001,"display_name":"Lc Hidden","car_number":"6","lap_times":[900000],"flags":[0],"crossings":[1000000,1900000]}]',
      '[{"cust_id":990100001,"display_name":"Lc Hidden","pit_stops":0,"laps":1}]') then
    raise exception 'lap chart fixture failed: L13 a chart with a display_name should be added without it';
  end if;
  perform set_config('role', 'none', true);
  perform lap_fixture.expect('L13 no display_name in the public view',
    lap_fixture.text_as('anon', $q$select (count(*) || ':' || count(*) filter (where v::text ~ 'display_name|Lc Hidden'))
      from public.session_lap_charts_shown v where v.subsession_id = 9922001 and v.race_number = 2$q$), '1:0');
  perform lap_fixture.expect('L13 only the known fields are stored',
    (select (select string_agg(k, ',' order by k) from jsonb_object_keys(c.drivers -> 0) k) || ' ' ||
            (select string_agg(k, ',' order by k) from jsonb_object_keys(c.summaries -> 0) k)
     from public.session_lap_charts c where c.subsession_id = 9922001 and c.race_number = 2),
    'car_number,crossings,cust_id,flags,lap_times cust_id,laps,pit_stops');
  perform lap_fixture.expect('L13 Staff can still replace it',
    lap_fixture.text_as(c_staff, lap_fixture.save_sql('race', 1, lap_fixture.two_drivers(), lap_fixture.two_summaries())), '2');
  raise notice 'ok L13 sync server add';
end $$;
rollback to savepoint fixture;

rollback;
