-- Race position adjustment fixtures for 20261215120000_race_position_adjustments.sql (intent
-- 261215-result-position-edit; FR1, FR3, NFR1, NFR2), cases B01-B11:
--   B01 callers of set_race_results (anon, a driver and Staff refused, a full admin accepted);
--   B02 the pins table: no direct writes for anyone, no reads for drivers or anon, reads for admins and Staff;
--   B03 bad input, refused before anything is written, with the position hint where it was a position;
--   B04 a move from 3rd to 5th: the pin, the moved row and the shifted rows; the same save again is a no-op;
--   B05 moving a driver back to the imported position removes the pin and restores the import order;
--   B06 a swap of two drivers in one save, and moving a pinned driver on;
--   B07 slot clashes (two moved drivers, a move back into a pinned slot) and a move back that needs a pin;
--   B08 incident counts and positions in one call, and a bad position undoing the incident change;
--   B09 the re-import trigger (delete then insert one row at a time, as raceResultsImport does it): the pin
--       kept, the pin dropped when the import agrees, and a driver missing from the import;
--   B10 original_position in curated_race_results_shown, for a moved, a shifted and a hidden driver as anon;
--   B11 settings and grants.
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild), after
-- race-incidents-fixtures.sql:
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/race-positions-fixtures.sql
--
-- Same conventions as the other fixture files (supabase/checks/README.md): every assertion calls
-- positions_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each case
-- runs after `savepoint fixture` and is undone with `rollback to savepoint fixture`. Callers are impersonated
-- with request.jwt.claims and the role setting. The scoring triggers are switched off, as in
-- race-incidents-fixtures.sql: scoring reads coalesce(adjusted_position, finish_position) and has its own
-- fixtures; these cases are about the pins and the slots written into adjusted_position.
--
-- Base data: round 9921501 (Yo Park), race 1 with Yo Hidden (cust 992150001, name hidden), Yo Driver
-- (992150002), Yo Third (992150003), Yo Fourth (992150004) and Yo Fifth (992150005) finishing 1st to 5th;
-- race 2 with Yo Driver (1st) and Yo Third (2nd). Accounts: a full admin, Staff, and a driver.

begin;

set local client_min_messages = notice;

create schema positions_fixture;

create function positions_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'race positions fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

create function positions_fixture.act_as(p_who text) returns void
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

create function positions_fixture.as_owner() returns void
  language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- The SQLSTATE p_sql fails with as p_who, or 'ok'.
create function positions_fixture.state_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v_state text := 'ok';
begin
  perform positions_fixture.act_as(p_who);
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
  end;
  perform positions_fixture.as_owner();
  return v_state;
end;
$$;

-- 'detail|hint' of the error p_sql fails with as p_who ('' for a missing part), or 'ok'.
create function positions_fixture.detail_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v_detail text;
  v_hint text;
  v_result text := 'ok';
begin
  perform positions_fixture.act_as(p_who);
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail, v_hint = pg_exception_hint;
    v_result := coalesce(v_detail, '') || '|' || coalesce(v_hint, '');
  end;
  perform positions_fixture.as_owner();
  return v_result;
end;
$$;

-- The first value p_sql returns as p_who, as text (raises when p_sql fails).
create function positions_fixture.text_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  perform positions_fixture.act_as(p_who);
  execute p_sql into v;
  perform positions_fixture.as_owner();
  return v;
end;
$$;

-- Saves positions (and optionally incident counts) for race p_race of the fixture round as the full admin.
create function positions_fixture.save(p_race integer, p_positions text, p_incidents text default null)
  returns jsonb
  language plpgsql as $$
declare
  v jsonb;
begin
  perform positions_fixture.act_as('eeeeeeee-0000-0000-0000-0000000021a1');
  v := public.set_race_results(9921501, p_race, p_incidents::jsonb, p_positions::jsonb);
  perform positions_fixture.as_owner();
  return v;
end;
$$;

-- Race p_race's adjusted_position by imported order, e.g. '-,-,5,3,4' ('-' = null).
create function positions_fixture.slots(p_race integer) returns text
  language sql as $$
  select string_agg(coalesce(adjusted_position::text, '-'), ',' order by finish_position)
  from public.curated_race_results where subsession_id = 9921501 and race_number = p_race;
