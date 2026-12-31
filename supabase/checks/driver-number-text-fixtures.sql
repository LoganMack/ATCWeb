-- Driver number text fixtures for 20261231120000_driver_number_text.sql: numbers that keep their leading zeroes
-- while 4, 04 and 004 stay one number. Saves with and without a text, uniqueness for drivers and within a
-- season, the Inactive takeover, a mismatched text, website and Discord sign-ups, approval, the readers
-- (masked for hidden drivers), the grants, the Spotter Guide fingerprint, and past seasons
-- keeping their number when the current one changes (N01-N13).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/driver-number-text-fixtures.sql
--
-- Same conventions as the other fixtures (supabase/checks/README.md): number_fixture.expect() raises naming the
-- case; one transaction, rolled back at the end; each case is undone with `rollback to savepoint fixture`.
--
-- Base data: drivers Zed Four #04, Nia Nought #00, Ida Idle #007 (Inactive) and Pia Plain #12. Users: the admin,
-- n and m (unlinked), h (linked to Zed Four, who hides their name) and p (linked to Pia Plain).

begin;

set local client_min_messages = notice;

create schema number_fixture;

create function number_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'driver number text fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- The first text value p_sql returns as p_who ('postgres', 'anon', 'service_role' or an account id), or
-- 'error <SQLSTATE> <message>'.
create function number_fixture.text_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  if p_who in ('anon', 'service_role') then
    perform set_config('request.jwt.claims', json_build_object('role', p_who)::text, true);
    perform set_config('role', p_who, true);
  elsif p_who <> 'postgres' then
    perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  return 'error ' || sqlstate || ' ' || sqlerrm;
end;
$$;

-- The SQLSTATE p_sql fails with as postgres, or 'ok'.
create function number_fixture.state(p_sql text) returns text
  language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- 'number/text' of a driver, '-' for none.
create function number_fixture.held(p_name text) returns text language sql as
  $$ select coalesce(car_number::text, '-') || '/' || coalesce(car_number_text, '-') from public.drivers where name = p_name $$;

-- Base data ------------------------------------------------------------------------------------

update public.scoring_settings set triggers_enabled = false;

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (991, 'Active'), (992, 'New'), (993, 'Inactive')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 991, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.drivers (id, name, car_number, car_number_text, status_id, class_id, is_ai)
select v.id::uuid, v.name, v.num, v.txt, (select id from public.driver_statuses where name = v.status),
       (select id from public.driver_classes where name = 'Alpha'), false
from (values
  ('62000000-0000-4000-8000-000000000001', 'Zed Four', 4, '04', 'Active'),
  ('62000000-0000-4000-8000-000000000002', 'Nia Nought', 0, '00', 'Active'),
  ('62000000-0000-4000-8000-000000000003', 'Ida Idle', 7, '007', 'Inactive'),
  ('62000000-0000-4000-8000-000000000004', 'Pia Plain', 12, null, 'Active')
) v (id, name, num, txt, status);

insert into public.seasons (id, number, name) values
  ('63000000-0000-4000-8000-000000000001', 9981, 'Nt A'),
  ('63000000-0000-4000-8000-000000000002', 9982, 'Nt B');

-- The auth.users insert creates unlinked profiles, and only an admin may link one, so they are re-inserted.
insert into auth.users (id, email) values
  ('61000000-0000-4000-8000-000000000001', 'nt-admin@example.test'),
  ('61000000-0000-4000-8000-000000000002', 'nt-n@example.test'),
  ('61000000-0000-4000-8000-000000000003', 'nt-m@example.test'),
  ('61000000-0000-4000-8000-000000000004', 'nt-h@example.test'),
  ('61000000-0000-4000-8000-000000000005', 'nt-p@example.test');
