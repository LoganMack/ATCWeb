-- Livery name, limit and active-mark fixtures for 20270101120000_livery_names_and_limit.sql: four per season on upload
-- and on a move, with a season already over it kept whole; the first livery of a season active and later ones not;
-- the newest taking over when the active one is deleted or moved, and nothing when an account goes; Set Active by the
-- owner and by others; no direct write of the mark; names (length, trimming, owner only, never in the fingerprint);
-- clearing a name as an Admin, Staff or a driver; the guide's list per caller, in order, without a hidden driver; and
-- the grants (L01-L10). Then, for 20270101130000_admin_driver_liveries.sql, what a full Admin may do for a driver and
-- Staff and other drivers may not: rows, files, the active mark, and the same limit (L11, L12). Last, for
-- 20270102120000_driver_only_liveries.sql, liveries kept for a driver without an account, and handing them over (L13-L16).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/livery-names-and-limit-fixtures.sql
--
-- Same conventions as the other fixtures (supabase/checks/README.md): livery_fixture.expect() raises naming the case;
-- one transaction, rolled back at the end; each case is undone with `rollback to savepoint fixture`.
--
-- Base data: account o (driver Lv One #81) with liveries 1, 2 and 3 in season A, uploaded in that order; account t
-- (driver Lv Two #82) with none; an Admin and a Staff account; an empty season B.

begin;

set local client_min_messages = notice;
set local storage.allow_delete_query = 'true';

create schema livery_fixture;

create function livery_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'livery fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

create function livery_fixture.who(p_who text) returns text language sql immutable as $$
  select case p_who
    when 'o' then '71000000-0000-4000-8000-000000000001'
    when 't' then '71000000-0000-4000-8000-000000000002'
    when 'admin' then '71000000-0000-4000-8000-000000000003'
    when 'staff' then '71000000-0000-4000-8000-000000000004'
    when 'new' then '71000000-0000-4000-8000-000000000005'
  end;
$$;
create function livery_fixture.lid(n integer) returns uuid language sql immutable as
  $$ select ('74000000-0000-4000-8000-00000000000' || n)::uuid $$;
create function livery_fixture.season(p text) returns uuid language sql immutable as
  $$ select ('73000000-0000-4000-8000-00000000000' || case p when 'A' then 1 else 2 end)::uuid $$;

-- The first text value p_sql returns as p_who ('anon' or a name above), or 'error <SQLSTATE>'.
create function livery_fixture.text_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  if p_who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('role', 'anon', true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', livery_fixture.who(p_who), 'role', 'authenticated')::text, true);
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

grant usage on schema livery_fixture to anon, authenticated;

-- An upload as its owner; 'ok' or the error.
create function livery_fixture.upload(p_who text, n integer, p_season text) returns text language sql as $$
  select livery_fixture.text_as(p_who, format(
    'insert into public.liveries (id, season_id, tga_name, tga_size, car_name) values (%L, %L, ''x.tga'', 100, ''Audi RS3 LMS Gen2 TCR'') returning ''ok''',
    livery_fixture.lid(n), livery_fixture.season(p_season)));
$$;
create function livery_fixture.move(p_who text, n integer, p_season text) returns text language sql as $$
  select livery_fixture.text_as(p_who, format('update public.liveries set season_id = %L where id = %L returning ''ok''',
    livery_fixture.season(p_season), livery_fixture.lid(n)));
$$;
-- A season's liveries by number, the active one starred: '1*,2,3'.
create function livery_fixture.marks(p_season text) returns text language sql as $$
  select coalesce(string_agg(right(l.id::text, 1) || case when l.is_active then '*' else '' end, ',' order by l.id), 'none')
  from public.liveries l where l.season_id = livery_fixture.season(p_season);
$$;

insert into auth.users (id, email)
select livery_fixture.who(w)::uuid, 'lv-' || w || '@example.test' from unnest(array['o', 't', 'admin', 'staff']) w;

insert into public.driver_statuses (id, name)
select 871, 'Active' where not exists (select 1 from public.driver_statuses where name = 'Active');
insert into public.driver_classes (id, name, sort_order)
select 871, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');
insert into public.drivers (id, name, car_number, status_id, class_id)
select v.id::uuid, v.name, v.num, (select min(id) from public.driver_statuses), (select min(id) from public.driver_classes)
from (values
  ('72000000-0000-4000-8000-000000000001', 'Lv One', 81),
  ('72000000-0000-4000-8000-000000000002', 'Lv Two', 82)
) v(id, name, num);

-- The auth.users insert creates unlinked profiles, and only an admin may link one, so they are re-inserted.
delete from public.profiles where id::text like '71000000-%';
insert into public.profiles (id, role, driver_id) values
  (livery_fixture.who('o')::uuid, 'driver', '72000000-0000-4000-8000-000000000001'),
  (livery_fixture.who('t')::uuid, 'driver', '72000000-0000-4000-8000-000000000002'),
  (livery_fixture.who('admin')::uuid, 'admin', null),
  (livery_fixture.who('staff')::uuid, 'staff', null);

insert into public.seasons (id, number, name, start_date) values
  (livery_fixture.season('A'), 9981, 'Lv A', '2026-01-01'),
  (livery_fixture.season('B'), 9982, 'Lv B', '2026-06-01');

insert into storage.objects (bucket_id, name)
select 'liveries', livery_fixture.who(w) || '/' || livery_fixture.lid(n) || '/' || f
from unnest(array['o', 't']) w, generate_series(1, 9) n, unnest(array['base.tga.gz', 'thumb', 'preview']) f;

do $$
begin
  for n in 1..3 loop
    perform livery_fixture.expect('base upload ' || n, livery_fixture.upload('o', n, 'A'), 'ok');
    update public.liveries set created_at = now() - make_interval(days => 10 - n) where id = livery_fixture.lid(n);
  end loop;
end $$;

savepoint fixture;

do $$
begin
  perform livery_fixture.expect('L01 the fourth', livery_fixture.upload('o', 4, 'A'), 'ok');
  perform livery_fixture.expect('L01 the fifth', livery_fixture.upload('o', 5, 'A'), 'error P0001');
  perform livery_fixture.expect('L01 another season', livery_fixture.upload('o', 5, 'B'), 'ok');
  perform livery_fixture.expect('L01 a move into a full season', livery_fixture.move('o', 5, 'A'), 'error P0001');
  perform livery_fixture.expect('L01 another account', livery_fixture.upload('t', 6, 'A'), 'ok');
  raise notice 'ok L01 four per account and season';
end $$;
rollback to savepoint fixture;

-- A season from before the limit: five liveries, written without the trigger.
do $$
begin
  perform livery_fixture.upload('o', 4, 'A');
  alter table public.liveries disable trigger liveries_before_write;
  insert into public.liveries (id, profile_id, folder, driver_id, season_id, tga_name, tga_size)
  values (livery_fixture.lid(5), livery_fixture.who('o')::uuid, livery_fixture.who('o')::uuid, '72000000-0000-4000-8000-000000000001', livery_fixture.season('A'), 'x.tga', 100);
  alter table public.liveries enable trigger liveries_before_write;
  perform livery_fixture.expect('L02 a rename still works', livery_fixture.text_as('o',
    format('update public.liveries set name = ''Old'' where id = %L returning name', livery_fixture.lid(5))), 'Old');
  perform livery_fixture.expect('L02 all kept', livery_fixture.marks('A'), '1*,2,3,4,5');
  perform livery_fixture.expect('L02 no more', livery_fixture.upload('o', 6, 'A'), 'error P0001');
  raise notice 'ok L02 a season already over the limit';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform livery_fixture.expect('L03 first active, later ones not', livery_fixture.marks('A'), '1*,2,3');
  perform livery_fixture.expect('L03 moved to an empty season', livery_fixture.move('o', 2, 'B'), 'ok');
  perform livery_fixture.expect('L03 active there', livery_fixture.marks('B'), '2*');
  perform livery_fixture.expect('L03 the old season keeps its own', livery_fixture.marks('A'), '1*,3');
  perform livery_fixture.move('o', 1, 'B');
  perform livery_fixture.expect('L03 the active one arrives inactive', livery_fixture.marks('B'), '1,2*');
  perform livery_fixture.expect('L03 the one left takes over', livery_fixture.marks('A'), '3*');
  raise notice 'ok L03 the active mark on arrival';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform livery_fixture.text_as('o', format('delete from public.liveries where id = %L returning ''ok''', livery_fixture.lid(2)));
  perform livery_fixture.expect('L04 an inactive one deleted', livery_fixture.marks('A'), '1*,3');
  perform livery_fixture.upload('o', 2, 'A');
  update public.liveries set created_at = now() - interval '1 day' where id in (livery_fixture.lid(2), livery_fixture.lid(3));
  perform livery_fixture.text_as('o', format('delete from public.liveries where id = %L returning ''ok''', livery_fixture.lid(1)));
  perform livery_fixture.expect('L04 the newest takes over, a tie by id', livery_fixture.marks('A'), '2*,3');
  perform livery_fixture.text_as('o', 'with gone as (delete from public.liveries returning 1) select count(*)::text from gone');
  perform livery_fixture.expect('L04 all deleted at once', livery_fixture.marks('A'), 'none');
  raise notice 'ok L04 the active livery deleted';
end $$;
rollback to savepoint fixture;

do $$
begin
  delete from public.profiles where id = livery_fixture.who('o')::uuid;
  perform livery_fixture.expect('L05 an account goes with its liveries', livery_fixture.marks('A'), 'none');
  raise notice 'ok L05 an account deleted';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_sql text := 'select public.set_my_livery_active(%L)::text';
begin
  perform livery_fixture.expect('L06 the owner', livery_fixture.text_as('o', format(v_sql, livery_fixture.lid(2))), '');
  perform livery_fixture.expect('L06 swapped', livery_fixture.marks('A'), '1,2*,3');
  perform livery_fixture.text_as('o', format(v_sql, livery_fixture.lid(2)));
  perform livery_fixture.expect('L06 again changes nothing', livery_fixture.marks('A'), '1,2*,3');
  perform livery_fixture.expect('L06 another driver', livery_fixture.text_as('t', format(v_sql, livery_fixture.lid(3))), 'error P0001');
  perform livery_fixture.expect('L06 staff', livery_fixture.text_as('staff', format(v_sql, livery_fixture.lid(3))), 'error P0001');
  perform livery_fixture.expect('L06 a visitor', livery_fixture.text_as('anon', format(v_sql, livery_fixture.lid(3))), 'error 42501');
  perform livery_fixture.expect('L06 not by hand', livery_fixture.text_as('o',
    format('update public.liveries set is_active = false where id = %L returning ''ok''', livery_fixture.lid(2))), 'error 42501');
  perform livery_fixture.expect('L06 unchanged', livery_fixture.marks('A'), '1,2*,3');
  raise notice 'ok L06 set active';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_sql text := 'update public.liveries set name = %L where id = %L returning coalesce(name, ''none'')';
begin
  perform livery_fixture.expect('L07 40 characters', livery_fixture.text_as('o', format(v_sql, repeat('é', 40), livery_fixture.lid(1))), repeat('é', 40));
  perform livery_fixture.expect('L07 41', livery_fixture.text_as('o', format(v_sql, repeat('n', 41), livery_fixture.lid(1))), 'error 23514');
  perform livery_fixture.expect('L07 empty', livery_fixture.text_as('o', format(v_sql, '', livery_fixture.lid(1))), 'error 23514');
  perform livery_fixture.expect('L07 untrimmed', livery_fixture.text_as('o', format(v_sql, ' Night ', livery_fixture.lid(1))), 'error 23514');
  perform livery_fixture.expect('L07 no name', livery_fixture.text_as('o', format('update public.liveries set name = null where id = %L returning coalesce(name, ''none'')', livery_fixture.lid(1))), 'none');
  perform livery_fixture.expect('L07 another driver', livery_fixture.text_as('t', format(v_sql, 'Mine', livery_fixture.lid(1))), null::text);
  perform livery_fixture.expect('L07 staff', livery_fixture.text_as('staff', format(v_sql, 'Mine', livery_fixture.lid(1))), null::text);
  perform livery_fixture.expect('L07 not on upload', livery_fixture.text_as('o', format(
    'insert into public.liveries (id, season_id, tga_name, tga_size, name) values (%L, %L, ''x.tga'', 100, ''N'') returning ''ok''',
    livery_fixture.lid(4), livery_fixture.season('A'))), 'error 42501');
  raise notice 'ok L07 names';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_sql text := format('select driver_id || ''/'' || season_id from public.admin_clear_livery_name(%L)', livery_fixture.lid(1));
  v_who text;
begin
  update public.liveries set name = 'Rude' where id = livery_fixture.lid(1);
  foreach v_who in array array['staff', 'o', 'anon'] loop
    perform livery_fixture.expect('L08 ' || v_who, livery_fixture.text_as(v_who, v_sql), 'error 42501');
  end loop;
  perform livery_fixture.expect('L08 still there', (select name from public.liveries where id = livery_fixture.lid(1)), 'Rude');
  perform livery_fixture.expect('L08 an admin', livery_fixture.text_as('admin', v_sql), '72000000-0000-4000-8000-000000000001/' || livery_fixture.season('A'));
  perform livery_fixture.expect('L08 cleared', (select name from public.liveries where id = livery_fixture.lid(1)), null::text);
  perform livery_fixture.expect('L08 no such livery', livery_fixture.text_as('admin',
    format('select driver_id::text from public.admin_clear_livery_name(%L)', livery_fixture.lid(9))), 'error P0002');
  raise notice 'ok L08 clearing a name';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_list text := 'select coalesce(string_agg(position || '':'' || coalesce(name, ''-'') || '':'' || (image_path is not null), '','' order by position), ''none'') from public.spotter_liveries_shown';
  v_fp text;
begin
  perform livery_fixture.expect('L09 the first only, before any picture', livery_fixture.text_as('anon', v_list), '1:-:false');
  select fingerprint into v_fp from private.spotter_wanted where livery_id = livery_fixture.lid(1);
  update public.liveries set name = 'L' || right(id::text, 1);
  perform livery_fixture.expect('L09 a name leaves the fingerprint alone',
    (select fingerprint from private.spotter_wanted where livery_id = livery_fixture.lid(1)), v_fp);
  insert into public.spotter_renders (livery_id, fingerprint, image_path)
  select w.livery_id, w.fingerprint, w.livery_id || '/' || w.fingerprint || '.webp' from private.spotter_wanted w;
  perform livery_fixture.expect('L09 active first, then newest', livery_fixture.text_as('anon', v_list), '1:L1:true,2:L3:true,3:L2:true');
  perform livery_fixture.text_as('o', format('select public.set_my_livery_active(%L)::text', livery_fixture.lid(2)));
  perform livery_fixture.expect('L09 another set active', livery_fixture.text_as('t', v_list), '1:L2:true,2:L3:true,3:L1:true');
  perform livery_fixture.expect('L09 one picture for the older view', livery_fixture.text_as('anon',
    'select string_agg(split_part(image_path, ''/'', 1), '','') from public.spotter_renders_shown'), livery_fixture.lid(2)::text);
  insert into public.account_settings (profile_id, hide_name) values (livery_fixture.who('o')::uuid, true)
  on conflict (profile_id) do update set hide_name = true;
  perform livery_fixture.expect('L09 a hidden driver', livery_fixture.text_as('anon', v_list), 'none');
  perform livery_fixture.expect('L09 hidden from admins too', livery_fixture.text_as('admin', v_list), 'none');
  raise notice 'ok L09 the guide''s list';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform livery_fixture.expect('L10 columns an account may change', (
    select string_agg(a.attname, ',' order by a.attname) from pg_attribute a
    where a.attrelid = 'public.liveries'::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', a.attrelid, a.attnum, 'update')), 'car_name,mip_name,mip_size,name,season_id');
  perform livery_fixture.expect('L10 the new view is read-only', has_table_privilege('authenticated', 'public.spotter_liveries_shown', 'insert, update, delete'), false);
  perform livery_fixture.expect('L10 definers', (select count(*)::int from pg_proc
    where proname in ('liveries_take_turn', 'liveries_before_write', 'liveries_promote_newest', 'set_my_livery_active', 'admin_clear_livery_name')
      and prosecdef and proconfig = array['search_path=""']), 5);
  raise notice 'ok L10 grants';
end $$;
rollback to savepoint fixture;

-- Rows. Account t has no liveries; its files for 4 to 8 are in place.
do $$
declare
  v_add text := 'insert into public.liveries (id, profile_id, season_id, tga_name, tga_size) values (%L, %L, %L, ''x.tga'', 100) returning driver_id::text';
  v_t text := livery_fixture.who('t');
  v_who text;
begin
  foreach v_who in array array['staff', 'o', 'anon'] loop
    perform livery_fixture.expect('L11 upload by ' || v_who, livery_fixture.text_as(v_who,
      format(v_add, livery_fixture.lid(4), v_t, livery_fixture.season('B'))), 'error 42501');
  end loop;
  perform livery_fixture.expect('L11 filed under the driver', livery_fixture.text_as('admin',
    format(v_add, livery_fixture.lid(4), v_t, livery_fixture.season('B'))), '72000000-0000-4000-8000-000000000002');
  insert into storage.objects (bucket_id, name)
  select 'liveries', livery_fixture.who('staff') || '/' || livery_fixture.lid(9) || '/' || f from unnest(array['base.tga.gz', 'thumb', 'preview']) f;
  perform livery_fixture.expect('L11 an account without a driver', livery_fixture.text_as('admin',
    format(v_add, livery_fixture.lid(9), livery_fixture.who('staff'), livery_fixture.season('B'))), 'error 42501');
  for n in 5..7 loop
    perform livery_fixture.text_as('admin', format(v_add, livery_fixture.lid(n), v_t, livery_fixture.season('B')));
  end loop;
  perform livery_fixture.expect('L11 the first is active', livery_fixture.marks('B'), '4*,5,6,7');
  perform livery_fixture.expect('L11 the same limit', livery_fixture.text_as('admin',
    format(v_add, livery_fixture.lid(8), v_t, livery_fixture.season('B'))), 'error P0001');
  perform livery_fixture.expect('L11 set active', livery_fixture.text_as('admin',
    format('select public.set_my_livery_active(%L)::text', livery_fixture.lid(5))), '');
  perform livery_fixture.expect('L11 swapped', livery_fixture.marks('B'), '4,5*,6,7');
  perform livery_fixture.expect('L11 the other account kept its own', livery_fixture.marks('A'), '1*,2,3');
  perform livery_fixture.expect('L11 no such livery', livery_fixture.text_as('admin',
    format('select public.set_my_livery_active(%L)::text', livery_fixture.lid(9))), 'error P0001');
  perform livery_fixture.expect('L11 name', livery_fixture.text_as('admin',
    format('update public.liveries set name = ''Night'' where id = %L returning name', livery_fixture.lid(5))), 'Night');
  perform livery_fixture.expect('L11 moved', livery_fixture.move('admin', 6, 'A'), 'ok');
  perform livery_fixture.expect('L11 delete by staff', livery_fixture.text_as('staff',
    format('delete from public.liveries where id = %L returning ''ok''', livery_fixture.lid(5))), null::text);
  perform livery_fixture.expect('L11 delete', livery_fixture.text_as('admin',
    format('delete from public.liveries where id = %L returning ''ok''', livery_fixture.lid(5))), 'ok');
  perform livery_fixture.expect('L11 the newest left takes over', (select count(*)::int from public.liveries
    where season_id = livery_fixture.season('B') and is_active), 1);
  raise notice 'ok L11 an admin acting for a driver';
end $$;
rollback to savepoint fixture;

-- Files.
do $$
declare
  v_put text := 'insert into storage.objects (bucket_id, name) values (''liveries'', %L) returning ''ok''';
  v_folder text := livery_fixture.who('t') || '/79000000-0000-4000-8000-000000000001/';
  v_who text;
begin
  foreach v_who in array array['staff', 'o', 'anon'] loop
    perform livery_fixture.expect('L12 put by ' || v_who, livery_fixture.text_as(v_who, format(v_put, v_folder || 'thumb')), 'error 42501');
  end loop;
  perform livery_fixture.expect('L12 put', livery_fixture.text_as('admin', format(v_put, v_folder || 'spec.mip.gz')), 'ok');
  perform livery_fixture.expect('L12 only the four names', livery_fixture.text_as('admin', format(v_put, v_folder || 'other')), 'error 42501');
  perform livery_fixture.expect('L12 only a driver''s folder', livery_fixture.text_as('admin',
    format(v_put, livery_fixture.who('staff') || '/79000000-0000-4000-8000-000000000001/thumb')), 'error 42501');
  perform livery_fixture.expect('L12 replaced', livery_fixture.text_as('admin',
    format('update storage.objects set name = name where name = %L returning ''ok''', v_folder || 'spec.mip.gz')), 'ok');
  perform livery_fixture.expect('L12 deleted by staff', livery_fixture.text_as('staff',
    format('delete from storage.objects where name = %L returning ''ok''', v_folder || 'spec.mip.gz')), null::text);
  perform livery_fixture.expect('L12 deleted', livery_fixture.text_as('admin',
    format('delete from storage.objects where name = %L returning ''ok''', v_folder || 'spec.mip.gz')), 'ok');
  raise notice 'ok L12 files';
end $$;
rollback to savepoint fixture;

-- Liveries kept for a driver without an account. Driver n (Lv Three #83) has none; its files for 4 to 9 are in place.
insert into public.drivers (id, name, car_number, status_id, class_id)
values ('72000000-0000-4000-8000-000000000003', 'Lv Three', 83, (select min(id) from public.driver_statuses), (select min(id) from public.driver_classes));
insert into auth.users (id, email) values ('71000000-0000-4000-8000-000000000005', 'lv-new@example.test');
insert into public.profiles (id, role) values ('71000000-0000-4000-8000-000000000005', 'driver') on conflict (id) do nothing;
insert into storage.objects (bucket_id, name)
select 'liveries', '72000000-0000-4000-8000-000000000003/' || livery_fixture.lid(n) || '/' || f
from generate_series(4, 9) n, unnest(array['base.tga.gz', 'thumb', 'preview']) f;

-- As p_who for driver n without an account: 'ok' or the error.
create function livery_fixture.keep(p_who text, n integer, p_season text) returns text language sql as $$
  select livery_fixture.text_as(p_who, format(
    'insert into public.liveries (id, profile_id, driver_id, season_id, tga_name, tga_size, car_name) values (%L, null, ''72000000-0000-4000-8000-000000000003'', %L, ''x.tga'', 100, ''Audi RS3 LMS Gen2 TCR'') returning ''ok''',
    livery_fixture.lid(n), livery_fixture.season(p_season)));
$$;
-- Links an account to driver n, which only an Admin's session may do directly.
create function livery_fixture.link(p_account uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', livery_fixture.who('admin'), 'role', 'authenticated')::text, true);
  update public.profiles set driver_id = '72000000-0000-4000-8000-000000000003' where id = p_account;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
savepoint fixture;

do $$
declare
  v_who text;
  v_guide text := 'select coalesce(string_agg(driver_id::text, '',''), ''none'') from public.spotter_liveries_shown where season_id = ''' || livery_fixture.season('B') || '''';
begin
  foreach v_who in array array['staff', 'o', 'anon'] loop
    perform livery_fixture.expect('L13 kept by ' || v_who, livery_fixture.keep(v_who, 4, 'B'), 'error 42501');
  end loop;
  for n in 4..7 loop
    perform livery_fixture.expect('L13 kept ' || n, livery_fixture.keep('admin', n, 'B'), 'ok');
  end loop;
  perform livery_fixture.expect('L13 the fifth', livery_fixture.keep('admin', 8, 'B'), 'error P0001');
  perform livery_fixture.expect('L13 the first is active', livery_fixture.marks('B'), '4*,5,6,7');
  perform livery_fixture.expect('L13 set active', livery_fixture.text_as('admin',
    format('select public.set_my_livery_active(%L)::text', livery_fixture.lid(5))), '');
  perform livery_fixture.expect('L13 not by another driver', livery_fixture.text_as('o',
    format('select public.set_my_livery_active(%L)::text', livery_fixture.lid(6))), 'error P0001');
  perform livery_fixture.expect('L13 swapped', livery_fixture.marks('B'), '4,5*,6,7');
  perform livery_fixture.expect('L13 not read by another driver', livery_fixture.text_as('o',
    format('select count(*)::text from public.liveries where driver_id = %L', '72000000-0000-4000-8000-000000000003')), '0');
  perform livery_fixture.expect('L13 on the guide', livery_fixture.text_as('anon', v_guide), '72000000-0000-4000-8000-000000000003');
  perform livery_fixture.expect('L13 the paint''s path', (select file_path from public.spotter_render_jobs() where livery_id = livery_fixture.lid(5)),
    '72000000-0000-4000-8000-000000000003/' || livery_fixture.lid(5) || '/base.tga.gz');
  perform livery_fixture.text_as('admin', format('delete from public.liveries where id = %L returning ''ok''', livery_fixture.lid(5)));
  perform livery_fixture.expect('L13 one left takes over', (select count(*)::int from public.liveries
    where season_id = livery_fixture.season('B') and is_active), 1);
  update public.drivers set is_ai = true where id = '72000000-0000-4000-8000-000000000003';
  perform livery_fixture.expect('L13 not for an AI entrant', livery_fixture.keep('admin', 8, 'B'), 'error 42501');
  raise notice 'ok L13 kept for a driver without an account';
end $$;
rollback to savepoint fixture;

do $$
declare
  v_new text := '71000000-0000-4000-8000-000000000005';
  v_driver text := '72000000-0000-4000-8000-000000000003';
  v_folder text := v_driver || '/' || livery_fixture.lid(4) || '/';
  v_other text := v_driver || '/' || livery_fixture.lid(6) || '/';
  v_put text := 'insert into storage.objects (bucket_id, name) values (''liveries'', %L) returning ''ok''';
  v_read text := 'select count(*)::text from storage.objects where name like %L';
begin
  perform livery_fixture.keep('admin', 4, 'B');
  perform livery_fixture.keep('admin', 5, 'B');
  perform livery_fixture.link(v_new::uuid);
  perform livery_fixture.expect('L14 handed over', (select string_agg(distinct profile_id || '/' || folder, ',') from public.liveries
    where driver_id = v_driver::uuid), v_new || '/' || v_driver);
  perform livery_fixture.expect('L14 the active one stays', livery_fixture.marks('B'), '4*,5');
  perform livery_fixture.expect('L14 the same paint', (select file_path from public.spotter_render_jobs() where livery_id = livery_fixture.lid(4)), v_folder || 'base.tga.gz');
  -- An upload begun before the account was linked.
  perform livery_fixture.expect('L14 one that was on its way', livery_fixture.keep('admin', 6, 'B'), 'ok');
  perform livery_fixture.expect('L14 it went to the account too', (select profile_id::text from public.liveries where id = livery_fixture.lid(6)), v_new);
  perform livery_fixture.expect('L14 the limit counts them', (select count(*)::int from public.liveries where profile_id = v_new::uuid), 3);

  perform livery_fixture.expect('L14 the owner reads the files', livery_fixture.text_as('new', format(v_read, v_folder || '%')), '3');
  perform livery_fixture.expect('L14 another driver does not', livery_fixture.text_as('o', format(v_read, v_folder || '%')), '0');
  perform livery_fixture.expect('L14 the owner adds a spec map', livery_fixture.text_as('new', format(v_put, v_folder || 'spec.mip.gz')), 'ok');
  perform livery_fixture.expect('L14 only the four names', livery_fixture.text_as('new', format(v_put, v_folder || 'other')), 'error 42501');
  perform livery_fixture.expect('L14 not beside a livery', livery_fixture.text_as('new',
    format(v_put, v_driver || '/79000000-0000-4000-8000-000000000001/thumb')), 'error 42501');
  perform livery_fixture.expect('L14 another driver adds none', livery_fixture.text_as('o', format(v_put, v_other || 'spec.mip.gz')), 'error 42501');
  perform livery_fixture.expect('L14 the owner replaces it', livery_fixture.text_as('new',
    format('update storage.objects set name = name where name = %L returning ''ok''', v_folder || 'spec.mip.gz')), 'ok');
  perform livery_fixture.expect('L14 the owner deletes it', livery_fixture.text_as('new',
    format('delete from storage.objects where name = %L returning ''ok''', v_folder || 'spec.mip.gz')), 'ok');
  perform livery_fixture.expect('L14 a new folder is not the owner''s to name', livery_fixture.text_as('new',
    format('update public.liveries set folder = %L where id = %L returning ''ok''', livery_fixture.who('o'), livery_fixture.lid(4))), 'error 42501');
  insert into public.account_settings (profile_id, hide_name) values (v_new::uuid, true) on conflict (profile_id) do update set hide_name = true;
  perform livery_fixture.expect('L14 hidden once the driver hides', livery_fixture.text_as('anon',
    format('select count(*)::text from public.spotter_liveries_shown where driver_id = %L', v_driver)), '0');
  raise notice 'ok L14 handed to a linked account';
end $$;
rollback to savepoint fixture;

-- Account t, moved to driver n, already has two liveries in season B, one of them active.
do $$
declare
  v_t uuid := livery_fixture.who('t')::uuid;
begin
  perform livery_fixture.upload('t', 1 + n, 'B') from generate_series(6, 7) n;
  for n in 4..6 loop
    perform livery_fixture.keep('admin', n, 'B');
  end loop;
  perform livery_fixture.expect('L15 before', livery_fixture.marks('B'), '4*,5,6,7*,8');
  perform livery_fixture.link(v_t);
  perform livery_fixture.expect('L15 all kept, one active', livery_fixture.marks('B'), '4,5,6,7*,8');
  perform livery_fixture.expect('L15 all the account''s', (select count(*)::int from public.liveries where profile_id = v_t), 5);
  raise notice 'ok L15 handed to an account with liveries';
end $$;
rollback to savepoint fixture;

do $$
begin
  perform livery_fixture.keep('admin', 4, 'B');
  perform livery_fixture.keep('admin', 5, 'B');
  perform set_config('request.jwt.claims', json_build_object('sub', livery_fixture.who('admin'), 'role', 'authenticated')::text, true);
  delete from public.drivers where id in ('72000000-0000-4000-8000-000000000003', '72000000-0000-4000-8000-000000000001');
  perform livery_fixture.expect('L16 gone with the driver', livery_fixture.marks('B'), 'none');
  perform livery_fixture.expect('L16 an account keeps its own', livery_fixture.marks('A'), '1*,2,3');
  raise notice 'ok L16 a deleted driver';
end $$;
rollback to savepoint fixture;

rollback;