$$;

-- Race p_race's pins as 'cust:slot' in cust order, or 'none'.
create function positions_fixture.pins(p_race integer) returns text
  language sql as $$
  select coalesce(string_agg((cust_id - 992150000) || ':' || adjusted_position, ',' order by cust_id), 'none')
  from public.race_position_adjustments where subsession_id = 9921501 and race_number = p_race;
$$;

-- Re-imports race 1 the way raceResultsImport does: delete the round's race-1 rows, then insert them one
-- statement per row in the given order (cust suffix -> finish position; a missing key leaves the driver out).
create function positions_fixture.reimport(p_order jsonb) returns void
  language plpgsql as $$
declare
  v record;
begin
  delete from public.curated_race_results where subsession_id = 9921501 and race_number = 1;
  for v in
    select k.cust, k.name, (p_order ->> k.suffix)::integer as pos
    from (values (992150001::bigint, 'Yo Hidden', '1'), (992150002, 'Yo Driver', '2'), (992150003, 'Yo Third', '3'),
                 (992150004, 'Yo Fourth', '4'), (992150005, 'Yo Fifth', '5')) k (cust, name, suffix)
    where p_order ? k.suffix
    order by (p_order ->> k.suffix)::integer
  loop
    insert into public.curated_race_results (subsession_id, race_number, cust_id, display_name, finish_position, incidents)
    values (9921501, 1, v.cust, v.name, v.pos, 0);
  end loop;
end;
$$;

grant usage on schema positions_fixture to anon, authenticated;
grant execute on all functions in schema positions_fixture to anon, authenticated;

-- Base data ------------------------------------------------------------------------------------------------

update public.scoring_settings set triggers_enabled = false;

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (921, 'Active')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 921, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.drivers (id, name, car_number, status_id, class_id, iracing_cust_id, is_ai)
select v.id::uuid, v.name, v.car, (select id from public.driver_statuses where name = 'Active'),
       (select id from public.driver_classes where name = 'Alpha'), v.cust, false
from (values
  ('99999999-0000-0000-0000-000000002101', 'Yo Hidden', 921, 992150001),
  ('99999999-0000-0000-0000-000000002102', 'Yo Driver', 922, 992150002)
) v (id, name, car, cust);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('eeeeeeee-0000-0000-0000-0000000021a1', 'yo-adm@example.test', now(), '{"display_name":"Yo Admin"}'),
  ('eeeeeeee-0000-0000-0000-0000000021a2', 'yo-stf@example.test', now(), '{"display_name":"Yo Staff"}'),
  ('eeeeeeee-0000-0000-0000-0000000021a3', 'yo-drv@example.test', now(), '{"display_name":"Yo Driver"}'),
  ('eeeeeeee-0000-0000-0000-0000000021a4', 'yo-hid@example.test', now(), '{"display_name":"Yo Hidden"}');
delete from public.profiles where id in ('eeeeeeee-0000-0000-0000-0000000021a1', 'eeeeeeee-0000-0000-0000-0000000021a2',
  'eeeeeeee-0000-0000-0000-0000000021a3', 'eeeeeeee-0000-0000-0000-0000000021a4');
insert into public.profiles (id, role, display_name, driver_id) values
  ('eeeeeeee-0000-0000-0000-0000000021a1', 'admin', 'Yo Admin', null),
  ('eeeeeeee-0000-0000-0000-0000000021a2', 'staff', 'Yo Staff', null),
  ('eeeeeeee-0000-0000-0000-0000000021a3', 'driver', 'Yo Driver', '99999999-0000-0000-0000-000000002102'),
  ('eeeeeeee-0000-0000-0000-0000000021a4', 'driver', 'Yo Hidden', '99999999-0000-0000-0000-000000002101');
insert into public.account_settings (profile_id, hide_name) values ('eeeeeeee-0000-0000-0000-0000000021a4', true);

insert into public.curated_rounds (subsession_id, start_time, track_name) values
  (9921501, '2026-06-12 18:00+00', 'Yo Park');