delete from public.profiles where id::text like '61000000-0000-4000-8000-00000000000_';
insert into public.profiles (id, role, display_name, driver_id) values
  ('61000000-0000-4000-8000-000000000001', 'admin', 'Nt Admin', null),
  ('61000000-0000-4000-8000-000000000002', 'driver', 'Nt N', null),
  ('61000000-0000-4000-8000-000000000003', 'driver', 'Nt M', null),
  ('61000000-0000-4000-8000-000000000004', 'driver', 'Nt H', '62000000-0000-4000-8000-000000000001'),
  ('61000000-0000-4000-8000-000000000005', 'driver', 'Nt P', '62000000-0000-4000-8000-000000000004');
insert into public.account_settings (profile_id, hide_name) values ('61000000-0000-4000-8000-000000000004', true)
on conflict (profile_id) do update set hide_name = true;

grant usage on schema number_fixture to anon, authenticated, service_role;

savepoint fixture;

-- N01 A save that gives only a number (BR1.3) -----------------------------------------------------
do $$
begin
  perform number_fixture.expect('N01 insert without a text', number_fixture.held('Pia Plain'), '12/12');
  update public.drivers set car_number = 4 where name = 'Zed Four';
  perform number_fixture.expect('N01 the same number keeps its form', number_fixture.held('Zed Four'), '4/04');
  update public.drivers set bio = 'Nt bio' where name = 'Zed Four';
  perform number_fixture.expect('N01 another field', number_fixture.held('Zed Four'), '4/04');
  update public.drivers set car_number = 5 where name = 'Zed Four';
  perform number_fixture.expect('N01 a new number resets the form', number_fixture.held('Zed Four'), '5/5');
  update public.drivers set car_number = null where name = 'Zed Four';
  perform number_fixture.expect('N01 cleared', number_fixture.held('Zed Four'), '-/-');
  raise notice 'ok N01 saves without a text';
end $$;
rollback to savepoint fixture;

-- N02 The unique indexes see one number in any form (BR2.1) ---------------------------------------
do $$
declare
  c_driver constant text := 'update public.drivers set car_number = %s, car_number_text = %L where name = ''Pia Plain''';
  c_season constant text := 'insert into public.driver_season_car_numbers (driver_id, season_id, car_number, car_number_text) values (''62000000-0000-4000-8000-000000000004'', ''63000000-0000-4000-8000-000000000001'', %s, %L)';
  v_text text;
begin
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number, car_number_text) values
    ('62000000-0000-4000-8000-000000000001', '63000000-0000-4000-8000-000000000001', 4, '004'),
    ('62000000-0000-4000-8000-000000000002', '63000000-0000-4000-8000-000000000001', 0, '0');
  foreach v_text in array array['4', '04', '004', '0', '00', '000'] loop
    perform number_fixture.expect('N02 driver ' || v_text,
      number_fixture.state(format(c_driver, v_text::integer, v_text)), '23505');
    perform number_fixture.expect('N02 season ' || v_text,
      number_fixture.state(format(c_season, v_text::integer, v_text)), '23505');
  end loop;
  perform number_fixture.expect('N02 another season', number_fixture.state(
    'insert into public.driver_season_car_numbers (driver_id, season_id, car_number, car_number_text) values (''62000000-0000-4000-8000-000000000004'', ''63000000-0000-4000-8000-000000000002'', 4, ''04'')'), 'ok');
  raise notice 'ok N02 one number in any form';
end $$;
rollback to savepoint fixture;

-- N03 The admin's save: the clash, the driver's own form and the Inactive holder (BR2.1-BR2.3) ----
do $$
declare
  v_admin constant text := '61000000-0000-4000-8000-000000000001';
  v_text text;
