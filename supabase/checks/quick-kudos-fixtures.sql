-- Quick kudos fixtures for 20261222130000_quick_kudos.sql: the two new functions' settings and grants; a
-- one-click kudos with no lap or turn, naming the driver and the giver's own car with is_giver set; a repeat
-- click returning the same kudos; the refusals (signed out, own driver, a driver not in the round, a race
-- the round did not run); the author filling in details and nobody else being able to; submit_kudos setting
-- is_giver; is_giver readable through the public kudos_drivers read; and the author's undo (Q01-Q09).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/quick-kudos-fixtures.sql
--
-- Same conventions as lap-charts-fixtures.sql (supabase/checks/README.md): every assertion calls
-- kudos_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each case
-- runs after `savepoint fixture` and is undone with `rollback to savepoint fixture`. Callers are impersonated
-- with request.jwt.claims and the role setting.
--
-- Base data: drivers Qk Giver #71 (linked to account g), Qk Visible #72 and Qk Absent #73 (not in the
-- round). Accounts g and o (no driver). Round 9923001 at Qk Park with race 1 for Giver and Visible.

begin;

set local client_min_messages = notice;

create schema kudos_fixture;

create function kudos_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'quick kudos fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

create function kudos_fixture.become(p_who text) returns void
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

create function kudos_fixture.reset() returns void
  language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- The first text value p_sql returns as p_who, or 'error: <message>'.
create function kudos_fixture.text_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  perform kudos_fixture.become(p_who);
  execute p_sql into v;
  perform kudos_fixture.reset();
  return v;
exception when others then
  return 'error: ' || sqlerrm;
end;
$$;

grant usage on schema kudos_fixture to anon, authenticated;
grant execute on all functions in schema kudos_fixture to anon, authenticated;

-- Base data ------------------------------------------------------------------------------------

update public.scoring_settings set triggers_enabled = false;

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (871, 'Active')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 871, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.seasons (id, number, name) values ('bbbbbbbb-0000-0000-0000-000000000871', 9871, 'Qk Season');
insert into public.teams (id, name) values ('77777777-0000-0000-0000-000000000871', 'Qk Team');

insert into public.drivers (id, name, car_number, status_id, class_id, is_ai)
select v.id::uuid, v.name, v.car, (select id from public.driver_statuses where name = 'Active'),
       (select id from public.driver_classes where name = 'Alpha'), false
from (values
  ('99999999-0000-0000-0000-000000000871', 'Qk Giver', 71),
  ('99999999-0000-0000-0000-000000000872', 'Qk Visible', 72),
  ('99999999-0000-0000-0000-000000000873', 'Qk Absent', 73)
) v (id, name, car);

insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000871', 'qk-g@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000872', 'qk-o@example.invalid');
delete from public.profiles where id = 'eeeeeeee-0000-0000-0000-000000000871';
insert into public.profiles (id, role, driver_id) values
  ('eeeeeeee-0000-0000-0000-000000000871', 'driver', '99999999-0000-0000-0000-000000000871');
insert into public.profiles (id, role) values ('eeeeeeee-0000-0000-0000-000000000872', 'driver')
  on conflict (id) do nothing;

insert into public.curated_rounds (subsession_id, start_time, track_name, season_id, round_number) values
  (9923001, '2026-12-01 18:00+00', 'Qk Park', 'bbbbbbbb-0000-0000-0000-000000000871', 1);

select set_config('atc.scoring_writer', 'on', true);
insert into public.race_score_results (
  subsession_id, race_number, driver_id, season_id, class_id, team_id, finish_position, classified, dsq,
  raw_position, raw_class_position, raw_finish_points, raw_class_points, raw_finesse_bonus, raw_pole_bonus,
  raw_aggression_bonus, raw_lap_led_bonus, raw_fewest_incidents_bonus, raw_fastest_lap_bonus,
  raw_sprint_sweep_bonus, raw_overall_total, raw_class_total,
  final_position, final_class_position, final_finish_points, final_class_points, final_finesse_bonus,
  final_pole_bonus, final_aggression_bonus, final_lap_led_bonus, final_fewest_incidents_bonus,
  final_fastest_lap_bonus, final_sprint_sweep_bonus, final_points_deduction, final_overall_total,
  final_class_total, penalised, scored_at)
select 9923001, 1, v.driver_id::uuid, 'bbbbbbbb-0000-0000-0000-000000000871', k.id,
  '77777777-0000-0000-0000-000000000871', v.pos, true, false,
  v.pos, v.pos, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  v.pos, v.pos, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  false, now()
from (values ('99999999-0000-0000-0000-000000000871', 1), ('99999999-0000-0000-0000-000000000872', 2)) v (driver_id, pos),
  public.driver_classes k