insert into public.curated_race_results (subsession_id, race_number, cust_id, display_name, finish_position, incidents) values
  (9921501, 1, 992150001, 'Yo Hidden', 1, 4),
  (9921501, 1, 992150002, 'Yo Driver', 2, 2),
  (9921501, 1, 992150003, 'Yo Third', 3, 0),
  (9921501, 1, 992150004, 'Yo Fourth', 4, 1),
  (9921501, 1, 992150005, 'Yo Fifth', 5, 3),
  (9921501, 2, 992150002, 'Yo Driver', 1, 6),
  (9921501, 2, 992150003, 'Yo Third', 2, 1);

savepoint fixture;

-- B01 Who can save (NFR1) ---------------------------------------------------------------------------------
do $$
declare
  v_call text := $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 5}]')$q$;
begin
  perform positions_fixture.expect('B01 anon refused', positions_fixture.state_as('anon', v_call), '42501');
  perform positions_fixture.expect('B01 driver refused',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a3', v_call), '42501');
  perform positions_fixture.expect('B01 Staff refused',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a2', v_call), '42501');
  perform positions_fixture.expect('B01 nothing changed', positions_fixture.slots(1), '-,-,-,-,-');
  perform positions_fixture.expect('B01 full admin accepted',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a1', v_call), 'ok');
  perform positions_fixture.expect('B01 position saved', positions_fixture.pins(1), '3:5');
  raise notice 'ok B01 callers';
end $$;
rollback to savepoint fixture;

-- B02 The pins table is written only by the functions and trigger, and read by admins and Staff ----------
do $$
begin
  perform positions_fixture.save(1, '[{"cust_id": 992150003, "position": 5}]');
  perform positions_fixture.expect('B02 admin insert refused',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a1',
      $q$insert into public.race_position_adjustments (subsession_id, race_number, cust_id, adjusted_position,
         adjusted_by) values (9921501, 1, 992150001, 2, 'eeeeeeee-0000-0000-0000-0000000021a1')$q$),
    '42501');
  perform positions_fixture.expect('B02 admin update refused',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a1',
      $q$update public.race_position_adjustments set adjusted_position = 1 where true$q$), '42501');
  perform positions_fixture.expect('B02 admin delete refused',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a1',
      $q$delete from public.race_position_adjustments where true$q$), '42501');
  perform positions_fixture.expect('B02 anon read refused',
    positions_fixture.state_as('anon', $q$select count(*) from public.race_position_adjustments$q$), '42501');
  perform positions_fixture.expect('B02 driver reads nothing',
    positions_fixture.text_as('eeeeeeee-0000-0000-0000-0000000021a3',
      $q$select count(*)::text from public.race_position_adjustments$q$), '0');
  perform positions_fixture.expect('B02 Staff reads the pin',
    positions_fixture.text_as('eeeeeeee-0000-0000-0000-0000000021a2',
      $q$select count(*)::text from public.race_position_adjustments$q$), '1');
  perform positions_fixture.expect('B02 admin reads the pin',
    positions_fixture.text_as('eeeeeeee-0000-0000-0000-0000000021a1',
      $q$select adjusted_position::text from public.race_position_adjustments$q$), '5');
  perform positions_fixture.expect('B02 direct execute of the apply function refused',
    positions_fixture.state_as('eeeeeeee-0000-0000-0000-0000000021a1',
      $q$select private.apply_race_positions(9921501, 1)$q$) <> 'ok', true);
  raise notice 'ok B02 table access';
end $$;
rollback to savepoint fixture;

-- B03 Bad input is refused before anything is written (FR1.3, FR1.5) ---------------------------------------
do $$
declare
  v_admin text := 'eeeeeeee-0000-0000-0000-0000000021a1';
  v_case record;