begin
  foreach v_text in array array['4', '04', '004'] loop
    perform number_fixture.expect('N03 clash ' || v_text, number_fixture.text_as(v_admin, format(
      'select public.set_driver_car_number(''62000000-0000-4000-8000-000000000004'', 4, %L)::text', v_text)),
      'error 23505 Car #' || v_text || ' is already in use by Zed Four (Active)');
  end loop;
  foreach v_text in array array['004', '4', '04'] loop
    perform number_fixture.expect('N03 own form saved', number_fixture.text_as(v_admin, format(
      'select public.set_driver_car_number(''62000000-0000-4000-8000-000000000001'', 4, %L)::text', v_text)), '');
    perform number_fixture.expect('N03 own form ' || v_text, number_fixture.held('Zed Four'), '4/' || v_text);
  end loop;
  perform number_fixture.expect('N03 Inactive holder', number_fixture.text_as(v_admin,
    'select public.set_driver_car_number(''62000000-0000-4000-8000-000000000004'', 7, ''07'')::text'), '');
  perform number_fixture.expect('N03 taken over', number_fixture.held('Pia Plain'), '7/07');
  perform number_fixture.expect('N03 given up', number_fixture.held('Ida Idle'), '-/-');
  perform number_fixture.expect('N03 not an admin', left(number_fixture.text_as('61000000-0000-4000-8000-000000000002',
    'select public.set_driver_car_number(''62000000-0000-4000-8000-000000000004'', 8, ''08'')::text'), 11), 'error 42501');
  raise notice 'ok N03 the admin save';
end $$;
rollback to savepoint fixture;

-- N04 The calls the code on main makes, by name and without a text (NFR1) --------------------------
do $$
declare
  v_admin constant text := '61000000-0000-4000-8000-000000000001';
begin
  perform number_fixture.expect('N04 same number', number_fixture.text_as(v_admin,
    'select public.set_driver_car_number(p_driver_id => ''62000000-0000-4000-8000-000000000001'', p_car_number => 4)::text'), '');
  perform number_fixture.expect('N04 keeps the form', number_fixture.held('Zed Four'), '4/04');
  perform number_fixture.expect('N04 new number', number_fixture.text_as(v_admin,
    'select public.set_driver_car_number(p_driver_id => ''62000000-0000-4000-8000-000000000001'', p_car_number => 9)::text'), '');
  perform number_fixture.expect('N04 plain form', number_fixture.held('Zed Four'), '9/9');
  perform number_fixture.expect('N04 cleared', number_fixture.text_as(v_admin,
    'select public.set_driver_car_number(p_driver_id => ''62000000-0000-4000-8000-000000000001'', p_car_number => null)::text'), '');
  perform number_fixture.expect('N04 no number', number_fixture.held('Zed Four'), '-/-');
  perform number_fixture.expect('N04 one overload of each function',
    (select string_agg(proname || ' ' || c, ', ' order by proname) from (
      select p.proname, count(*) as c from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.proname in ('set_driver_car_number', 'submit_driver_signup', 'submit_signup_request', 'list_unlinked_drivers', 'spotter_render_jobs')
      group by p.proname) f),
    'list_unlinked_drivers 1, set_driver_car_number 1, spotter_render_jobs 1, submit_driver_signup 1, submit_signup_request 1');
  raise notice 'ok N04 calls without a text';
end $$;
rollback to savepoint fixture;

-- N05 A text that is not 1 to 3 digits, or reads as another number, is refused (BR1.1, BR1.2) ------
do $$
declare
  v_text text;