where k.name = 'Alpha';
select set_config('atc.scoring_writer', 'off', true);

savepoint fixture;

-- Q01 Settings and grants: definers, search_path set, signed-in callers only -------------------------------
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array['public.give_quick_kudos(bigint,text,uuid)',
                              'public.update_kudos_details(uuid,text,integer,text,text,text,uuid[])'] loop
    perform kudos_fixture.expect('Q01 security definer: ' || v_fn,
      (select prosecdef from pg_proc where oid = v_fn::regprocedure), true);
    perform kudos_fixture.expect('Q01 search_path set: ' || v_fn,
      (select coalesce('search_path=public' = any (proconfig), false) from pg_proc where oid = v_fn::regprocedure), true);
    perform kudos_fixture.expect('Q01 no execute for anon: ' || v_fn,
      has_function_privilege('anon', v_fn::regprocedure, 'execute'), false);
    perform kudos_fixture.expect('Q01 execute for authenticated: ' || v_fn,
      has_function_privilege('authenticated', v_fn::regprocedure, 'execute'), true);
  end loop;
  raise notice 'ok Q01 settings and grants';
end $$;

-- Q02 A quick kudos: no lap or turn, the driver plus the giver's own car, is_giver on the giver's car -------
do $$
declare
  v_id text;
begin
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
    $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000872')::text$q$);
  perform kudos_fixture.expect('Q02 lap and turn empty',
    (select (lap is null and turn is null)::text from public.kudos where id = v_id::uuid), 'true');
  perform kudos_fixture.expect('Q02 cars with the giver flag',
    (select string_agg(d.name || ':' || kd.is_giver::text, ',' order by d.car_number)
     from public.kudos_drivers kd join public.drivers d on d.id = kd.driver_id where kd.kudos_id = v_id::uuid),
    'Qk Giver:true,Qk Visible:false');
  -- Q03 One per driver per session: a second click returns the first kudos.
  perform kudos_fixture.expect('Q03 repeat returns the same kudos',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
      $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000872')::text$q$), v_id);
  perform kudos_fixture.expect('Q03 still one kudos',
    (select count(*)::int from public.kudos where subsession_id = 9923001), 1);
  -- Q07 is_giver is readable through the public kudos_drivers read.
  perform kudos_fixture.expect('Q07 anon reads is_giver',
    kudos_fixture.text_as('anon', format(
      $q$select string_agg(is_giver::text, ',' order by is_giver) from public.kudos_drivers where kudos_id = %L$q$, v_id)),
    'false,true');
  raise notice 'ok Q02 Q03 Q07 quick kudos';
end $$;
rollback to savepoint fixture;

-- Q04 Refusals ---------------------------------------------------------------------------------------------
do $$
declare
  v_id text;
begin
  perform kudos_fixture.expect('Q04 anon cannot call it',
    left(kudos_fixture.text_as('anon',
      $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000872')::text$q$), 24),
    'error: permission denied');
  perform kudos_fixture.expect('Q04 own driver',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
      $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000871')::text$q$),
    'error: cannot give yourself kudos');
  perform kudos_fixture.expect('Q04 a driver not in the round',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
      $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000873')::text$q$),
    'error: no valid cars');
  perform kudos_fixture.expect('Q04 a race the round did not run',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
      $q$select public.give_quick_kudos(9923001, 'race:2', '99999999-0000-0000-0000-000000000872')::text$q$),
    'error: invalid session');
  -- Given first, counted after: one query can't see rows its own function call inserts.
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000872',
    $q$select public.give_quick_kudos(9923001, 'qualifying:0', '99999999-0000-0000-0000-000000000871')::text$q$);
  perform kudos_fixture.expect('Q04 an unlinked account gives kudos with one car',
    (select count(*)::int from public.kudos_drivers where kudos_id = v_id::uuid), 1);
  raise notice 'ok Q04 refusals';
end $$;
rollback to savepoint fixture;

-- Q05 The author fills in details; nobody else can -----------------------------------------------------------
do $$
declare
  v_id text;
begin
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
    $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000872')::text$q$);
  perform kudos_fixture.expect('Q05 another account is refused',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000872', format(
      $q$select public.update_kudos_details(%L, 'race:1', 4, 'T3', null, null,
         array['99999999-0000-0000-0000-000000000872'::uuid])::text$q$, v_id)),
    'error: not your kudos');
  perform kudos_fixture.expect('Q05 a missing turn is refused',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871', format(
      $q$select public.update_kudos_details(%L, 'race:1', 4, ' ', null, null,
         array['99999999-0000-0000-0000-000000000872'::uuid])::text$q$, v_id)),
    'error: invalid turn');
  perform kudos_fixture.expect('Q05 the author saves',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871', format(
      $q$select public.update_kudos_details(%L, 'race:1', 4, ' T3 ', 'Great move', 'https://example.test/c',
         array['99999999-0000-0000-0000-000000000872'::uuid, '99999999-0000-0000-0000-000000000871'::uuid,
               '99999999-0000-0000-0000-000000000873'::uuid])::text$q$, v_id)),
    v_id);
  perform kudos_fixture.expect('Q05 details stored',
    (select concat_ws('|', session, lap::text, turn, description, clip_url) from public.kudos where id = v_id::uuid),
    'race:1|4|T3|Great move|https://example.test/c');
  perform kudos_fixture.expect('Q05 cars replaced, the absent driver dropped',
    (select string_agg(d.name || ':' || kd.is_giver::text, ',' order by d.car_number)
     from public.kudos_drivers kd join public.drivers d on d.id = kd.driver_id where kd.kudos_id = v_id::uuid),
    'Qk Giver:true,Qk Visible:false');
  raise notice 'ok Q05 details';
