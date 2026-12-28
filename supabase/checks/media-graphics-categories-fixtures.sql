-- Media graphics category fixtures for 20261216120000_media_graphics_categories.sql (FR5.1, FR6.6, NFR1,
-- NFR2): the default category for an old-style insert, the four keys and an unknown one, public reads of the
-- new columns, and full-Admin-only writes (M01-M04).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/media-graphics-categories-fixtures.sql
--
-- Same conventions as layout-category-fixtures.sql (supabase/checks/README.md): every assertion calls
-- graphics_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each case
-- runs after `savepoint fixture` and is undone with `rollback to savepoint fixture`.
--
-- Base data: one poster inserted the way the code on main inserts it (no category, no file_url), a full
-- Admin, a Staff account and a signed-in member with no driver.

begin;

set local client_min_messages = notice;

create schema graphics_fixture;

create function graphics_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'media graphics fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- Switches to p_who ('anon' or an account id) for the rest of the transaction-local scope.
create function graphics_fixture.become(p_who text) returns void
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

create function graphics_fixture.reset() returns void
  language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- How many rows p_sql changes as p_who, or the SQLSTATE it fails with.
create function graphics_fixture.rows_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v integer;
begin
  perform graphics_fixture.become(p_who);
  begin
    execute p_sql;
    get diagnostics v = row_count;
  exception when others then
    perform graphics_fixture.reset();
    return sqlstate;
  end;
  perform graphics_fixture.reset();
  return v::text;
end;
$$;

-- The first text value p_sql returns as p_who.
create function graphics_fixture.read_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  perform graphics_fixture.become(p_who);
  execute p_sql into v;
  perform graphics_fixture.reset();
  return v;
end;
$$;

-- The helpers switch back to the caller's role while impersonating anon or authenticated, so those roles
-- must reach them (as in layout-category-fixtures.sql).
grant usage on schema graphics_fixture to anon, authenticated;
grant execute on all functions in schema graphics_fixture to anon, authenticated;

-- Base data ------------------------------------------------------------------------------------

-- The insert the code on main sends: title and image only.
insert into public.media_graphics (id, title, image_url) values
  ('99999999-0000-0000-0000-000000000601', 'Fixture Poster', 'https://example.invalid/media-graphic-1.png');

-- A full Admin, a Staff account and a signed-in member (the auth.users insert creates a 'driver' profile).
insert into auth.users (id, email) values
  ('eeeeeeee-0000-0000-0000-000000000601', 'graphics-admin@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000602', 'graphics-staff@example.invalid'),
  ('eeeeeeee-0000-0000-0000-000000000603', 'graphics-member@example.invalid');
delete from public.profiles where id in ('eeeeeeee-0000-0000-0000-000000000601', 'eeeeeeee-0000-0000-0000-000000000602');
insert into public.profiles (id, role) values
  ('eeeeeeee-0000-0000-0000-000000000601', 'admin'),
  ('eeeeeeee-0000-0000-0000-000000000602', 'staff');
insert into public.profiles (id, role) values ('eeeeeeee-0000-0000-0000-000000000603', 'driver')
  on conflict (id) do nothing;

savepoint fixture;

-- M01 An old-style row lands in Posters with no separate file (FR5.1, NFR2) ------------------------------
do $$
begin
  perform graphics_fixture.expect('M01 default category',
    (select g.category from public.media_graphics g where g.id = '99999999-0000-0000-0000-000000000601'), 'posters');
  perform graphics_fixture.expect('M01 no separate file',
    (select g.file_url from public.media_graphics g where g.id = '99999999-0000-0000-0000-000000000601'), null::text);
  perform graphics_fixture.expect('M01 the per-category index exists',
    (select count(*)::int from pg_indexes
     where schemaname = 'public' and tablename = 'media_graphics' and indexname = 'media_graphics_category_created_idx'),
    1);
  raise notice 'ok M01 default category';
end $$;
rollback to savepoint fixture;

-- M02 A full Admin adds to each of the four categories; an unknown key is refused (FR6.2, NFR1) ----------
do $$
declare
  v_key text;