begin
  foreach v_text in array array['05', '', ' 4', '0004', '4a', '-4', '+4', '4.0'] loop
    perform number_fixture.expect('N05 driver [' || v_text || ']', number_fixture.state(format(
      'update public.drivers set car_number = 4, car_number_text = %L where name = ''Zed Four''', v_text)), '23514');
    perform number_fixture.expect('N05 season [' || v_text || ']', number_fixture.state(format(
      'insert into public.driver_season_car_numbers (driver_id, season_id, car_number, car_number_text) values (''62000000-0000-4000-8000-000000000001'', ''63000000-0000-4000-8000-000000000001'', 4, %L)', v_text)), '23514');
    perform number_fixture.expect('N05 sign-up [' || v_text || ']', number_fixture.state(format(
      'insert into public.signup_requests (discord_user_id, name, requested_numbers, requested_number_texts) values (''661'', ''Nt Bad'', ''{4}'', array[%L])', v_text)), '23514');
  end loop;
  perform number_fixture.expect('N05 a list of another length', number_fixture.state(
    'insert into public.signup_requests (discord_user_id, name, requested_numbers, requested_number_texts) values (''661'', ''Nt Bad'', ''{4,5}'', ''{04}'')'), '23514');
  perform number_fixture.expect('N05 more than 3 digits', number_fixture.state(
    'update public.drivers set car_number = 1000 where name = ''Zed Four'''), '23514');
  raise notice 'ok N05 mismatched texts';
end $$;
rollback to savepoint fixture;

-- N06 Season numbers: an old-style upsert, and the driver's own number changing (BR1.3, BR2.5) -----
do $$
declare
  c_old constant text := 'insert into public.driver_season_car_numbers (driver_id, season_id, car_number) values (''62000000-0000-4000-8000-000000000001'', ''63000000-0000-4000-8000-000000000001'', %s) on conflict (driver_id, season_id) do update set car_number = excluded.car_number';
  c_held constant text := 'select car_number || ''/'' || car_number_text from public.driver_season_car_numbers where driver_id = ''62000000-0000-4000-8000-000000000001''';
begin
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number, car_number_text)
  values ('62000000-0000-4000-8000-000000000001', '63000000-0000-4000-8000-000000000001', 4, '004');
  update public.drivers set car_number = 8, car_number_text = '08' where name = 'Zed Four';
  perform number_fixture.expect('N06 does not follow the driver', number_fixture.text_as('anon', c_held), '4/004');
  perform number_fixture.expect('N06 same number', number_fixture.state(format(c_old, 4)), 'ok');
  perform number_fixture.expect('N06 keeps its form', number_fixture.text_as('anon', c_held), '4/004');
  perform number_fixture.expect('N06 another number', number_fixture.state(format(c_old, 6)), 'ok');
  perform number_fixture.expect('N06 plain form', number_fixture.text_as('anon', c_held), '6/6');
  raise notice 'ok N06 season numbers';
end $$;
rollback to savepoint fixture;

-- N07 Website sign-up and approval keep the zeroes (FR1.2, BR4.1) ----------------------------------
do $$
declare
  v_admin constant text := '61000000-0000-4000-8000-000000000001';
  v_n constant text := '61000000-0000-4000-8000-000000000002';
  v_m constant text := '61000000-0000-4000-8000-000000000003';
  v_id text;