begin
  for v_case in
    select * from (values
      ('position 0', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 0}]')$q$, '22023', '992150003|position'),
      ('negative', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": -2}]')$q$, '22023', '992150003|position'),
      ('above the entrants', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 6}]')$q$, '22023', '992150003|position'),
      ('over 999', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 1000}]')$q$, '22023', '992150003|position'),
      ('decimal', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 2.5}]')$q$, '22023', '992150003|position'),
      ('text', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": "4"}]')$q$, '22023', '992150003|position'),
      ('missing position', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003}]')$q$, '22023', '992150003|position'),
      ('duplicate driver', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 4}, {"cust_id": 992150003, "position": 5}]')$q$, '22023', '992150003|position'),
      ('bad cust_id', $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": -5, "position": 1}]')$q$, '22023', '|'),
      ('both empty', $q$select public.set_race_results(9921501, 1, '[]', '[]')$q$, '22023', '|'),
      ('both null', $q$select public.set_race_results(9921501, 1, null, null)$q$, '22023', '|'),
      ('not an array', $q$select public.set_race_results(9921501, 1, null, '{"cust_id": 992150003, "position": 4}')$q$, '22023', '|'),
      ('null round', $q$select public.set_race_results(null, 1, null, '[{"cust_id": 992150003, "position": 4}]')$q$, '22023', '|'),
      ('race 0', $q$select public.set_race_results(9921501, 0, null, '[{"cust_id": 992150003, "position": 1}]')$q$, '22023', '|'),
      ('not in race', $q$select public.set_race_results(9921501, 2, null, '[{"cust_id": 992150004, "position": 1}]')$q$, 'P0002', '992150004|'),
      ('bad incident count', $q$select public.set_race_results(9921501, 1, '[{"cust_id": 992150003, "incidents": 3.5}]', null)$q$, '22023', '992150003|')
    ) c (label, sql, state, detail)
  loop
    perform positions_fixture.expect('B03 ' || v_case.label || ' state', positions_fixture.state_as(v_admin, v_case.sql), v_case.state);
    perform positions_fixture.expect('B03 ' || v_case.label || ' detail', positions_fixture.detail_as(v_admin, v_case.sql), v_case.detail);
  end loop;

  perform positions_fixture.expect('B03 over 200 entries',
    positions_fixture.state_as(v_admin, format('select public.set_race_results(9921501, 1, null, %L)',
      (select jsonb_agg(jsonb_build_object('cust_id', 992150100 + g, 'position', 1)) from generate_series(1, 201) g)::text)),
    '22023');
  perform positions_fixture.expect('B03 a bad entry refuses the whole save',
    positions_fixture.state_as(v_admin,
      $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150001, "position": 2}, {"cust_id": 992150002, "position": 9}]')$q$),
    '22023');
  perform positions_fixture.expect('B03 nothing written', positions_fixture.slots(1), '-,-,-,-,-');
  perform positions_fixture.expect('B03 no pins', positions_fixture.pins(1), 'none');

  perform positions_fixture.expect('B03 4.0 saves as 4',
    positions_fixture.save(1, '[{"cust_id": 992150003, "position": 4.0}]') ->> 'positions_changed', '1');
  perform positions_fixture.expect('B03 4.0 pin', positions_fixture.pins(1), '3:4');
  raise notice 'ok B03 bad input';
end $$;
rollback to savepoint fixture;

-- B04 A move from 3rd to 5th shifts 4th and 5th up (FR1.2, FR1.4) ----------------------------------------
do $$
declare
  v_reply jsonb;
begin
  v_reply := positions_fixture.save(1, '[{"cust_id": 992150003, "position": 5}]');
  perform positions_fixture.expect('B04 reply positions', v_reply ->> 'positions_changed', '1');
  perform positions_fixture.expect('B04 reply incidents', v_reply ->> 'incidents_changed', '0');
  perform positions_fixture.expect('B04 reply has scoring_issue', v_reply ? 'scoring_issue', true);
  perform positions_fixture.expect('B04 pin', positions_fixture.pins(1), '3:5');
  perform positions_fixture.expect('B04 slots', positions_fixture.slots(1), '-,-,5,3,4');
  perform positions_fixture.expect('B04 finish_position unchanged',
    (select string_agg(finish_position::text, ',' order by cust_id) from public.curated_race_results
     where subsession_id = 9921501 and race_number = 1), '1,2,3,4,5');
  perform positions_fixture.expect('B04 adjusted_by',
    (select adjusted_by::text from public.race_position_adjustments), 'eeeeeeee-0000-0000-0000-0000000021a1');
  perform positions_fixture.expect('B04 race 2 untouched', positions_fixture.slots(2), '-,-');

  -- The page sends the slot it showed: the moved driver at 5 and a shifted driver at 3 are no-ops.
  v_reply := positions_fixture.save(1, '[{"cust_id": 992150003, "position": 5}, {"cust_id": 992150004, "position": 3}]');
  perform positions_fixture.expect('B04 same slots change nothing', v_reply ->> 'positions_changed', '0');
  perform positions_fixture.expect('B04 shifted driver gets no pin', positions_fixture.pins(1), '3:5');
  raise notice 'ok B04 move';
