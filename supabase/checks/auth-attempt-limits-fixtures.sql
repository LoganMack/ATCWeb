-- Auth attempt limit fixtures for 20261207120000_auth_attempt_limits.sql: the grants and the closed table
-- (L01), the service role's check (L02), the per-visitor sign-up limit (L03), the site-wide ceiling (L04),
-- the reset limit (L05), attempts older than an hour (L06), release (L07), out-of-range input (L08), the
-- scheduled clean-up's selection, summary entry and purge (L09), its batch cap (L10), the sign-up activity
-- counts per caller (L11) and the functions' settings (L12).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild), after
-- safeupdate-fixtures.sql:
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/auth-attempt-limits-fixtures.sql
--
-- Same conventions as poll-voting-fixtures.sql (supabase/checks/README.md): every assertion calls
-- auth_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each case runs
-- after `savepoint fixture` and is undone with `rollback to savepoint fixture`. Callers are impersonated with
-- request.jwt.claims and the role setting. now() is fixed for the whole transaction, so time passing is
-- written as rows dated in the past. The race for the last slot needs two sessions; the advisory lock that
-- serialises it is checked by its presence in the function (L12).
--
-- Accounts (example.test addresses only): c1 admin, c2 staff, c3 a confirmed unlinked driver. For the
-- clean-up: h1 unconfirmed for 8 days (deleted), h2 unconfirmed for 6 days, h3 linked, h4 confirmed, h5 admin,
-- h6 staff, h7 the Broadcaster (all kept), h8 and h9 unconfirmed for 9 and 10 days (deleted).

begin;

set local client_min_messages = notice;

create schema auth_fixture;

create function auth_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'auth attempt fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- Acts as p_who ('anon', 'service_role' or an account id).
create function auth_fixture.act_as(p_who text) returns void
  language plpgsql as $$