begin
  perform number_fixture.expect('N07 text of another number', number_fixture.text_as(v_n,
    'select public.submit_driver_signup(''Nt New'', 5, 2000, 660001, null, null, ''06'')::text'),
    'error P0001 INVALID: car_number: Enter a car number from 0 to 999');
  v_id := number_fixture.text_as(v_n, 'select public.submit_driver_signup(p_name => ''Nt New'', p_car_number => 5, p_irating => 2000, p_iracing_cust_id => 660001, p_car_number_text => ''05'')::text');
  perform number_fixture.expect('N07 stored', (select requested_numbers::text || requested_number_texts::text
    from public.signup_requests where id = v_id::uuid), '{5}{05}');
  perform number_fixture.expect('N07 pending state', number_fixture.text_as(v_n,
    'select (s -> ''request'' ->> ''car_number'') || ''/'' || (s -> ''request'' ->> ''car_number_text'') from public.my_link_state() s'), '5/05');
  perform number_fixture.expect('N07 asked for in another form', number_fixture.text_as(v_m,
    'select public.submit_driver_signup(''Nt Next'', 5, 2000, 660002, null, null, ''005'')::text'),
    'error P0001 CAR_NUMBER_REQUESTED: Car number 005 has already been asked for by another driver');
  perform number_fixture.expect('N07 held in another form', left(number_fixture.text_as(v_m,
    'select public.submit_driver_signup(''Nt Next'', 4, 2000, 660002, null, null, ''4'')::text'), 28), 'error P0001 CAR_NUMBER_TAKEN');
  perform number_fixture.expect('N07 approved', number_fixture.text_as(v_admin, format(
    'select (r ->> ''car_number'') || ''/'' || (r ->> ''car_number_text'') from public.approve_signup_request(%L, ''Nt New'', null, (select id from public.driver_classes where name = ''Alpha''), null) r', v_id)), '5/05');
  perform number_fixture.expect('N07 the new driver', number_fixture.held('Nt New'), '5/05');
  -- The call the code on main makes.
  v_id := number_fixture.text_as(v_m, 'select public.submit_driver_signup(p_name => ''Nt Next'', p_car_number => 6, p_irating => 2000, p_iracing_cust_id => 660002, p_nationality_1 => null, p_nationality_2 => null)::text');
  perform number_fixture.expect('N07 without a text', (select requested_number_texts::text
    from public.signup_requests where id = v_id::uuid), '{6}');
  raise notice 'ok N07 website sign-up';
end $$;
rollback to savepoint fixture;

-- N08 The Discord bot's sign-up (FR1.2, BR4.1, BR4.2) ----------------------------------------------
do $$
declare
  v_admin constant text := '61000000-0000-4000-8000-000000000001';
  c_approve constant text := 'select (r ->> ''car_number'') || ''/'' || (r ->> ''car_number_text'') from public.approve_signup_request((select id from public.signup_requests where discord_user_id = %L), %L, null, (select id from public.driver_classes where name = ''Alpha''), %L) r';
  v jsonb;
begin
  v := number_fixture.text_as('service_role',
    'select public.submit_signup_request(''662'', ''nt'', ''Nt Bot'', ''{4,7,12}'', null, ''{004,07,12}'')::text')::jsonb;
  perform number_fixture.expect('N08 assigned', concat_ws('/', v ->> 'assigned_number', v ->> 'assigned_number_text'), '7/07');
  perform number_fixture.expect('N08 taken', v -> 'taken', '[{"number": 4, "number_text": "004", "holder": "Zed Four"}]'::jsonb);
  perform number_fixture.expect('N08 approved in its form', number_fixture.text_as(v_admin, format(c_approve, '662', 'Nt Bot', null)), '7/07');
  perform number_fixture.expect('N08 the Inactive holder gave it up', number_fixture.held('Ida Idle'), '-/-');

  v := number_fixture.text_as('service_role',
    'select public.submit_signup_request(p_discord_user_id => ''663'', p_discord_username => ''nt'', p_name => ''Nia Nought'', p_numbers => ''{0,33}'', p_iracing_cust_id => null)::text')::jsonb;
  perform number_fixture.expect('N08 without texts', concat_ws('/', v ->> 'assigned_number', v ->> 'assigned_number_text'), '0/0');
  perform number_fixture.expect('N08 a returning driver keeps their form', number_fixture.text_as(v_admin,
    format(c_approve, '663', 'Nia Nought', '62000000-0000-4000-8000-000000000002')), '0/00');

  perform number_fixture.expect('N08 all taken', number_fixture.text_as('service_role',
    'select public.submit_signup_request(''664'', null, ''Nt Late'', ''{4}'', null, ''{04}'') ->> ''status'''), 'all_taken');
  perform number_fixture.expect('N08 mismatch', number_fixture.text_as('service_role',
    'select public.submit_signup_request(''664'', null, ''Nt Late'', ''{40}'', null, ''{04}'')::text'), 'error P0001 invalid: each number must match its text');
  insert into public.signup_requests (discord_user_id, name, requested_numbers, requested_number_texts)
  values ('665', 'Nt Stuck', '{4,12}', '{04,012}');
  perform number_fixture.expect('N08 none free names the forms', number_fixture.text_as(v_admin, format(c_approve, '665', 'Nt Stuck', null)),
    'error P0001 None of the requested numbers (04, 012) is free any more — reject this sign-up instead');
  raise notice 'ok N08 Discord sign-up';
