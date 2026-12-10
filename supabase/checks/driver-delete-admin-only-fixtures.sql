-- Admin-only driver delete and prior-veterans fixtures for
-- 20261209120000_admin_only_driver_delete_and_prior_veterans.sql (intent 261209-driver-edit-season-leade;
-- rules BR5.3, BR5.4, BR7.3, BR9.5), cases D01-D04:
--   D01  Staff deleting a driver affects no row; Staff still update one (BR5.3, BR5.4).
--   D02  An Admin deleting a driver affects one row (BR5.3).
--   D03  anon can call prior_veteran_driver_ids; it returns uuids only, and of the fixture drivers only the
--        veteran (3 rounds in an earlier championship season). Exhibition-only, two-appearance,
--        non-championship and later-season drivers are not veterans (BR7.3, BR9.5).
--   D04  The function is security definer with an empty search_path, and PUBLIC cannot execute it.
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/driver-delete-admin-only-fixtures.sql
--
-- Same conventions as staff-broadcaster-fixtures.sql (supabase/checks/README.md): every assertion calls
-- delete_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each case
-- runs after `savepoint fixture` and is undone with `rollback to savepoint fixture`. Callers are impersonated
-- with request.jwt.claims and `set local role`.
--
-- Base data: drivers Vic Veteran (3 rounds in Zd ATC9871), Ed Exhibition (3 exhibition rounds there), Tim Two
-- (2 rounds there), Cup Carl (3 rounds in the non-championship Zd Cup), Lou Later (3 rounds in the later
-- ATC9873) and Del Delete (no results). Accounts: admin and staff.

begin;

set local client_min_messages = notice;

create schema delete_fixture;

create function delete_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'driver delete fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- The number of rows p_sql changed (an update or delete RLS filters out changes none).
create function delete_fixture.affected(p_sql text) returns bigint
  language plpgsql as $$
declare
  v bigint;
begin
  execute p_sql;
  get diagnostics v = row_count;
  return v;
end;
$$;

-- Acts as p_user for the rest of the transaction.
create function delete_fixture.claims(p_user uuid) returns void
  language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- One score row in p_round for p_driver, raw and final alike.
create function delete_fixture.result(p_round bigint, p_driver uuid) returns void
  language plpgsql as $$
begin
  perform set_config('atc.scoring_writer', 'on', true);
  insert into public.race_score_results (
    subsession_id, race_number, driver_id, season_id, class_id, team_id, finish_position, classified, dsq,
    raw_position, raw_class_position, raw_finish_points, raw_class_points, raw_finesse_bonus, raw_pole_bonus,
    raw_aggression_bonus, raw_lap_led_bonus, raw_fewest_incidents_bonus, raw_fastest_lap_bonus,
    raw_sprint_sweep_bonus, raw_overall_total, raw_class_total,
    final_position, final_class_position, final_finish_points, final_class_points, final_finesse_bonus,
    final_pole_bonus, final_aggression_bonus, final_lap_led_bonus, final_fewest_incidents_bonus,
    final_fastest_lap_bonus, final_sprint_sweep_bonus, final_points_deduction, final_overall_total,
    final_class_total, penalised, scored_at)
  select p_round, 1, p_driver, c.season_id, k.id, null, 1, true, false,
    1, 1, 0, 10, 0, 0, 0, 0, 0, 0, 0, 10, 10,
    1, 1, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 10, 10,
    false, now()
  from public.curated_rounds c, public.driver_classes k
  where c.subsession_id = p_round and k.name = 'Alpha';
  perform set_config('atc.scoring_writer', 'off', true);
end;
$$;

grant usage on schema delete_fixture to anon, authenticated;
grant execute on all functions in schema delete_fixture to anon, authenticated;

-- Base data ------------------------------------------------------------------------------------

-- No scoring or round-stats side effects from the rows below.
update public.scoring_settings set triggers_enabled = false;

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (987, 'Active')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 987, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.seasons (id, number, name) values
  ('bbbbbbbb-0000-0000-0000-000000009871', 9871, 'ATC9871'),
  ('bbbbbbbb-0000-0000-0000-000000009872', 9872, 'ATC9872'),
  ('bbbbbbbb-0000-0000-0000-000000009873', 9873, 'ATC9873'),
  ('bbbbbbbb-0000-0000-0000-000000009870', 9870, 'Zd Cup');