begin
  foreach v_key in array array['paint-decals', 'logos', 'posters', 'misc'] loop
    perform graphics_fixture.expect('M02 admin adds to ' || v_key,
      graphics_fixture.rows_as('eeeeeeee-0000-0000-0000-000000000601', format(
        $q$insert into public.media_graphics (title, image_url, file_url, category)
           values ('Fixture ' || %L, 'https://example.invalid/p.png', 'https://example.invalid/f.zip', %L)$q$,
        v_key, v_key)),
      '1');
  end loop;
  perform graphics_fixture.expect('M02 stored with their files',
    (select count(*)::int from public.media_graphics g where g.file_url = 'https://example.invalid/f.zip'), 4);
  perform graphics_fixture.expect('M02 unknown category refused',
    graphics_fixture.rows_as('eeeeeeee-0000-0000-0000-000000000601',
      $q$insert into public.media_graphics (title, image_url, category)
         values ('Bad', 'https://example.invalid/p.png', 'wallpapers')$q$),
    '23514');
  perform graphics_fixture.expect('M02 wrong case refused',
    graphics_fixture.rows_as('eeeeeeee-0000-0000-0000-000000000601',
      $q$update public.media_graphics set category = 'Logos' where id = '99999999-0000-0000-0000-000000000601'$q$),
    '23514');
  perform graphics_fixture.expect('M02 null category refused',
    graphics_fixture.rows_as('eeeeeeee-0000-0000-0000-000000000601',
      $q$update public.media_graphics set category = null where id = '99999999-0000-0000-0000-000000000601'$q$),
    '23502');
  raise notice 'ok M02 admin writes and category keys';
end $$;
rollback to savepoint fixture;

-- M03 Anyone reads the new columns (FR3, FR4) ------------------------------------------------------------
update public.media_graphics set file_url = 'https://example.invalid/decal.tga'
  where id = '99999999-0000-0000-0000-000000000601';
do $$
begin
  perform graphics_fixture.expect('M03 anon reads category and file',
    graphics_fixture.read_as('anon', $q$select g.category || '/' || g.file_url from public.media_graphics g
      where g.id = '99999999-0000-0000-0000-000000000601'$q$),
    'posters/https://example.invalid/decal.tga');
  perform graphics_fixture.expect('M03 a signed-in member reads the same',
    graphics_fixture.read_as('eeeeeeee-0000-0000-0000-000000000603', $q$select g.category || '/' || g.file_url
      from public.media_graphics g where g.id = '99999999-0000-0000-0000-000000000601'$q$),
    'posters/https://example.invalid/decal.tga');
  raise notice 'ok M03 public reads';
end $$;
rollback to savepoint fixture;

-- M04 Anon, a member and Staff add, change and remove nothing (FR6.6, NFR1) ------------------------------
do $$
declare
  v_who text;
begin
  foreach v_who in array array['anon', 'eeeeeeee-0000-0000-0000-000000000603', 'eeeeeeee-0000-0000-0000-000000000602'] loop
    perform graphics_fixture.expect('M04 insert refused for ' || v_who,
      graphics_fixture.rows_as(v_who,
        $q$insert into public.media_graphics (title, image_url, category)
           values ('Sneaky', 'https://example.invalid/s.png', 'logos')$q$),
      '42501');
    perform graphics_fixture.expect('M04 update changes nothing for ' || v_who,
      graphics_fixture.rows_as(v_who,
        $q$update public.media_graphics set category = 'misc' where id = '99999999-0000-0000-0000-000000000601'$q$),
      '0');
    perform graphics_fixture.expect('M04 delete removes nothing for ' || v_who,
      graphics_fixture.rows_as(v_who,
        $q$delete from public.media_graphics where id = '99999999-0000-0000-0000-000000000601'$q$),
      '0');
  end loop;
  perform graphics_fixture.expect('M04 still a poster',
    (select g.category from public.media_graphics g where g.id = '99999999-0000-0000-0000-000000000601'), 'posters');
  perform graphics_fixture.expect('M04 a full Admin removes it',
    graphics_fixture.rows_as('eeeeeeee-0000-0000-0000-000000000601',
      $q$delete from public.media_graphics where id = '99999999-0000-0000-0000-000000000601'$q$),
    '1');
  raise notice 'ok M04 full-Admin-only writes';
end $$;
rollback to savepoint fixture;

rollback;