end $$;
rollback to savepoint fixture;

-- N09 The readers return the form, and hidden drivers stay masked (FR3, NFR4) ----------------------
do $$
declare
  c_shown constant text := 'select concat_ws(''|'', name, car_number, car_number_text) from public.drivers_shown where id = ''62000000-0000-4000-8000-000000000001''';
begin
  perform number_fixture.expect('N09 hidden for anon', number_fixture.text_as('anon', c_shown), 'Hidden Driver|4|04');
  perform number_fixture.expect('N09 hidden for a member', number_fixture.text_as('61000000-0000-4000-8000-000000000002', c_shown), 'Hidden Driver|4|04');
  perform number_fixture.expect('N09 shown to the admin', number_fixture.text_as('61000000-0000-4000-8000-000000000001', c_shown), 'Zed Four|4|04');
  perform number_fixture.expect('N09 the base table stays closed', number_fixture.text_as('anon', 'select count(*)::text from public.drivers'), '0');
  perform number_fixture.expect('N09 the linking list', number_fixture.text_as('61000000-0000-4000-8000-000000000002',
    'select string_agg(name || '' '' || car_number || ''/'' || car_number_text, '', '') from public.list_unlinked_drivers()'),
    'Ida Idle 7/007, Nia Nought 0/00');
  raise notice 'ok N09 the readers';
end $$;
rollback to savepoint fixture;

-- N10 Incidents list cars as typed, ordered by number ----------------------------------------------
do $$
begin
  update public.drivers set car_number = 10, car_number_text = '010' where name = 'Nia Nought';
  insert into public.curated_rounds (subsession_id, start_time, track_name) values (9998101, now() - interval '1 day', 'Nt Park');
  insert into public.incident_reports (id, subsession_id, session, lap, turn, description, status) values
    ('64000000-0000-4000-8000-000000000001', 9998101, 'race:1', 3, '2', 'Contact', 'open');
  insert into public.incident_report_drivers (report_id, driver_id) values
    ('64000000-0000-4000-8000-000000000001', '62000000-0000-4000-8000-000000000001'),
    ('64000000-0000-4000-8000-000000000001', '62000000-0000-4000-8000-000000000002'),
    ('64000000-0000-4000-8000-000000000001', '62000000-0000-4000-8000-000000000004');
  perform number_fixture.expect('N10 the public list', number_fixture.text_as('anon',
    'select involved_cars::text from public.incident_submissions(9998101)'), '{04,010,12}');
  perform number_fixture.expect('N10 my incidents', number_fixture.text_as('61000000-0000-4000-8000-000000000005',
    'select involved_cars::text from public.my_incidents()'), '{04,010}');
  raise notice 'ok N10 incidents';
end $$;
rollback to savepoint fixture;

-- N11 Who may call each recreated function, unchanged ----------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('public.set_driver_car_number(uuid, integer, text)', false, true, true),
      ('public.submit_driver_signup(text, integer, integer, bigint, text, text, text)', false, true, true),
      ('public.submit_signup_request(text, text, text, integer[], bigint, text[])', false, false, true),
      ('public.approve_signup_request(uuid, text, bigint, integer, uuid)', false, true, true),
      ('public.list_unlinked_drivers()', false, true, true),
      ('public.my_link_state()', false, true, true),
      ('public.my_incidents()', false, true, true),
      ('public.incident_submissions(bigint)', true, true, true),
      ('public.spotter_render_jobs()', false, false, true),
      ('private.number_texts_match(integer[], text[])', false, true, true),
      ('private.fill_car_number_text()', false, false, false),
      ('private.fill_requested_number_texts()', false, false, false)
    ) v (fn, anon, member, service)
  loop
    perform number_fixture.expect('N11 anon ' || r.fn, has_function_privilege('anon', r.fn, 'execute'), r.anon);
    perform number_fixture.expect('N11 signed in ' || r.fn, has_function_privilege('authenticated', r.fn, 'execute'), r.member);
    perform number_fixture.expect('N11 service role ' || r.fn, has_function_privilege('service_role', r.fn, 'execute'), r.service);
  end loop;
  raise notice 'ok N11 grants';
