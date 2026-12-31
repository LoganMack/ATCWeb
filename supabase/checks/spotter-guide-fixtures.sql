-- Spotter Guide fixtures for 20261229120000_spotter_guide.sql and 20261230120000_spotter_guide_seasons.sql: closed tables and service-role-only functions;
-- the livery's car check and grants; which pictures are wanted (every livery with a car, a number, name not hidden,
-- still linked, not AI) and the season number winning over the primary one; saving a picture (missing file and
-- outdated fingerprint refused); the public view per caller; a changed number, car, active livery or hidden name
-- taking the picture down at once; the clean-up; the last-raced car; four liveries per season;
-- the newest livery standing in for an active one; and who raced in a season (S01-S12). Names, the active mark and
-- the guide's own list are in livery-names-and-limit-fixtures.sql.
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/spotter-guide-fixtures.sql
--
-- Same conventions as the other fixtures (supabase/checks/README.md): spotter_fixture.expect() raises naming the
-- case; one transaction, rolled back at the end; each case is undone with `rollback to savepoint fixture`.
--
-- Base data: driver Sg One #71 (account o) with two liveries in season Sg A, the first active and painted for
-- the Audi; driver Sg Two #72 (account t) with one livery, active and with no car.

begin;

set local client_min_messages = notice;
set local storage.allow_delete_query = 'true';

create schema spotter_fixture;

create function spotter_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'spotter guide fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- The first text value p_sql returns as p_who ('anon', 'service_role' or an account id), or 'error <SQLSTATE>'.
create function spotter_fixture.text_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  if p_who in ('anon', 'service_role') then
    perform set_config('request.jwt.claims', json_build_object('role', p_who)::text, true);
    perform set_config('role', p_who, true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  return 'error ' || sqlstate;
end;
$$;

grant usage on schema spotter_fixture to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('51000000-0000-4000-8000-000000000001', 'sg-one@example.test'),
  ('51000000-0000-4000-8000-000000000002', 'sg-two@example.test');

insert into public.driver_statuses (id, name)
select 881, 'Active' where not exists (select 1 from public.driver_statuses where name = 'Active');
insert into public.driver_classes (id, name, sort_order)
select 881, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.drivers (id, name, car_number, status_id, class_id)
select v.id::uuid, v.name, v.num, (select min(id) from public.driver_statuses), (select min(id) from public.driver_classes)
from (values
  ('52000000-0000-4000-8000-000000000001', 'Sg One', 71),
  ('52000000-0000-4000-8000-000000000002', 'Sg Two', 72)
) v(id, name, num);

-- The auth.users insert creates unlinked profiles, and only an admin may link one, so they are re-inserted.
delete from public.profiles where id in ('51000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002');
insert into public.profiles (id, role, driver_id) values
  ('51000000-0000-4000-8000-000000000001', 'driver', '52000000-0000-4000-8000-000000000001'),
  ('51000000-0000-4000-8000-000000000002', 'driver', '52000000-0000-4000-8000-000000000002');

insert into public.seasons (id, number, name, start_date) values
  ('53000000-0000-4000-8000-000000000001', 9971, 'Sg A', '2026-01-01');

insert into storage.objects (bucket_id, name)
select 'liveries', a || '/' || l || '/' || f
from (values
  ('51000000-0000-4000-8000-000000000001', '54000000-0000-4000-8000-000000000001'),
  ('51000000-0000-4000-8000-000000000001', '54000000-0000-4000-8000-000000000002'),
  ('51000000-0000-4000-8000-000000000002', '54000000-0000-4000-8000-000000000003')
) v(a, l), unnest(array['base.tga.gz', 'thumb', 'preview']) f;

insert into public.liveries (id, profile_id, season_id, tga_name, tga_size, is_active, car_name) values
  ('54000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', '53000000-0000-4000-8000-000000000001', 'a.tga', 100, true, 'Audi RS3 LMS Gen2 TCR'),
  ('54000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000001', '53000000-0000-4000-8000-000000000001', 'b.tga', 100, false, 'Honda Civic Type R TCR'),
  ('54000000-0000-4000-8000-000000000003', '51000000-0000-4000-8000-000000000002', '53000000-0000-4000-8000-000000000001', 'c.tga', 100, true, null);
update public.liveries set created_at = now() - interval '1 day' where id = '54000000-0000-4000-8000-000000000001';

-- 'number|car' of each picture still to make, and the first livery's fingerprint and picture file.
create function spotter_fixture.jobs() returns text language sql as
  $$ select coalesce(string_agg(car_number || '|' || car_name, ', ' order by car_number::integer, car_name), 'none') from public.spotter_render_jobs() $$;
create function spotter_fixture.fp() returns text language sql as
  $$ select fingerprint from private.spotter_wanted where livery_id = '54000000-0000-4000-8000-000000000001' $$;
create function spotter_fixture.make() returns boolean language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name, created_at)
  values ('spotter-cars', '54000000-0000-4000-8000-000000000001/' || spotter_fixture.fp() || '.webp', now() - interval '1 hour');
  return public.save_spotter_render('54000000-0000-4000-8000-000000000001', spotter_fixture.fp());