end $$;
rollback to savepoint fixture;

-- Q06 submit_kudos (the full form) sets is_giver ---------------------------------------------------------------
do $$
declare
  v_id text;
begin
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
    $q$select public.submit_kudos(9923001, 'race:1', 2, 'T1', null, null,
       array['99999999-0000-0000-0000-000000000871'::uuid, '99999999-0000-0000-0000-000000000872'::uuid])::text$q$);
  perform kudos_fixture.expect('Q06 is_giver from the full form',
    (select string_agg(d.name || ':' || kd.is_giver::text, ',' order by d.car_number)
     from public.kudos_drivers kd join public.drivers d on d.id = kd.driver_id where kd.kudos_id = v_id::uuid),
    'Qk Giver:true,Qk Visible:false');
  raise notice 'ok Q06 submit_kudos is_giver';
end $$;
rollback to savepoint fixture;

-- Q08 Undo: the author deletes the quick kudos (the existing author-or-admin policy) --------------------------
do $$
declare
  v_id text;
begin
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871',
    $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000872')::text$q$);
  perform kudos_fixture.expect('Q08 another account deletes nothing',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000872', format(
      $q$with d as (delete from public.kudos where id = %L returning id) select count(*)::text from d$q$, v_id)),
    '0');
  perform kudos_fixture.expect('Q08 the author undoes it',
    kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000871', format(
      $q$with d as (delete from public.kudos where id = %L returning id) select count(*)::text from d$q$, v_id)),
    '1');
  perform kudos_fixture.expect('Q08 its cars went with it',
    (select count(*)::int from public.kudos_drivers where kudos_id = v_id::uuid), 0);
  raise notice 'ok Q08 undo';
end $$;
rollback to savepoint fixture;

-- Q09 A giver with no linked driver: every car is_giver false, never null (all three functions) ---------------
do $$
declare
  v_id text;
begin
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000872',
    $q$select public.give_quick_kudos(9923001, 'race:1', '99999999-0000-0000-0000-000000000871')::text$q$);
  perform kudos_fixture.expect('Q09 quick kudos with no linked driver',
    (select string_agg(d.name || ':' || coalesce(kd.is_giver::text, 'null'), ',' order by d.car_number)
     from public.kudos_drivers kd join public.drivers d on d.id = kd.driver_id where kd.kudos_id = v_id::uuid),
    'Qk Giver:false');
  perform kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000872', format(
    $q$select public.update_kudos_details(%L, 'race:1', 3, 'T2', null, null,
       array['99999999-0000-0000-0000-000000000871'::uuid, '99999999-0000-0000-0000-000000000872'::uuid])::text$q$, v_id));
  perform kudos_fixture.expect('Q09 details with no linked driver',
    (select string_agg(coalesce(kd.is_giver::text, 'null'), ',') from public.kudos_drivers kd where kd.kudos_id = v_id::uuid),
    'false,false');
  v_id := kudos_fixture.text_as('eeeeeeee-0000-0000-0000-000000000872',
    $q$select public.submit_kudos(9923001, 'race:1', 1, 'T1', null, null,
       array['99999999-0000-0000-0000-000000000871'::uuid])::text$q$);
  perform kudos_fixture.expect('Q09 full form with no linked driver',
    (select string_agg(coalesce(kd.is_giver::text, 'null'), ',') from public.kudos_drivers kd where kd.kudos_id = v_id::uuid),
    'false');
  raise notice 'ok Q09 giver with no linked driver';
end $$;
rollback to savepoint fixture;

rollback;