end $$;
rollback to savepoint fixture;

-- N12 Spotter Guide: a plain number keeps the fingerprint it had, a changed form asks for a new picture (BR5.1)
do $$
declare
  v_livery constant uuid := '65000000-0000-4000-8000-000000000001';
  c_plain constant text := md5('65000000-0000-4000-8000-000000000001|Audi RS3 LMS Gen2 TCR|12');
begin
  insert into storage.objects (bucket_id, name)
  select 'liveries', '61000000-0000-4000-8000-000000000005/' || v_livery || '/' || f
  from unnest(array['base.tga.gz', 'thumb', 'preview']) f;
  insert into public.liveries (id, profile_id, season_id, tga_name, tga_size, is_active, car_name) values
    (v_livery, '61000000-0000-4000-8000-000000000005', '63000000-0000-4000-8000-000000000001', 'p.tga', 100, true, 'Audi RS3 LMS Gen2 TCR');
  perform number_fixture.expect('N12 plain', (select car_number || ' ' || fingerprint from public.spotter_render_jobs()
    where livery_id = v_livery), '12 ' || c_plain);
  update public.drivers set car_number_text = '012' where name = 'Pia Plain';
  perform number_fixture.expect('N12 the driver''s form', (select car_number || ' ' || (fingerprint <> c_plain)::text
    from public.spotter_render_jobs() where livery_id = v_livery), '012 true');
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number)
  values ('62000000-0000-4000-8000-000000000004', '63000000-0000-4000-8000-000000000001', 12);
  perform number_fixture.expect('N12 the season''s own form wins', (select car_number || ' ' || fingerprint
    from public.spotter_render_jobs() where livery_id = v_livery), '12 ' || c_plain);
  raise notice 'ok N12 Spotter Guide pictures';
end $$;
rollback to savepoint fixture;

-- N13 Changing the current number leaves past seasons alone (20270103120000_keep_past_season_numbers.sql).
create function number_fixture.raced(p_round bigint, p_driver text, p_season uuid) returns void language plpgsql as $$
begin
  insert into public.curated_rounds (subsession_id, start_time, track_name, season_id) values (p_round, now(), 'Nt', p_season)
  on conflict do nothing;
  perform set_config('atc.scoring_writer', 'on', true);
  insert into public.race_score_results (subsession_id, race_number, driver_id, season_id, class_id, finish_position, classified, dsq,
    raw_position, raw_class_position, raw_finish_points, raw_class_points, raw_finesse_bonus, raw_pole_bonus,
    raw_aggression_bonus, raw_lap_led_bonus, raw_fewest_incidents_bonus, raw_fastest_lap_bonus,
    raw_sprint_sweep_bonus, raw_overall_total, raw_class_total, final_position, final_class_position,
    final_finish_points, final_class_points, final_finesse_bonus, final_pole_bonus, final_aggression_bonus,
    final_lap_led_bonus, final_fewest_incidents_bonus, final_fastest_lap_bonus, final_sprint_sweep_bonus,
    final_points_deduction, final_overall_total, final_class_total, penalised, scored_at)
  select p_round, 1, d.id, p_season, d.class_id, 1, true, false, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, now()
  from public.drivers d where d.name = p_driver;
  perform set_config('atc.scoring_writer', 'off', true);