end;
$$;
create function spotter_fixture.shown() returns text language sql as
  $$ select spotter_fixture.text_as('anon', 'select coalesce(string_agg(car_number || ''|'' || car_name, '', ''), ''none'') from public.spotter_renders_shown') $$;
-- The car the guide shows first for driver One.
create function spotter_fixture.first() returns text language sql as
  $$ select spotter_fixture.text_as('anon', 'select car_name from public.spotter_liveries_shown where position = 1 and driver_id = ''52000000-0000-4000-8000-000000000001''') $$;

savepoint fixture;

do $$
declare
  v_who text;
begin
  foreach v_who in array array['anon', '51000000-0000-4000-8000-000000000001'] loop
    perform spotter_fixture.expect('S01 table ' || v_who, spotter_fixture.text_as(v_who, 'select count(*)::text from public.spotter_renders'), 'error 42501');
    perform spotter_fixture.expect('S01 jobs ' || v_who, spotter_fixture.text_as(v_who, 'select count(*)::text from public.spotter_render_jobs()'), 'error 42501');
    perform spotter_fixture.expect('S01 save ' || v_who, spotter_fixture.text_as(v_who, 'select public.save_spotter_render(gen_random_uuid(), ''x'')::text'), 'error 42501');
    perform spotter_fixture.expect('S01 clear ' || v_who, spotter_fixture.text_as(v_who, 'select count(*)::text from public.clear_stale_spotter_renders()'), 'error 42501');
    perform spotter_fixture.expect('S01 view ' || v_who, spotter_fixture.text_as(v_who, 'select count(*)::text from public.spotter_renders_shown'), '0');
  end loop;
  perform spotter_fixture.expect('S01 service role', spotter_fixture.text_as('service_role', 'select count(*)::text from public.spotter_render_jobs()'), '2');
  perform spotter_fixture.expect('S01 RLS', (select relrowsecurity from pg_class where oid = 'public.spotter_renders'::regclass), true);
  perform spotter_fixture.expect('S01 definers', (select count(*)::int from pg_proc where proname in ('spotter_render_jobs', 'save_spotter_render', 'clear_stale_spotter_renders') and prosecdef and proconfig = array['search_path=""']), 3);
  raise notice 'ok S01 closed table, service-role functions, open view';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform spotter_fixture.expect('S02 owner picks', spotter_fixture.text_as('51000000-0000-4000-8000-000000000002',
    'update public.liveries set car_name = ''Hyundai Veloster N TCR'' where id = ''54000000-0000-4000-8000-000000000003'' returning car_name'), 'Hyundai Veloster N TCR');
  perform spotter_fixture.expect('S02 unknown car', spotter_fixture.text_as('51000000-0000-4000-8000-000000000002',
    'update public.liveries set car_name = ''Tractor'' where id = ''54000000-0000-4000-8000-000000000003'' returning car_name'), 'error 23514');
  perform spotter_fixture.expect('S02 not their livery', spotter_fixture.text_as('51000000-0000-4000-8000-000000000002',
    'update public.liveries set car_name = ''Hyundai Veloster N TCR'' where id = ''54000000-0000-4000-8000-000000000001'' returning car_name'), null::text);
  raise notice 'ok S02 an owner picks one of the cars for their own livery';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform spotter_fixture.expect('S03 every livery, none without a car', spotter_fixture.jobs(), '71|Audi RS3 LMS Gen2 TCR, 71|Honda Civic Type R TCR');
  update public.liveries set car_name = 'Hyundai Elantra N TCR' where id = '54000000-0000-4000-8000-000000000003';
  perform spotter_fixture.expect('S03 car picked', spotter_fixture.jobs(), '71|Audi RS3 LMS Gen2 TCR, 71|Honda Civic Type R TCR, 72|Hyundai Elantra N TCR');
  insert into public.driver_season_car_numbers (driver_id, season_id, car_number)
  values ('52000000-0000-4000-8000-000000000002', '53000000-0000-4000-8000-000000000001', 172);
  perform spotter_fixture.expect('S03 season number wins', spotter_fixture.jobs(), '71|Audi RS3 LMS Gen2 TCR, 71|Honda Civic Type R TCR, 172|Hyundai Elantra N TCR');
  delete from public.driver_season_car_numbers where driver_id = '52000000-0000-4000-8000-000000000002';
  update public.drivers set car_number = null where id = '52000000-0000-4000-8000-000000000002';
  perform spotter_fixture.expect('S03 no number', spotter_fixture.jobs(), '71|Audi RS3 LMS Gen2 TCR, 71|Honda Civic Type R TCR');
  update public.drivers set is_ai = true where id = '52000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S03 AI', spotter_fixture.jobs(), 'none');
  raise notice 'ok S03 which pictures are wanted';