insert into public.drivers (id, name, car_number, status_id, class_id, is_ai)
select v.id::uuid, v.name, v.car, (select id from public.driver_statuses where name = 'Active'),
       (select id from public.driver_classes where name = 'Alpha'), false
from (values
  ('99999999-0000-0000-0000-000000009801', 'Vic Veteran', 9801),
  ('99999999-0000-0000-0000-000000009802', 'Ed Exhibition', 9802),
  ('99999999-0000-0000-0000-000000009803', 'Tim Two', 9803),
  ('99999999-0000-0000-0000-000000009804', 'Cup Carl', 9804),
  ('99999999-0000-0000-0000-000000009805', 'Lou Later', 9805),
  ('99999999-0000-0000-0000-000000009806', 'Del Delete', 9806)
) v (id, name, car);

insert into public.curated_rounds (subsession_id, start_time, track_name, season_id, round_number)
select v.id, now() - make_interval(days => 100 - v.id::integer % 100), 'Zd Park', v.season::uuid, v.round
from (values
  (9987001, 'bbbbbbbb-0000-0000-0000-000000009871', 1),
  (9987002, 'bbbbbbbb-0000-0000-0000-000000009871', 2),
  (9987003, 'bbbbbbbb-0000-0000-0000-000000009871', 3),
  (9987004, 'bbbbbbbb-0000-0000-0000-000000009871', 4),
  (9987005, 'bbbbbbbb-0000-0000-0000-000000009871', 5),
  (9987006, 'bbbbbbbb-0000-0000-0000-000000009871', 6),
  (9987007, 'bbbbbbbb-0000-0000-0000-000000009870', 1),
  (9987008, 'bbbbbbbb-0000-0000-0000-000000009870', 2),
  (9987009, 'bbbbbbbb-0000-0000-0000-000000009870', 3),
  (9987010, 'bbbbbbbb-0000-0000-0000-000000009873', 1),
  (9987011, 'bbbbbbbb-0000-0000-0000-000000009873', 2),
  (9987012, 'bbbbbbbb-0000-0000-0000-000000009873', 3)
) v (id, season, round);

-- Rounds 4-5 of ATC9871 are exhibition and round 6 a test round.
insert into public.round_overrides (subsession_id, is_exhibition, is_test) values
  (9987004, true, false), (9987005, true, false), (9987006, false, true);

select delete_fixture.result(r, '99999999-0000-0000-0000-000000009801') from unnest(array[9987001, 9987002, 9987003]::bigint[]) r;
select delete_fixture.result(r, '99999999-0000-0000-0000-000000009802') from unnest(array[9987004, 9987005, 9987006]::bigint[]) r;
select delete_fixture.result(r, '99999999-0000-0000-0000-000000009803') from unnest(array[9987001, 9987002]::bigint[]) r;
select delete_fixture.result(r, '99999999-0000-0000-0000-000000009804') from unnest(array[9987007, 9987008, 9987009]::bigint[]) r;
select delete_fixture.result(r, '99999999-0000-0000-0000-000000009805') from unnest(array[9987010, 9987011, 9987012]::bigint[]) r;

-- Accounts (the auth.users insert creates a 'driver' profile; both are re-inserted with their roles).
insert into auth.users (id, email, raw_user_meta_data) values
  ('eeeeeeee-0000-0000-0000-000000009801', 'delete-admin@example.test', '{"display_name":"Delete Admin"}'),
  ('eeeeeeee-0000-0000-0000-000000009802', 'delete-staff@example.test', '{"display_name":"Delete Staff"}');
delete from public.profiles where id in ('eeeeeeee-0000-0000-0000-000000009801', 'eeeeeeee-0000-0000-0000-000000009802');
insert into public.profiles (id, role, display_name, driver_id) values
  ('eeeeeeee-0000-0000-0000-000000009801', 'admin', 'Delete Admin', null),
  ('eeeeeeee-0000-0000-0000-000000009802', 'staff', 'Delete Staff', null);

savepoint fixture;

-- D01 Staff cannot delete a driver, but still edit one (BR5.3, BR5.4) -----------------------------------
do $$
declare
  v_delete bigint;
  v_update bigint;