end;
$$;
-- A driver's saved season numbers: '9971:04,9972:9'.
create function number_fixture.saved(p_driver text) returns text language sql as $$
  select coalesce(string_agg(s.number || ':' || n.car_number_text, ',' order by s.number), 'none')
  from public.driver_season_car_numbers n
  join public.seasons s on s.id = n.season_id join public.drivers d on d.id = n.driver_id
  where d.name = p_driver;
$$;

do $$
declare
  c_admin constant text := '61000000-0000-4000-8000-000000000001';
  s1 constant uuid := '66000000-0000-4000-8000-000000000001';
  s2 constant uuid := '66000000-0000-4000-8000-000000000002';
  s3 constant uuid := '66000000-0000-4000-8000-000000000003';
  s4 constant uuid := '66000000-0000-4000-8000-000000000004';
  v_set text := 'select public.set_driver_car_number((select id from public.drivers where name = %L), %s, %L)::text';
begin
  update public.seasons set is_current = false where is_current;
  insert into public.seasons (id, number, name, is_current) values
    (s1, 9971, 'ATC9971', false), (s2, 9972, 'ATC9972', false), (s3, 9973, 'ATC9973', false), (s4, 9974, 'ATC9974', true);
  perform number_fixture.raced(990001, 'Zed Four', s1);
  perform number_fixture.raced(990002, 'Zed Four', s2);
  perform number_fixture.raced(990003, 'Zed Four', s3);
  perform number_fixture.raced(990004, 'Zed Four', s4);
  perform number_fixture.raced(990001, 'Ida Idle', s1);
  -- Season 2 was only a test round; season 3 has a number of its own.
  insert into public.round_overrides (subsession_id, is_test) values (990002, true)
  on conflict (subsession_id) do update set is_test = true;
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number)
  select id, s3, 88 from public.drivers where name = 'Zed Four';
  -- Nia Nought never raced season 1, so her row for it means nothing.
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number)
  select id, s1, 4 from public.drivers where name = 'Nia Nought';

  perform number_fixture.expect('N13 changed', number_fixture.text_as(c_admin, format(v_set, 'Zed Four', 55, '55')), '');
  perform number_fixture.expect('N13 the old number stays, as typed', number_fixture.saved('Zed Four'), '9971:04,9973:88');
  perform number_fixture.expect('N13 a meaningless row made way', number_fixture.saved('Nia Nought'), 'none');
  perform number_fixture.text_as(c_admin, format(v_set, 'Zed Four', 88, '88'));
  perform number_fixture.text_as(c_admin, format(v_set, 'Zed Four', 90, '90'));
  perform number_fixture.expect('N13 a matching number is not followed', number_fixture.saved('Zed Four'), '9971:04,9973:88');

  -- Taken from an Inactive driver, who keeps it in the season they raced with it.
  perform number_fixture.expect('N13 taken', number_fixture.text_as(c_admin, format(v_set, 'Zed Four', 7, '7')), '');
  perform number_fixture.expect('N13 the holder', number_fixture.held('Ida Idle') || ' ' || number_fixture.saved('Ida Idle'), '-/- 9971:007');

  -- Someone who raced the season holds the number there: theirs stays.
  perform number_fixture.raced(990001, 'Pia Plain', s1);
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number)
  select id, s1, 12 from public.drivers where name = 'Nia Nought';
  perform number_fixture.raced(990001, 'Nia Nought', s1);
  perform number_fixture.expect('N13 a clash', number_fixture.text_as(c_admin, format(v_set, 'Pia Plain', 13, '13')), '');
  perform number_fixture.expect('N13 a clash saves nothing', number_fixture.saved('Pia Plain') || ' ' || number_fixture.saved('Nia Nought'), 'none 9971:12');
  raise notice 'ok N13 past seasons keep their number';
end $$;
rollback to savepoint fixture;

rollback;