begin
  if p_who in ('anon', 'service_role') then
    perform set_config('request.jwt.claims', json_build_object('role', p_who)::text, true);
    perform set_config('role', p_who, true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
end;
$$;

-- The first value p_sql returns as p_who, as text (raises when p_sql fails).
create function auth_fixture.val_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  perform auth_fixture.act_as(p_who);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end;
$$;

-- 'ok', or the SQLSTATE p_sql fails with as p_who. On an error the block's rollback puts the role back.
create function auth_fixture.state_as(p_who text, p_sql text) returns text
  language plpgsql as $$
begin
  perform auth_fixture.act_as(p_who);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- 'ok', or the message of the error p_sql raises as p_who.
create function auth_fixture.err_as(p_who text, p_sql text) returns text
  language plpgsql as $$
begin
  perform auth_fixture.act_as(p_who);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  return sqlerrm;
end;
$$;

-- What claim_auth_attempt answers the service role.
create function auth_fixture.claim(p_kind text, p_hash text, p_ip integer, p_site integer) returns jsonb
  language sql as $$
  select auth_fixture.val_as('service_role',
    format('select public.claim_auth_attempt(%L, %L, %L::integer, %L::integer)::text', p_kind, p_hash, p_ip, p_site))::jsonb;
$$;

-- A 32-character stand-in for the keyed IP hash.
create function auth_fixture.hash(p_n integer) returns text
  language sql immutable as $$
  select md5('fixture-ip-' || p_n);
$$;

grant usage on schema auth_fixture to public;
grant execute on all functions in schema auth_fixture to public;

-- Base data --------------------------------------------------------------------------------------------------

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (841, 'Active'), (842, 'New'), (843, 'Inactive')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 841, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.drivers (id, name, car_number, status_id, class_id, iracing_cust_id, is_ai, nationality_1) values
  ('99999999-0000-0000-0000-0000000041d1', 'Lia Linked', 41,
   (select id from public.driver_statuses where name = 'Active'), (select id from public.driver_classes where name = 'Alpha'), null, false, null);

-- The auth.users insert creates a 'driver' profile; admin, staff, linked and Broadcaster profiles are
-- re-inserted, because as postgres the profiles guard refuses a role, driver or marker change.
insert into auth.users (id, email, raw_user_meta_data, created_at, email_confirmed_at) values
  ('eeeeeeee-0000-0000-0000-0000000041c1', 'limits-admin@example.test', '{"display_name":"Limit Admin"}', now(), now()),
  ('eeeeeeee-0000-0000-0000-0000000041c2', 'limits-staff@example.test', '{"display_name":"Limit Staff"}', now(), now()),
  ('eeeeeeee-0000-0000-0000-0000000041c3', 'limits-driver@example.test', '{"display_name":"Limit Driver"}', now(), now()),
  ('eeeeeeee-0000-0000-0000-0000000041e1', 'old-unconfirmed@example.test', '{"display_name":"H1"}', now() - interval '8 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e2', 'young-unconfirmed@example.test', '{"display_name":"H2"}', now() - interval '6 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e3', 'old-linked@example.test', '{"display_name":"H3"}', now() - interval '8 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e4', 'old-confirmed@example.test', '{"display_name":"H4"}', now() - interval '8 days', now() - interval '8 days'),
  ('eeeeeeee-0000-0000-0000-0000000041e5', 'old-admin@example.test', '{"display_name":"H5"}', now() - interval '8 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e6', 'old-staff@example.test', '{"display_name":"H6"}', now() - interval '8 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e7', 'old-broadcaster@example.test', '{"display_name":"H7"}', now() - interval '8 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e8', 'older-unconfirmed@example.test', '{"display_name":"H8"}', now() - interval '9 days', null),
  ('eeeeeeee-0000-0000-0000-0000000041e9', 'oldest-unconfirmed@example.test', '{"display_name":"H9"}', now() - interval '10 days', null);

delete from public.profiles where id in (
  'eeeeeeee-0000-0000-0000-0000000041c1', 'eeeeeeee-0000-0000-0000-0000000041c2',
  'eeeeeeee-0000-0000-0000-0000000041e3', 'eeeeeeee-0000-0000-0000-0000000041e5',
  'eeeeeeee-0000-0000-0000-0000000041e6', 'eeeeeeee-0000-0000-0000-0000000041e7');
insert into public.profiles (id, role, display_name, driver_id, is_broadcaster) values
  ('eeeeeeee-0000-0000-0000-0000000041c1', 'admin', 'Limit Admin', null, false),
  ('eeeeeeee-0000-0000-0000-0000000041c2', 'staff', 'Limit Staff', null, false),
  ('eeeeeeee-0000-0000-0000-0000000041e3', 'driver', 'H3', '99999999-0000-0000-0000-0000000041d1', false),
  ('eeeeeeee-0000-0000-0000-0000000041e5', 'admin', 'H5', null, false),
  ('eeeeeeee-0000-0000-0000-0000000041e6', 'staff', 'H6', null, false),
  ('eeeeeeee-0000-0000-0000-0000000041e7', 'driver', 'H7', null, true);

-- Anything an earlier fixture file left behind would skew the counts; the database starts empty, so make sure.
delete from private.auth_attempts where id is not null;

-- L01 Grants: anon and signed-in accounts cannot call the service functions or read the table ------------------
savepoint fixture;
do $$
declare
  v_who text;
begin
  foreach v_who in array array['anon', 'eeeeeeee-0000-0000-0000-0000000041c3', 'eeeeeeee-0000-0000-0000-0000000041c1'] loop
    perform auth_fixture.expect('L01 claim as ' || v_who, auth_fixture.state_as(v_who,
      format('select public.claim_auth_attempt(%L, %L, 3, 20)', 'signup', auth_fixture.hash(1))), '42501');
    perform auth_fixture.expect('L01 release as ' || v_who,
      auth_fixture.state_as(v_who, 'select public.release_auth_attempt(1)'), '42501');
    perform auth_fixture.expect('L01 hygiene as ' || v_who,
      auth_fixture.state_as(v_who, 'select public.run_auth_hygiene(50)'), '42501');
    perform auth_fixture.expect('L01 read table as ' || v_who,
      auth_fixture.state_as(v_who, 'select count(*) from private.auth_attempts'), '42501');
    perform auth_fixture.expect('L01 write table as ' || v_who,
      auth_fixture.state_as(v_who, format('insert into private.auth_attempts (kind, ip_hash) values (%L, %L)',
        'signup', auth_fixture.hash(1))), '42501');
  end loop;
  perform auth_fixture.expect('L01 nothing recorded', (select count(*) from private.auth_attempts), 0::bigint);
  raise notice 'ok L01 grants';
end $$;
rollback to savepoint fixture;

-- L02 The service role checks, records and releases --------------------------------------------------------------
savepoint fixture;
do $$
declare
  v_result jsonb := auth_fixture.claim('signup', auth_fixture.hash(2), 3, 20);
begin
  perform auth_fixture.expect('L02 allowed', v_result ->> 'allowed', 'true');
  perform auth_fixture.expect('L02 reason', v_result ->> 'reason', 'ok');
  perform auth_fixture.expect('L02 row recorded',
    (select ip_hash || ':' || kind from private.auth_attempts where id = (v_result ->> 'attempt_id')::bigint),
    auth_fixture.hash(2) || ':signup');
  perform auth_fixture.expect('L02 release', auth_fixture.val_as('service_role',
    format('select public.release_auth_attempt(%s)::text', v_result ->> 'attempt_id')), 'true');
  perform auth_fixture.expect('L02 hygiene runs', auth_fixture.state_as('service_role',
    'select public.run_auth_hygiene(1)'), 'ok');
  raise notice 'ok L02 service role';
end $$;
rollback to savepoint fixture;

-- L03 The 4th sign-up from one visitor in an hour is refused ip_limit (BR2.1) -------------------------------------
savepoint fixture;
do $$
declare
  i integer;
  v_result jsonb;
begin
  for i in 1..3 loop
    perform auth_fixture.expect('L03 sign-up ' || i, auth_fixture.claim('signup', auth_fixture.hash(3), 3, 20) ->> 'allowed', 'true');
  end loop;
  v_result := auth_fixture.claim('signup', auth_fixture.hash(3), 3, 20);
  perform auth_fixture.expect('L03 4th allowed', v_result ->> 'allowed', 'false');
  perform auth_fixture.expect('L03 4th reason', v_result ->> 'reason', 'ip_limit');
  perform auth_fixture.expect('L03 4th not recorded', (select count(*) from private.auth_attempts), 3::bigint);
  perform auth_fixture.expect('L03 another visitor', auth_fixture.claim('signup', auth_fixture.hash(4), 3, 20) ->> 'allowed', 'true');
  perform auth_fixture.expect('L03 a reset from the same visitor',
    auth_fixture.claim('reset', auth_fixture.hash(3), 5, null) ->> 'allowed', 'true');
  raise notice 'ok L03 per-visitor sign-up limit';
end $$;
rollback to savepoint fixture;

-- L04 The 21st sign-up site-wide in an hour is refused site_limit (BR2.1) -----------------------------------------
savepoint fixture;
do $$
declare
  i integer;
  v_result jsonb;
begin
  for i in 1..20 loop
    perform auth_fixture.expect('L04 sign-up ' || i, auth_fixture.claim('signup', auth_fixture.hash(100 + i), 3, 20) ->> 'allowed', 'true');
  end loop;
  v_result := auth_fixture.claim('signup', auth_fixture.hash(200), 3, 20);
  perform auth_fixture.expect('L04 21st reason', v_result ->> 'reason', 'site_limit');
  perform auth_fixture.expect('L04 21st not recorded', (select count(*) from private.auth_attempts), 20::bigint);
  perform auth_fixture.expect('L04 resets have no ceiling',
    auth_fixture.claim('reset', auth_fixture.hash(200), 5, null) ->> 'allowed', 'true');
  raise notice 'ok L04 site-wide ceiling';
end $$;
rollback to savepoint fixture;

-- L05 The 6th reset from one visitor in an hour is refused (BR2.2) ------------------------------------------------
savepoint fixture;
do $$
declare
  i integer;
  v_result jsonb;
begin
  for i in 1..5 loop
    perform auth_fixture.expect('L05 reset ' || i, auth_fixture.claim('reset', auth_fixture.hash(5), 5, null) ->> 'allowed', 'true');
  end loop;
  v_result := auth_fixture.claim('reset', auth_fixture.hash(5), 5, null);
  perform auth_fixture.expect('L05 6th', v_result ->> 'allowed' || ':' || (v_result ->> 'reason'), 'false:ip_limit');
  perform auth_fixture.expect('L05 sign-ups unaffected',
    auth_fixture.claim('signup', auth_fixture.hash(5), 3, 20) ->> 'allowed', 'true');
  raise notice 'ok L05 reset limit';
end $$;
rollback to savepoint fixture;

-- L06 An attempt older than an hour no longer counts (AC2.3) ------------------------------------------------------
savepoint fixture;
do $$
begin
  insert into private.auth_attempts (kind, ip_hash, attempted_at)
  select 'signup', auth_fixture.hash(6), now() - interval '61 minutes' from generate_series(1, 3);
  insert into private.auth_attempts (kind, ip_hash, attempted_at)
  select 'signup', auth_fixture.hash(600 + g), now() - interval '61 minutes' from generate_series(1, 20) g;
  perform auth_fixture.expect('L06 allowed after an hour',
    auth_fixture.claim('signup', auth_fixture.hash(6), 3, 20) ->> 'allowed', 'true');
  raise notice 'ok L06 the hour rolls';
end $$;
rollback to savepoint fixture;

-- L07 Release frees a slot (BR2.5) --------------------------------------------------------------------------------
savepoint fixture;
do $$
declare
  v_last jsonb;
begin
  perform auth_fixture.claim('signup', auth_fixture.hash(7), 3, 20);
  perform auth_fixture.claim('signup', auth_fixture.hash(7), 3, 20);
  v_last := auth_fixture.claim('signup', auth_fixture.hash(7), 3, 20);
  perform auth_fixture.expect('L07 full', auth_fixture.claim('signup', auth_fixture.hash(7), 3, 20) ->> 'reason', 'ip_limit');
  perform auth_fixture.expect('L07 release', auth_fixture.val_as('service_role',
    format('select public.release_auth_attempt(%s)::text', v_last ->> 'attempt_id')), 'true');
  perform auth_fixture.expect('L07 release again', auth_fixture.val_as('service_role',
    format('select public.release_auth_attempt(%s)::text', v_last ->> 'attempt_id')), 'false');
  perform auth_fixture.expect('L07 slot free again',
    auth_fixture.claim('signup', auth_fixture.hash(7), 3, 20) ->> 'allowed', 'true');
  raise notice 'ok L07 release';
end $$;
rollback to savepoint fixture;

-- L08 Out-of-range input raises (BR2.9) -----------------------------------------------------------------------------
savepoint fixture;
do $$
declare
  v_sql text := 'select public.claim_auth_attempt(%L, %L, %L::integer, %L::integer)';
begin
  perform auth_fixture.expect('L08 ip limit 0',
    auth_fixture.state_as('service_role', format(v_sql, 'signup', auth_fixture.hash(8), 0, 20)), '22023');
  perform auth_fixture.expect('L08 ip limit 1001',
    auth_fixture.state_as('service_role', format(v_sql, 'signup', auth_fixture.hash(8), 1001, 20)), '22023');
  perform auth_fixture.expect('L08 site limit 0',
    auth_fixture.state_as('service_role', format(v_sql, 'signup', auth_fixture.hash(8), 3, 0)), '22023');
  perform auth_fixture.expect('L08 sign-up without a site limit',
    auth_fixture.state_as('service_role', format(v_sql, 'signup', auth_fixture.hash(8), 3, null)), '22023');
  perform auth_fixture.expect('L08 reset with a site limit',
    auth_fixture.state_as('service_role', format(v_sql, 'reset', auth_fixture.hash(8), 5, 20)), '22023');
  perform auth_fixture.expect('L08 unknown kind',
    auth_fixture.state_as('service_role', format(v_sql, 'login', auth_fixture.hash(8), 3, 20)), '22023');
  perform auth_fixture.expect('L08 short hash',
    auth_fixture.state_as('service_role', format(v_sql, 'signup', 'abc', 3, 20)), '22023');
  perform auth_fixture.expect('L08 long hash',
    auth_fixture.state_as('service_role', format(v_sql, 'signup', repeat('a', 65), 3, 20)), '22023');
  perform auth_fixture.expect('L08 batch 0',
    auth_fixture.state_as('service_role', 'select public.run_auth_hygiene(0)'), '22023');
  perform auth_fixture.expect('L08 batch 1001',
    auth_fixture.state_as('service_role', 'select public.run_auth_hygiene(1001)'), '22023');
  perform auth_fixture.expect('L08 nothing recorded', (select count(*) from private.auth_attempts), 0::bigint);
  raise notice 'ok L08 out-of-range input';
end $$;
rollback to savepoint fixture;

-- L09 The clean-up: selection, one summary entry, the 24-hour purge (BR5.1-BR5.3) -------------------------------
savepoint fixture;
do $$
declare
  v_result jsonb;
  v_before bigint := (select count(*) from public.activity_log);
begin
  insert into private.auth_attempts (kind, ip_hash, attempted_at) values
    ('signup', auth_fixture.hash(9), now() - interval '25 hours'),
    ('reset', auth_fixture.hash(9), now() - interval '23 hours');

  v_result := auth_fixture.val_as('service_role', 'select public.run_auth_hygiene()::text')::jsonb;
  perform auth_fixture.expect('L09 result', v_result, '{"deleted_unconfirmed": 3, "purged_attempts": 1}'::jsonb);
  perform auth_fixture.expect('L09 deleted accounts',
    (select string_agg(right(v.id::text, 3), ',' order by v.id)
     from (values ('eeeeeeee-0000-0000-0000-0000000041e1'::uuid), ('eeeeeeee-0000-0000-0000-0000000041e8'),
                  ('eeeeeeee-0000-0000-0000-0000000041e9')) v (id)
     where not exists (select 1 from auth.users u where u.id = v.id)),
    '1e1,1e8,1e9');
  perform auth_fixture.expect('L09 their profiles went too',
    (select count(*) from public.profiles where id in ('eeeeeeee-0000-0000-0000-0000000041e1',
      'eeeeeeee-0000-0000-0000-0000000041e8', 'eeeeeeee-0000-0000-0000-0000000041e9')), 0::bigint);
  perform auth_fixture.expect('L09 kept accounts',
    (select string_agg(right(u.id::text, 3), ',' order by u.id) from auth.users u
     where u.id::text like 'eeeeeeee-0000-0000-0000-0000000041e%'),
    '1e2,1e3,1e4,1e5,1e6,1e7');
  perform auth_fixture.expect('L09 one summary entry', (select count(*) from public.activity_log), v_before + 1);
  perform auth_fixture.expect('L09 summary entry',
    (select concat_ws('|', actor_id::text, actor_name, action, entity_type, entity_label, details)
     from public.activity_log where entity_label = 'Unconfirmed accounts'),
    'System|delete|user|Unconfirmed accounts|Removed 3 accounts never confirmed within 7 days');
  perform auth_fixture.expect('L09 no address in the summary',
    (select count(*) from public.activity_log
     where entity_label = 'Unconfirmed accounts' and (details like '%@%' or entity_label like '%@%')), 0::bigint);
  perform auth_fixture.expect('L09 the user added entries stay',
    (select count(*) from public.activity_log where action = 'add' and entity_type = 'user'
       and entity_id in ('eeeeeeee-0000-0000-0000-0000000041e1', 'eeeeeeee-0000-0000-0000-0000000041e8',
                         'eeeeeeee-0000-0000-0000-0000000041e9')), 3::bigint);
  perform auth_fixture.expect('L09 the 23-hour attempt stays',
    (select string_agg(kind, ',') from private.auth_attempts), 'reset');

  v_result := auth_fixture.val_as('service_role', 'select public.run_auth_hygiene()::text')::jsonb;
  perform auth_fixture.expect('L09 second run', v_result, '{"deleted_unconfirmed": 0, "purged_attempts": 0}'::jsonb);
  perform auth_fixture.expect('L09 no entry for an empty run', (select count(*) from public.activity_log), v_before + 1);
  raise notice 'ok L09 clean-up';
end $$;
rollback to savepoint fixture;

-- L10 The clean-up deletes at most p_max, oldest first (BR5.1) ---------------------------------------------------
savepoint fixture;
do $$
begin
  perform auth_fixture.expect('L10 two of three',
    auth_fixture.val_as('service_role', 'select public.run_auth_hygiene(2)::text')::jsonb ->> 'deleted_unconfirmed', '2');
  perform auth_fixture.expect('L10 the oldest went',
    (select count(*) from auth.users where id in ('eeeeeeee-0000-0000-0000-0000000041e8',
      'eeeeeeee-0000-0000-0000-0000000041e9')), 0::bigint);
  perform auth_fixture.expect('L10 the newest stays',
    (select count(*) from auth.users where id = 'eeeeeeee-0000-0000-0000-0000000041e1'), 1::bigint);
  perform auth_fixture.expect('L10 summary',
    (select details from public.activity_log where entity_label = 'Unconfirmed accounts'),
    'Removed 2 accounts never confirmed within 7 days');
  raise notice 'ok L10 batch cap';
end $$;
rollback to savepoint fixture;

-- L11 Sign-up activity: Admin and Staff read it; a driver and anon are refused (BR6.3) ---------------------------
savepoint fixture;
do $$
declare
  v_expected jsonb;
begin
  insert into private.auth_attempts (kind, ip_hash, attempted_at) values
    ('signup', auth_fixture.hash(11), now() - interval '5 minutes'),
    ('signup', auth_fixture.hash(12), now() - interval '30 minutes'),
    ('signup', auth_fixture.hash(13), now() - interval '2 hours'),
    ('reset', auth_fixture.hash(11), now() - interval '5 minutes');
  v_expected := jsonb_build_object(
    'accounts_last_hour', (select count(*) from auth.users where created_at > now() - interval '60 minutes'),
    'signup_attempts_last_hour', 2);
  perform auth_fixture.expect('L11 accounts counted', (v_expected ->> 'accounts_last_hour')::integer >= 3, true);
  perform auth_fixture.expect('L11 admin', auth_fixture.val_as('eeeeeeee-0000-0000-0000-0000000041c1',
    'select public.signup_activity()::text')::jsonb, v_expected);
  perform auth_fixture.expect('L11 staff', auth_fixture.val_as('eeeeeeee-0000-0000-0000-0000000041c2',
    'select public.signup_activity()::text')::jsonb, v_expected);
  perform auth_fixture.expect('L11 driver', auth_fixture.state_as('eeeeeeee-0000-0000-0000-0000000041c3',
    'select public.signup_activity()'), '42501');
  perform auth_fixture.expect('L11 driver message', left(auth_fixture.err_as('eeeeeeee-0000-0000-0000-0000000041c3',
    'select public.signup_activity()'), 9), 'NOT_ADMIN');
  perform auth_fixture.expect('L11 anon', auth_fixture.state_as('anon', 'select public.signup_activity()'), '42501');
  raise notice 'ok L11 sign-up activity';
end $$;
rollback to savepoint fixture;

-- L12 Settings: definer functions with a fixed search_path, the lock, RLS on with no policies -------------------
savepoint fixture;
do $$
begin
  perform auth_fixture.expect('L12 definer and search_path',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('claim_auth_attempt', 'release_auth_attempt', 'run_auth_hygiene', 'signup_activity')
       and p.prosecdef and p.proconfig @> array['search_path=""']), 4::bigint);
  perform auth_fixture.expect('L12 the check takes the advisory lock',
    (select prosrc like '%pg_advisory_xact_lock%' from pg_proc where proname = 'claim_auth_attempt'), true);
  perform auth_fixture.expect('L12 row level security',
    (select relrowsecurity from pg_class where oid = 'private.auth_attempts'::regclass), true);
  perform auth_fixture.expect('L12 no policies',
    (select count(*) from pg_policies where schemaname = 'private' and tablename = 'auth_attempts'), 0::bigint);
  perform auth_fixture.expect('L12 service role only',
    has_function_privilege('anon', 'public.claim_auth_attempt(text, text, integer, integer)', 'execute')
      or has_function_privilege('authenticated', 'public.run_auth_hygiene(integer)', 'execute')
      or has_function_privilege('authenticated', 'public.release_auth_attempt(bigint)', 'execute'), false);
  perform auth_fixture.expect('L12 service role granted',
    has_function_privilege('service_role', 'public.claim_auth_attempt(text, text, integer, integer)', 'execute')
      and has_function_privilege('service_role', 'public.run_auth_hygiene(integer)', 'execute')
      and has_function_privilege('service_role', 'public.release_auth_attempt(bigint)', 'execute'), true);
  perform auth_fixture.expect('L12 activity for signed-in accounts only',
    has_function_privilege('authenticated', 'public.signup_activity()', 'execute')
      and not has_function_privilege('anon', 'public.signup_activity()', 'execute'), true);
  raise notice 'ok L12 settings';
end $$;
rollback to savepoint fixture;

rollback;