end $$;
rollback to savepoint fixture;

-- B05 Back to the imported position removes the pin (FR1.6) ------------------------------------------------
do $$
begin
  perform positions_fixture.save(1, '[{"cust_id": 992150003, "position": 5}]');
  perform positions_fixture.expect('B05 revert changed',
    positions_fixture.save(1, '[{"cust_id": 992150003, "position": 3}]') ->> 'positions_changed', '1');
  perform positions_fixture.expect('B05 no pin', positions_fixture.pins(1), 'none');
  perform positions_fixture.expect('B05 import order', positions_fixture.slots(1), '-,-,-,-,-');
  raise notice 'ok B05 revert';
end $$;
rollback to savepoint fixture;

-- B06 A swap in one save, and a pinned driver moved on ---------------------------------------------------
do $$
begin
  perform positions_fixture.save(1, '[{"cust_id": 992150001, "position": 2}, {"cust_id": 992150002, "position": 1}]');
  perform positions_fixture.expect('B06 swap pins', positions_fixture.pins(1), '1:2,2:1');
  perform positions_fixture.expect('B06 swap slots', positions_fixture.slots(1), '2,1,-,-,-');

  -- Swapped back in one save: both pins go.
  perform positions_fixture.save(1, '[{"cust_id": 992150001, "position": 1}, {"cust_id": 992150002, "position": 2}]');
  perform positions_fixture.expect('B06 swapped back', positions_fixture.pins(1) || ' ' || positions_fixture.slots(1),
    'none -,-,-,-,-');

  perform positions_fixture.save(1, '[{"cust_id": 992150005, "position": 1}]');
  perform positions_fixture.expect('B06 5th to 1st', positions_fixture.slots(1), '2,3,4,5,1');
  perform positions_fixture.save(1, '[{"cust_id": 992150005, "position": 2}]');
  perform positions_fixture.expect('B06 then to 2nd', positions_fixture.pins(1) || ' ' || positions_fixture.slots(1),
    '5:2 -,3,4,5,2');
  raise notice 'ok B06 swap';
end $$;
rollback to savepoint fixture;

-- B07 Two moved drivers can't share a slot; a move back that needs a pin keeps one ---------------------------
do $$
declare
  v_admin text := 'eeeeeeee-0000-0000-0000-0000000021a1';
  v_clash text := $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150002, "position": 4}]')$q$;
  v_back text := $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150001, "position": 1}]')$q$;
begin
  perform positions_fixture.save(1, '[{"cust_id": 992150001, "position": 4}]');
  perform positions_fixture.expect('B07 clash state', positions_fixture.state_as(v_admin, v_clash), '23505');
  perform positions_fixture.expect('B07 clash detail', positions_fixture.detail_as(v_admin, v_clash), '992150002|');
  perform positions_fixture.expect('B07 clash in one save',
    positions_fixture.state_as(v_admin,
      $q$select public.set_race_results(9921501, 1, null, '[{"cust_id": 992150003, "position": 3}, {"cust_id": 992150005, "position": 3}]')$q$),
    '23505');
  perform positions_fixture.expect('B07 nothing written', positions_fixture.pins(1), '1:4');

  -- Yo Fifth pinned in 1st: Yo Hidden can't go back to 1st.
  perform positions_fixture.save(1, '[{"cust_id": 992150001, "position": 3}, {"cust_id": 992150005, "position": 1}]');
  perform positions_fixture.expect('B07 back into a pinned slot', positions_fixture.state_as(v_admin, v_back), '23505');
  raise notice 'ok B07 clashes';
end $$;
rollback to savepoint fixture;