begin
  perform delete_fixture.claims('eeeeeeee-0000-0000-0000-000000009802');
  set local role authenticated;
  v_delete := delete_fixture.affected($q$delete from public.drivers where id = '99999999-0000-0000-0000-000000009806'$q$);
  v_update := delete_fixture.affected($q$update public.drivers set bio = 'Edited by Staff'
    where id = '99999999-0000-0000-0000-000000009806'$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform delete_fixture.expect('D01 staff deletes a driver', v_delete, 0::bigint);
  perform delete_fixture.expect('D01 staff still updates a driver', v_update, 1::bigint);
  perform delete_fixture.expect('D01 the driver is still there',
    (select count(*) from public.drivers where id = '99999999-0000-0000-0000-000000009806'), 1::bigint);
  raise notice 'ok D01 staff delete refused';
end $$;
rollback to savepoint fixture;

-- D02 An Admin can delete a driver (BR5.3) ---------------------------------------------------------------
do $$
declare
  v_delete bigint;
begin
  perform delete_fixture.claims('eeeeeeee-0000-0000-0000-000000009801');
  set local role authenticated;
  v_delete := delete_fixture.affected($q$delete from public.drivers where id = '99999999-0000-0000-0000-000000009806'$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform delete_fixture.expect('D02 admin deletes a driver', v_delete, 1::bigint);
  perform delete_fixture.expect('D02 the driver is gone',
    (select count(*) from public.drivers where id = '99999999-0000-0000-0000-000000009806'), 0::bigint);
  raise notice 'ok D02 admin delete';
end $$;
rollback to savepoint fixture;

-- D03 anon reads the prior veterans: ids only, the veteran only (BR7.3, BR9.5) ---------------------------
do $$
declare
  v_ids text;
  v_later text;
begin
  set local role anon;
  select string_agg(v::text, ',' order by v::text) into v_ids
  from public.prior_veteran_driver_ids('bbbbbbbb-0000-0000-0000-000000009872') v
  where v::text like '99999999-0000-0000-0000-00000000980%';
  -- From the later season, Vic and Ed's ATC9871 still counts, Tim's two rounds do not.
  select string_agg(v::text, ',' order by v::text) into v_later
  from public.prior_veteran_driver_ids('bbbbbbbb-0000-0000-0000-000000009873') v
  where v::text like '99999999-0000-0000-0000-00000000980%';
  reset role;
  perform delete_fixture.expect('D03 veterans before ATC9872', v_ids, '99999999-0000-0000-0000-000000009801');
  perform delete_fixture.expect('D03 veterans before ATC9873', v_later, '99999999-0000-0000-0000-000000009801');
  perform delete_fixture.expect('D03 the function returns uuids only',
    pg_get_function_result('public.prior_veteran_driver_ids(uuid)'::regprocedure), 'SETOF uuid');
  perform delete_fixture.expect('D03 an unknown season has no veterans',
    (select count(*) from public.prior_veteran_driver_ids('bbbbbbbb-0000-0000-0000-00000000ffff')), 0::bigint);
  raise notice 'ok D03 prior veterans';
end $$;
rollback to savepoint fixture;

-- D04 Definer, empty search_path, no PUBLIC execute (BR9.5) -------------------------------------------------
do $$
begin
  perform delete_fixture.expect('D04 security definer',
    (select prosecdef from pg_proc where oid = 'public.prior_veteran_driver_ids(uuid)'::regprocedure), true);
  perform delete_fixture.expect('D04 empty search_path',
    (select array_to_string(proconfig, ',') from pg_proc where oid = 'public.prior_veteran_driver_ids(uuid)'::regprocedure),
    'search_path=""');
  perform delete_fixture.expect('D04 PUBLIC cannot execute',
    (select count(*) from information_schema.routine_privileges
     where routine_schema = 'public' and routine_name = 'prior_veteran_driver_ids' and grantee = 'PUBLIC'),
    0::bigint);
  perform delete_fixture.expect('D04 anon can execute',
    has_function_privilege('anon', 'public.prior_veteran_driver_ids(uuid)', 'execute'), true);
  raise notice 'ok D04 function security';
end $$;
rollback to savepoint fixture;

rollback;