end $$;
rollback to savepoint fixture;

-- Unlinking is an admin's action; the guard is not what this case tests.
alter table public.profiles disable trigger user;
do $$
begin
  update public.profiles set driver_id = null where id = '51000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S04 unlinked', spotter_fixture.jobs(), 'none');
  raise notice 'ok S04 an unlinked account''s livery is not wanted';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_error text;
begin
  begin
    perform public.save_spotter_render('54000000-0000-4000-8000-000000000001', spotter_fixture.fp());
    v_error := 'none';
  exception when others then v_error := sqlerrm;
  end;
  perform spotter_fixture.expect('S05 file missing', v_error, 'invalid: upload the picture first');
  perform spotter_fixture.expect('S05 outdated', public.save_spotter_render('54000000-0000-4000-8000-000000000001', 'old'), false);
  perform spotter_fixture.expect('S05 saved', spotter_fixture.make(), true);
  perform spotter_fixture.expect('S05 only the other livery left', spotter_fixture.jobs(), '71|Honda Civic Type R TCR');
  perform spotter_fixture.expect('S05 shown to anon', spotter_fixture.shown(), '71|Audi RS3 LMS Gen2 TCR');
  raise notice 'ok S05 saving a picture';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform spotter_fixture.make();
  update public.drivers set car_number = 73 where id = '52000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S06 number changed', spotter_fixture.shown(), 'none');
  perform spotter_fixture.expect('S06 made again', spotter_fixture.jobs(), '73|Audi RS3 LMS Gen2 TCR, 73|Honda Civic Type R TCR');
  update public.drivers set car_number = 71 where id = '52000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S06 number back', spotter_fixture.shown(), '71|Audi RS3 LMS Gen2 TCR');
  update public.liveries set is_active = false where id = '54000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S06 no longer active: the newest stands in', spotter_fixture.shown(), 'none');
  perform spotter_fixture.expect('S06 the newest is wanted', spotter_fixture.jobs(), '71|Honda Civic Type R TCR');
  raise notice 'ok S06 a change takes the old picture down at once';