do $$
begin
  -- Yo Fourth to 1st and Yo Third to 5th: Fourth 1, Hidden 2, Driver 3, Fifth 4, Third 5.
  perform positions_fixture.save(1, '[{"cust_id": 992150004, "position": 1}, {"cust_id": 992150003, "position": 5}]');
  perform positions_fixture.expect('B07 two moves', positions_fixture.slots(1), '2,3,5,1,4');
  -- Yo Third back to 3rd: without a pin it would fill the free slots in import order and land 4th.
  perform positions_fixture.save(1, '[{"cust_id": 992150003, "position": 3}]');
  perform positions_fixture.expect('B07 move back lands where asked', positions_fixture.slots(1), '2,4,-,1,-');
  perform positions_fixture.expect('B07 move back keeps a pin at its own slot', positions_fixture.pins(1), '3:3,4:1');
  perform positions_fixture.expect('B07 no original for a pin at its own slot',
    (select coalesce(original_position::text, 'null') from public.curated_race_results_shown
     where subsession_id = 9921501 and race_number = 1 and cust_id = 992150003), 'null');
  raise notice 'ok B07 move back with a pin';
end $$;
rollback to savepoint fixture;

-- B08 Incident counts and positions in one transaction (NFR3) ----------------------------------------------
do $$
declare
  v_admin text := 'eeeeeeee-0000-0000-0000-0000000021a1';
  v_reply jsonb;
begin
  v_reply := positions_fixture.save(1, '[{"cust_id": 992150003, "position": 5}]',
    '[{"cust_id": 992150002, "incidents": 7}]');
  perform positions_fixture.expect('B08 both counted',
    (v_reply ->> 'incidents_changed') || '/' || (v_reply ->> 'positions_changed'), '1/1');
  perform positions_fixture.expect('B08 count saved',
    (select incidents from public.curated_race_results where subsession_id = 9921501 and race_number = 1
       and cust_id = 992150002), 7);
  perform positions_fixture.expect('B08 position saved', positions_fixture.slots(1), '-,-,5,3,4');

  perform positions_fixture.expect('B08 bad position refuses the incident change',
    positions_fixture.state_as(v_admin,
      $q$select public.set_race_results(9921501, 1, '[{"cust_id": 992150002, "incidents": 1}]', '[{"cust_id": 992150001, "position": 9}]')$q$),
    '22023');
  perform positions_fixture.expect('B08 count unchanged',
    (select incidents from public.curated_race_results where subsession_id = 9921501 and race_number = 1
       and cust_id = 992150002), 7);

  v_reply := positions_fixture.save(1, '[]', '[{"cust_id": 992150002, "incidents": 2}]');
  perform positions_fixture.expect('B08 incidents only',
    (v_reply ->> 'incidents_changed') || '/' || (v_reply ->> 'positions_changed'), '1/0');
  perform positions_fixture.expect('B08 positions kept', positions_fixture.pins(1), '3:5');
  raise notice 'ok B08 one transaction';
end $$;
rollback to savepoint fixture;

-- B09 The re-import trigger (FR3) --------------------------------------------------------------------------
do $$
begin
  -- The same import again: the pin stays and the order is rebuilt row by row.
  perform positions_fixture.save(1, '[{"cust_id": 992150003, "position": 5}]');
  perform positions_fixture.reimport('{"1": 1, "2": 2, "3": 3, "4": 4, "5": 5}');
  perform positions_fixture.expect('B09 same import: pin kept', positions_fixture.pins(1), '3:5');
  perform positions_fixture.expect('B09 same import: slots', positions_fixture.slots(1), '-,-,5,3,4');

  -- A shorter import: the pin keeps its slot and the others fill the rest.
  perform positions_fixture.reimport('{"1": 1, "2": 2, "3": 3, "4": 4}');
  perform positions_fixture.expect('B09 shorter import: slots', positions_fixture.slots(1), '-,-,5,3');

  -- A driver missing from the import: the pin stays, unused, and the rest is the import order.
  perform positions_fixture.reimport('{"1": 1, "2": 2, "4": 3, "5": 4}');
  perform positions_fixture.expect('B09 missing: pin kept', positions_fixture.pins(1), '3:5');
  perform positions_fixture.expect('B09 missing: import order', positions_fixture.slots(1), '-,-,-,-');

  -- The import now puts Yo Third 5th: the pin goes, and nothing stays shifted.
  perform positions_fixture.reimport('{"1": 1, "2": 2, "4": 3, "5": 4, "3": 5}');
  perform positions_fixture.expect('B09 agree: pin dropped', positions_fixture.pins(1), 'none');
  perform positions_fixture.expect('B09 agree: import order', positions_fixture.slots(1), '-,-,-,-,-');
  raise notice 'ok B09 re-import';
end $$;
rollback to savepoint fixture;

-- B10 The view shows the imported position of a moved driver only (NFR2, FR2) -------------------------------
do $$
begin
  perform positions_fixture.save(1, '[{"cust_id": 992150001, "position": 4}, {"cust_id": 992150005, "position": 2}]');
  perform positions_fixture.expect('B10 anon sees the hidden driver masked with the imported position',
    positions_fixture.text_as('anon',
      $q$select display_name || '/' || (cust_id = 992150001) || '/' || adjusted_position || '/' || original_position
         from public.curated_race_results_shown where subsession_id = 9921501 and race_number = 1 and display_name = 'Hidden Driver'$q$),
    'Hidden Driver/false/4/1');
  perform positions_fixture.expect('B10 anon sees a moved driver''s imported position',
    positions_fixture.text_as('anon',
      $q$select adjusted_position || '/' || original_position from public.curated_race_results_shown
         where subsession_id = 9921501 and race_number = 1 and cust_id = 992150005$q$),
    '2/5');
  perform positions_fixture.expect('B10 a shifted driver has no original',
    positions_fixture.text_as('anon',
      $q$select adjusted_position || '/' || coalesce(original_position::text, 'null') from public.curated_race_results_shown
         where subsession_id = 9921501 and race_number = 1 and cust_id = 992150002$q$),
    '1/null');
  perform positions_fixture.expect('B10 who and when are not in the view',
    (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'curated_race_results_shown'
       and column_name in ('adjusted_by', 'adjusted_at')),
    0::bigint);
  perform positions_fixture.expect('B10 original_position is the last column',
    (select column_name::text from information_schema.columns
     where table_schema = 'public' and table_name = 'curated_race_results_shown'
     order by ordinal_position desc limit 1),
    'original_position');
  raise notice 'ok B10 view';
end $$;
rollback to savepoint fixture;

-- B11 Settings and grants (NFR1) ---------------------------------------------------------------------------
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array['public.set_race_results(bigint, integer, jsonb, jsonb)',
    'private.apply_race_positions(bigint, integer)', 'private.reapply_race_positions()'] loop
    perform positions_fixture.expect('B11 definer with an empty search_path: ' || v_fn,
      (select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = v_fn::regprocedure),
      true);
  end loop;
  perform positions_fixture.expect('B11 anon cannot execute',
    has_function_privilege('anon', 'public.set_race_results(bigint, integer, jsonb, jsonb)', 'execute'), false);
  perform positions_fixture.expect('B11 authenticated can execute',
    has_function_privilege('authenticated', 'public.set_race_results(bigint, integer, jsonb, jsonb)', 'execute'), true);
  perform positions_fixture.expect('B11 nobody calls the private functions',
    has_function_privilege('authenticated', 'private.apply_race_positions(bigint, integer)', 'execute')
      or has_function_privilege('authenticated', 'private.reapply_race_positions()', 'execute')
      or has_function_privilege('anon', 'private.apply_race_positions(bigint, integer)', 'execute'),
    false);
  perform positions_fixture.expect('B11 RLS on',
    (select relrowsecurity from pg_class where oid = 'public.race_position_adjustments'::regclass), true);
  perform positions_fixture.expect('B11 no write grants',
    has_table_privilege('authenticated', 'public.race_position_adjustments', 'insert')
      or has_table_privilege('authenticated', 'public.race_position_adjustments', 'update')
      or has_table_privilege('authenticated', 'public.race_position_adjustments', 'delete')
      or has_table_privilege('anon', 'public.race_position_adjustments', 'select'),
    false);
  perform positions_fixture.expect('B11 view options',
    (select reloptions @> array['security_barrier=true'] and not (reloptions @> array['security_invoker=true'])
     from pg_class where oid = 'public.curated_race_results_shown'::regclass),
    true);
  perform positions_fixture.expect('B11 view is read-only for anon',
    has_table_privilege('anon', 'public.curated_race_results_shown', 'update'), false);
  perform positions_fixture.expect('B11 one slot per driver per race',
    (select count(*) from pg_constraint
     where conrelid = 'public.race_position_adjustments'::regclass and contype = 'u'), 1::bigint);
  raise notice 'ok B11 settings and grants';
end $$;
rollback to savepoint fixture;

rollback;