end $$;
rollback to savepoint fixture;

-- The picture shows the number as typed, so another form of the same number is another picture.
do $$
begin
  perform spotter_fixture.make();
  update public.drivers set car_number_text = '071' where id = '52000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S06 typed form changed', spotter_fixture.shown(), 'none');
  perform spotter_fixture.expect('S06 the job gives the typed form', spotter_fixture.jobs(), '071|Audi RS3 LMS Gen2 TCR, 071|Honda Civic Type R TCR');
  perform spotter_fixture.make();
  perform spotter_fixture.expect('S06 the page gets both', spotter_fixture.text_as('anon',
    'select car_number || ''/'' || car_number_text from public.spotter_renders_shown'), '71/071');
  raise notice 'ok S06 the typed form of a number';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform spotter_fixture.make();
  insert into public.account_settings (profile_id, hide_name) values ('51000000-0000-4000-8000-000000000001', true)
  on conflict (profile_id) do update set hide_name = true;
  perform spotter_fixture.expect('S07 hidden from anon', spotter_fixture.shown(), 'none');
  perform spotter_fixture.expect('S07 not made', spotter_fixture.jobs(), 'none');
  raise notice 'ok S07 a driver who hides their name has no picture';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_fp text := spotter_fixture.fp();
begin
  perform spotter_fixture.make();
  perform spotter_fixture.expect('S08 nothing stale', (select count(*)::int from public.clear_stale_spotter_renders()), 0);
  insert into storage.objects (bucket_id, name) values ('spotter-cars', 'just-uploaded.webp');
  delete from public.liveries where id = '54000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S08 a deleted livery''s file, not a fresh upload',
    (select string_agg(f, ',') from public.clear_stale_spotter_renders() f), '54000000-0000-4000-8000-000000000001/' || v_fp || '.webp');
  raise notice 'ok S08 the clean-up';
end $$;
rollback to savepoint fixture;

do $$
begin
  update public.drivers set iracing_cust_id = 990120001 where id = '52000000-0000-4000-8000-000000000001';
  insert into public.curated_rounds (subsession_id, start_time, track_name) values
    (9912001, '2026-01-01', 'Sg Track'), (9912002, '2026-02-01', 'Sg Track'), (9912003, '2026-03-01', 'Sg Track');
  insert into public.curated_race_results (subsession_id, race_number, cust_id, display_name, car_name, finish_position) values
    (9912001, 1, 990120001, 'Sg One', 'Honda Civic Type R TCR', 1),
    (9912002, 1, 990120001, 'Sg One', 'Honda Civic Type R TCR', 1),
    (9912002, 2, 990120001, 'Sg One', 'Hyundai Elantra N TCR', 1),
    (9912003, 1, 990120001, 'Sg One', 'Some Other Car', 1);
  perform spotter_fixture.expect('S09 last series car', spotter_fixture.text_as('anon',
    'select string_agg(car_name, '','') from public.driver_last_cars where driver_id = ''52000000-0000-4000-8000-000000000001'''), 'Hyundai Elantra N TCR');
  raise notice 'ok S09 the last series car raced';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_o text := '51000000-0000-4000-8000-000000000001';
  v_new text := 'insert into public.liveries (id, season_id, tga_name, tga_size, car_name) values (''54000000-0000-4000-8000-00000000000%s'', ''53000000-0000-4000-8000-000000000002'', ''n.tga'', 100, ''%s'') returning ''ok''';
begin
  insert into public.seasons (id, number, name, start_date) values ('53000000-0000-4000-8000-000000000002', 9972, 'Sg B', '2025-01-01');
  insert into storage.objects (bucket_id, name)
  select 'liveries', v_o || '/54000000-0000-4000-8000-00000000000' || n || '/' || f
  from generate_series(4, 9) n, unnest(array['base.tga.gz', 'thumb', 'preview']) f;
  perform spotter_fixture.expect('S10 four, two for one car', array[
    spotter_fixture.text_as(v_o, format(v_new, 4, 'Hyundai Veloster N TCR')),
    spotter_fixture.text_as(v_o, format(v_new, 5, 'Hyundai Elantra N TCR')),
    spotter_fixture.text_as(v_o, format(v_new, 6, 'Audi RS3 LMS Gen2 TCR')),
    spotter_fixture.text_as(v_o, format(v_new, 7, 'Audi RS3 LMS Gen2 TCR'))], array['ok', 'ok', 'ok', 'ok']);
  perform spotter_fixture.expect('S10 a fifth', spotter_fixture.text_as(v_o, format(v_new, 8, '[Legacy] Audi RS3 LMS TCR')), 'error P0001');
  perform spotter_fixture.expect('S10 moved into a full season', spotter_fixture.text_as(v_o,
    'update public.liveries set season_id = ''53000000-0000-4000-8000-000000000002'' where id = ''54000000-0000-4000-8000-000000000001'' returning ''ok'''), 'error P0001');
  perform spotter_fixture.expect('S10 changed to a car already there', spotter_fixture.text_as(v_o,
    'update public.liveries set car_name = ''Honda Civic Type R TCR'' where id = ''54000000-0000-4000-8000-000000000001'' returning ''ok'''), 'ok');
  delete from public.liveries where id = '54000000-0000-4000-8000-000000000007';
  perform spotter_fixture.expect('S10 moved once there is room', spotter_fixture.text_as(v_o,
    'update public.liveries set season_id = ''53000000-0000-4000-8000-000000000002'' where id = ''54000000-0000-4000-8000-000000000002'' returning ''ok'''), 'ok');
  raise notice 'ok S10 four liveries per season, any cars';
end $$;
rollback to savepoint fixture;

do $$
begin
  update public.liveries set is_active = false where id = '54000000-0000-4000-8000-000000000001';
  perform spotter_fixture.expect('S11 newest without an active one', spotter_fixture.first(), 'Honda Civic Type R TCR');
  update public.liveries set car_name = null where id = '54000000-0000-4000-8000-000000000002';
  perform spotter_fixture.expect('S11 one with a car', spotter_fixture.first(), 'Audi RS3 LMS Gen2 TCR');
  raise notice 'ok S11 the newest livery stands in for an active one';
end $$;
rollback to savepoint fixture;

do $$
begin
  update public.drivers set iracing_cust_id = 990120001 where id = '52000000-0000-4000-8000-000000000001';
  update public.drivers set iracing_cust_id = 990120002, is_ai = true where id = '52000000-0000-4000-8000-000000000002';
  insert into public.curated_rounds (subsession_id, start_time, track_name, season_id) values
    (9912001, '2026-01-01', 'Sg Track', '53000000-0000-4000-8000-000000000001'),
    (9912002, '2026-02-01', 'Sg Track', '53000000-0000-4000-8000-000000000001'),
    (9912003, '2026-03-01', 'Sg Track', null);
  insert into public.curated_race_results (subsession_id, race_number, cust_id, display_name, car_name, finish_position) values
    (9912001, 1, 990120001, 'Sg One', 'Honda Civic Type R TCR', 1),
    (9912002, 1, 990120001, 'Sg One', 'Hyundai Elantra N TCR', 1),
    (9912002, 2, 990120001, 'Sg One', 'Some Other Car', 1),
    (9912002, 2, 990120002, 'Sg Two', 'Some Other Car', 2),
    (9912003, 1, 990120001, 'Sg One', 'Honda Civic Type R TCR', 1);
  perform spotter_fixture.expect('S12 one row, last car, no AI or unlinked round', spotter_fixture.text_as('anon',
    'select string_agg(driver_id || '' '' || car_name, '','') from public.spotter_season_drivers where season_id = ''53000000-0000-4000-8000-000000000001'''), '52000000-0000-4000-8000-000000000001 Some Other Car');
  raise notice 'ok S12 who raced in a season';
end $$;
rollback to savepoint fixture;

rollback;
