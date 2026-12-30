-- Poll voting fixtures for 20261130120000_poll_voting.sql: the grants and closed vote tables (V01), the new
-- defaults and the open-time backfill (V02), the save rules and the editor on main (V03), the open time on
-- Post and the hidden scheduled poll (V04), logged-out votes and every answer refusal (V05), Driver
-- Verification with claims and claim replacement (V06), unverified polls (V07), the vote lock (V08), a kept
-- Driver Select answer (V09), the poll-open notifications and the bell (V10), the homepage card (V11),
-- results for full admins (V12), the driver lists (V13), no deleting a poll with votes (V16) and an account
-- vote retried past a racing claim (V17).
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild), after
-- layout-category-fixtures.sql:
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/poll-voting-fixtures.sql
--
-- Same conventions as poll-fixtures.sql (supabase/checks/README.md): every assertion calls
-- vote_fixture.expect(), which raises naming the case; one transaction, rolled back at the end; each case runs
-- after `savepoint fixture` and is undone with `rollback to savepoint fixture`. Callers are impersonated with
-- request.jwt.claims and the role setting. now() is fixed for the whole transaction, so time passing is
-- written as the owner moving a poll's times. The races (two claims of one driver, two tabs of one voter, a
-- vote against a claim replacement) need two sessions; this file checks their end states in sequence.
--
-- Accounts: a1 admin, a2 staff, a3 linked to Ann (D1), a4 linked to Bob (D2), a5 linked to Hidden (D3,
-- name hidden), a6 and a7 signed in with no driver. A driver has one account at a time
-- (profiles_driver_id_unique, BR3.7), so a case needing "the driver's other account" moves Ann's link from a3
-- to a7 with vote_fixture.relink(). Drivers: D1-D3 Active, D4 Inactive, D5 AI, D6 Active with no account.
-- Tokens A and B are two logged-out browsers.

begin;

set local client_min_messages = notice;

create schema vote_fixture;

create function vote_fixture.expect(p_label text, p_actual anyelement, p_expected anyelement) returns void
  language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'poll voting fixture failed: %: expected [%], got [%]', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- Acts as p_who ('anon', 'service_role' or an account id) until vote_fixture.as_owner().
create function vote_fixture.act_as(p_who text) returns void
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

create function vote_fixture.as_owner() returns void
  language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- The first value p_sql returns as p_who, as text (raises when p_sql fails).
create function vote_fixture.val_as(p_who text, p_sql text) returns text
  language plpgsql as $$
declare
  v text;
begin
  perform vote_fixture.act_as(p_who);
  execute p_sql into v;
  perform vote_fixture.as_owner();
  return v;
end;
$$;

-- 'ok', or the message of the error p_sql raises as p_who. On an error the block's rollback puts the role back.
create function vote_fixture.err_as(p_who text, p_sql text) returns text
  language plpgsql as $$
begin
  perform vote_fixture.act_as(p_who);
  execute p_sql;
  perform vote_fixture.as_owner();
  return 'ok';
exception when others then
  return sqlerrm;
end;
$$;

-- 'ok', or the SQLSTATE p_sql fails with as p_who.
create function vote_fixture.state_as(p_who text, p_sql text) returns text
  language plpgsql as $$
begin
  perform vote_fixture.act_as(p_who);
  execute p_sql;
  perform vote_fixture.as_owner();
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- What save_poll answers the admin: the unused paths it returns, or the error message.
create function vote_fixture.save(p_poll uuid, p_payload jsonb) returns text
  language plpgsql as $$
declare
  v_expected timestamptz := (select updated_at from public.polls where id = p_poll);
begin
  return vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.save_poll(%L, %L, %L)::text', p_poll, v_expected, p_payload));
exception when others then
  perform vote_fixture.as_owner();
  return sqlerrm;
end;
$$;

create function vote_fixture.post(p_poll uuid, p_posted boolean) returns text
  language sql as $$
  select vote_fixture.err_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.set_poll_posted(%L, %L)', p_poll, p_posted));
$$;

create function vote_fixture.new_poll(p_title text) returns uuid
  language sql as $$
  select vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.create_poll(%L)::text', p_title))::uuid;
$$;

-- A section payload: options given as names, no ids.
create function vote_fixture.section(p_name text, p_type text, p_options text[], p_required boolean,
                                     p_max_length integer default null) returns jsonb
  language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('name', p_name, 'answer_type', p_type, 'is_required', p_required,
    'text_max_length', p_max_length,
    'options', coalesce((select jsonb_agg(jsonb_build_object('name', n) order by i)
                         from unnest(p_options) with ordinality as o (n, i)), '[]'::jsonb)));
$$;

-- The standard questions: Pick (Select One, Required), Many (Select Many), Rate (Star Rating), Rival (Driver
-- Select) and Why (Plain Text, at most 10 characters); all but Pick optional.
create function vote_fixture.std_sections() returns jsonb
  language sql as $$
  select jsonb_build_array(
    vote_fixture.section('Pick', 'single', array['X', 'Y'], true),
    vote_fixture.section('Many', 'multiple', array['P', 'Q', 'R'], false),
    vote_fixture.section('Rate', 'stars', array['S', 'T'], false),
    vote_fixture.section('Rival', 'driver', array[]::text[], false),
    vote_fixture.section('Why', 'text', array[]::text[], false, 10));
$$;

-- A posted poll, open from an hour ago and closing in a day unless told otherwise.
create function vote_fixture.open_poll(p_title text, p_verified boolean default false, p_sections jsonb default null,
                                       p_opens timestamptz default null, p_closes timestamptz default null)
  returns uuid
  language plpgsql as $$
declare
  v_poll uuid := vote_fixture.new_poll(p_title);
  v_result text;
begin
  v_result := vote_fixture.save(v_poll, jsonb_build_object(
    'title', p_title,
    'opens_at', coalesce(p_opens, now() - interval '1 hour'),
    'closes_at', coalesce(p_closes, now() + interval '1 day'),
    'driver_verification', p_verified,
    'sections', coalesce(p_sections, vote_fixture.std_sections())));
  perform vote_fixture.expect('open_poll save ' || p_title, v_result, '{}');
  perform vote_fixture.expect('open_poll post ' || p_title, vote_fixture.post(v_poll, true), 'ok');
  return v_poll;
end;
$$;

create function vote_fixture.sec(p_poll uuid, p_name text) returns text
  language sql as $$
  select id::text from public.poll_sections where poll_id = p_poll and name = p_name;
$$;

create function vote_fixture.opt(p_poll uuid, p_section text, p_name text) returns text
  language sql as $$
  select o.id::text from public.poll_options o join public.poll_sections s on s.id = o.section_id
  where s.poll_id = p_poll and s.name = p_section and o.name = p_name;
$$;

-- What cast_poll_vote answers p_who: 'ok' or the error message.
create function vote_fixture.vote(p_who text, p_poll uuid, p_answers jsonb, p_driver uuid default null,
                                  p_token text default null) returns text
  language sql as $$
  select vote_fixture.err_as(p_who, format('select public.cast_poll_vote(%L::uuid, %L::jsonb, %L::uuid, %L::text)',
    p_poll, p_answers, p_driver, p_token));
$$;

-- The minimal valid answer to the standard questions: Pick = X.
create function vote_fixture.pick_x(p_poll uuid) returns jsonb
  language sql as $$
  select jsonb_build_object(vote_fixture.sec(p_poll, 'Pick'), vote_fixture.opt(p_poll, 'Pick', 'X'));
$$;

create function vote_fixture.mine(p_who text, p_poll uuid, p_token text default null) returns jsonb
  language sql as $$
  select vote_fixture.val_as(p_who, format('select public.my_poll_response(%L::uuid, %L::text)::text', p_poll, p_token))::jsonb;
$$;

create function vote_fixture.card(p_who text, p_token text default null) returns jsonb
  language sql as $$
  select vote_fixture.val_as(p_who, format('select public.poll_card(%L::text)::text', p_token))::jsonb;
$$;

-- The car numbers of this file's drivers in a driver list, as '301,302'.
create function vote_fixture.choices(p_who text, p_poll uuid, p_purpose text) returns text
  language sql as $$
  select coalesce(string_agg(e ->> 'number', ',' order by (e ->> 'number')::integer), '')
  from jsonb_array_elements(vote_fixture.val_as(p_who,
    format('select public.poll_driver_choices(%L::uuid, %L)::text', p_poll, p_purpose))::jsonb) e
  where e ->> 'id' like '99999999-0000-0000-0000-00000000300_';
$$;

create function vote_fixture.responses(p_poll uuid) returns integer
  language sql as $$ select count(*)::integer from public.poll_responses where poll_id = p_poll; $$;

-- Which of this file's accounts hold a kind 7 row for the poll, as 'a3,a4' ('a3*' when read).
create function vote_fixture.k7(p_poll uuid) returns text
  language sql as $$
  select coalesce(string_agg('a' || right(n.user_id::text, 1) || case when n.read_at is not null then '*' else '' end,
                             ',' order by n.user_id), '')
  from public.notifications n
  where n.kind = 7 and n.poll_id = p_poll and n.user_id::text like 'eeeeeeee-0000-0000-0000-0000000030a_';
$$;

-- The poll as the editor on main sends it: no opens_at or driver_verification, and is_required only when
-- p_with_required.
create function vote_fixture.payload_of(p_poll uuid, p_with_required boolean) returns jsonb
  language sql as $$
  select jsonb_build_object('title', p.title, 'description', p.description, 'closes_at', p.closes_at,
    'sections', (
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', s.id, 'name', s.name, 'answer_type', s.answer_type,
          'is_required', case when p_with_required then s.is_required end,
          'text_max_length', s.text_max_length,
          'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.position), '[]'::jsonb)
                      from public.poll_options o where o.section_id = s.id)))
        order by s.position)
      from public.poll_sections s where s.poll_id = p.id))
  from public.polls p where p.id = p_poll;
$$;

-- Moves a driver's link from one account to another, as the full admin a1 would (the profiles guard refuses
-- the owner without an admin caller).
create function vote_fixture.relink(p_from uuid, p_to uuid) returns void
  language plpgsql as $$
declare
  v_driver uuid := (select driver_id from public.profiles where id = p_from);
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', 'eeeeeeee-0000-0000-0000-0000000030a1', 'role', 'authenticated')::text, true);
  update public.profiles set driver_id = null where id = p_from;
  update public.profiles set driver_id = v_driver where id = p_to;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

grant usage on schema vote_fixture to anon, authenticated, service_role;
grant execute on all functions in schema vote_fixture to anon, authenticated, service_role;

-- Base data ------------------------------------------------------------------------------------------------

update public.scoring_settings set triggers_enabled = false;

insert into public.driver_statuses (id, name)
select v.id, v.name from (values (9301, 'Active'), (9302, 'Inactive')) v (id, name)
where not exists (select 1 from public.driver_statuses s where s.name = v.name);
insert into public.driver_classes (id, name, sort_order)
select 9301, 'Alpha', 1 where not exists (select 1 from public.driver_classes where name = 'Alpha');

insert into public.drivers (id, name, car_number, status_id, class_id, iracing_cust_id, is_ai)
select v.id::uuid, v.name, v.car, (select id from public.driver_statuses where name = v.status),
       (select id from public.driver_classes where name = 'Alpha'), v.cust, v.ai
from (values
  ('99999999-0000-0000-0000-000000003001', 'Vote Ann', 301, 'Active', 993000001, false),
  ('99999999-0000-0000-0000-000000003002', 'Vote Bob', 302, 'Active', 993000002, false),
  ('99999999-0000-0000-0000-000000003003', 'Vote Hidden', 303, 'Active', 993000003, false),
  ('99999999-0000-0000-0000-000000003004', 'Vote Inactive', 304, 'Inactive', 993000004, false),
  ('99999999-0000-0000-0000-000000003005', 'Vote AI', 305, 'Active', 993000005, true),
  ('99999999-0000-0000-0000-000000003006', 'Vote Free', 306, 'Active', 993000006, false)
) v (id, name, car, status, cust, ai);

-- The auth.users insert creates a 'driver' profile; every account is re-inserted, because as postgres the
-- profiles guard refuses a role or driver change.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
select ('eeeeeeee-0000-0000-0000-0000000030a' || n)::uuid, 'vote-a' || n || '@example.test', now(),
       jsonb_build_object('display_name', 'Vote A' || n)
from generate_series(1, 7) n;
delete from public.profiles where id::text like 'eeeeeeee-0000-0000-0000-0000000030a_';
insert into public.profiles (id, role, display_name, driver_id) values
  ('eeeeeeee-0000-0000-0000-0000000030a1', 'admin', 'Vote Admin', null),
  ('eeeeeeee-0000-0000-0000-0000000030a2', 'staff', 'Vote Staff', null),
  ('eeeeeeee-0000-0000-0000-0000000030a3', 'driver', 'Vote Ann', '99999999-0000-0000-0000-000000003001'),
  ('eeeeeeee-0000-0000-0000-0000000030a4', 'driver', 'Vote Bob', '99999999-0000-0000-0000-000000003002'),
  ('eeeeeeee-0000-0000-0000-0000000030a5', 'driver', 'Vote Hidden', '99999999-0000-0000-0000-000000003003'),
  ('eeeeeeee-0000-0000-0000-0000000030a6', 'driver', 'Vote Unlinked', null),
  ('eeeeeeee-0000-0000-0000-0000000030a7', 'driver', 'Vote Ann Two', null);
insert into public.account_settings (profile_id, hide_name) values ('eeeeeeee-0000-0000-0000-0000000030a5', true);

insert into public.curated_rounds (subsession_id, start_time, track_name, season_label, round_number)
values (9930001, '2026-06-01 18:00+00', 'Vote Park', 'Vote Season', 1);

savepoint fixture;

-- V01 The vote tables are closed to every API role; the new functions' settings and grants; the two new
--     columns readable (NFR2, BR5.1) ---------------------------------------------------------------------------
do $$
declare
  v_fn text;
begin
  perform vote_fixture.expect('V01 row level security',
    (select bool_and(c.relrowsecurity) from pg_class c
     where c.oid in ('public.poll_responses'::regclass, 'public.poll_answers'::regclass)), true);
  perform vote_fixture.expect('V01 no policies',
    (select count(*)::integer from pg_policies where schemaname = 'public' and tablename in ('poll_responses', 'poll_answers')), 0);
  perform vote_fixture.expect('V01 no table privileges',
    has_table_privilege('anon', 'public.poll_responses', 'select, insert, update, delete')
      or has_table_privilege('authenticated', 'public.poll_responses', 'select, insert, update, delete')
      or has_table_privilege('anon', 'public.poll_answers', 'select, insert, update, delete')
      or has_table_privilege('authenticated', 'public.poll_answers', 'select, insert, update, delete'),
    false);
  perform vote_fixture.expect('V01 authenticated cannot read votes',
    vote_fixture.state_as('eeeeeeee-0000-0000-0000-0000000030a1', 'select count(*) from public.poll_responses'), '42501');

  foreach v_fn in array array['public.cast_poll_vote(uuid, jsonb, uuid, text)', 'public.my_poll_response(uuid, text)',
                              'public.poll_driver_choices(uuid, text)', 'public.poll_card(text)'] loop
    perform vote_fixture.expect('V01 anon ' || v_fn, has_function_privilege('anon', v_fn, 'execute'), true);
    perform vote_fixture.expect('V01 authenticated ' || v_fn, has_function_privilege('authenticated', v_fn, 'execute'), true);
  end loop;
  perform vote_fixture.expect('V01 poll_results',
    has_function_privilege('authenticated', 'public.poll_results(uuid, integer, integer)', 'execute')
      and not has_function_privilege('anon', 'public.poll_results(uuid, integer, integer)', 'execute'), true);
  perform vote_fixture.expect('V01 notify_open_polls',
    has_function_privilege('service_role', 'public.notify_open_polls()', 'execute')
      and not has_function_privilege('authenticated', 'public.notify_open_polls()', 'execute')
      and not has_function_privilege('anon', 'public.notify_open_polls()', 'execute'), true);
  foreach v_fn in array array['private.poll_is_open(text, timestamptz, timestamptz)', 'private.poll_voter_hash(text)',
                              'private.driver_name_hidden(uuid)', 'private.poll_driver_selectable(uuid)',
                              'private.poll_driver_verifiable(uuid)', 'private.poll_notify_open(uuid)',
                              'private.notify_poll_open()'] loop
    perform vote_fixture.expect('V01 closed ' || v_fn,
      has_function_privilege('authenticated', v_fn, 'execute') or has_function_privilege('anon', v_fn, 'execute'), false);
  end loop;
  perform vote_fixture.expect('V01 definers pin an empty search_path',
    (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
     from pg_proc p
     where p.oid in ('public.cast_poll_vote(uuid, jsonb, uuid, text)'::regprocedure,
                     'public.my_poll_response(uuid, text)'::regprocedure,
                     'public.poll_driver_choices(uuid, text)'::regprocedure,
                     'public.poll_card(text)'::regprocedure,
                     'public.poll_results(uuid, integer, integer)'::regprocedure,
                     'public.notify_open_polls()'::regprocedure,
                     'public.open_my_notifications()'::regprocedure)),
    true);
  perform vote_fixture.expect('V01 new poll columns readable',
    has_column_privilege('anon', 'public.polls', 'opens_at', 'select')
      and has_column_privilege('anon', 'public.polls', 'driver_verification', 'select')
      and has_column_privilege('authenticated', 'public.poll_sections', 'is_required', 'select'), true);
  raise notice 'ok V01 grants and closed tables';
end $$;
rollback to savepoint fixture;

-- V02 New polls start verified, new sections Required; the backfill opens posted polls from their first post,
--     keeps a close after the open, and leaves drafts alone (BR1.5, BR8.1, BR8.2). A posted poll always has
--     first_posted_at (polls_first_posted_at_check), so the created_at fallback is never reached here. --------
do $$
declare
  v_poll uuid := vote_fixture.new_poll('Defaults');
begin
  perform vote_fixture.expect('V02 created verified',
    (select driver_verification from public.polls where id = v_poll), true);
  perform vote_fixture.expect('V02 table default',
    (select column_default from information_schema.columns
     where table_schema = 'public' and table_name = 'polls' and column_name = 'driver_verification'), 'true');
  perform vote_fixture.expect('V02 save', vote_fixture.save(v_poll, jsonb_build_object('title', 'Defaults',
    'sections', jsonb_build_array(jsonb_build_object('name', 'Q', 'answer_type', 'single',
      'options', jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')))))), '{}');
  perform vote_fixture.expect('V02 new section Required',
    (select is_required from public.poll_sections where poll_id = v_poll), true);

  -- The migration's backfill statement, run again on rows written the way production holds them.
  insert into public.polls (id, title, status, posted_at, first_posted_at, created_at, closes_at) values
    ('dddddddd-0000-0000-0000-000000003001', 'BF first post', 'posted', now() - interval '1 day',
     now() - interval '3 days', now() - interval '5 days', null),
    ('dddddddd-0000-0000-0000-000000003002', 'BF closing later', 'posted', now() - interval '1 day',
     now() - interval '4 days', now() - interval '5 days', now() + interval '1 day'),
    ('dddddddd-0000-0000-0000-000000003003', 'BF closes early', 'posted', now() - interval '1 day',
     now() - interval '2 days', now() - interval '5 days', now() - interval '3 days');
  insert into public.polls (id, title, created_at) values
    ('dddddddd-0000-0000-0000-000000003004', 'BF draft', now() - interval '5 days');
  update public.polls set opens_at = case
      when closes_at is not null and closes_at <= coalesce(first_posted_at, created_at)
        then closes_at - interval '1 minute'
      else coalesce(first_posted_at, created_at)
    end
  where status = 'posted' and opens_at is null;
  perform vote_fixture.expect('V02 backfill',
    (select string_agg(coalesce(extract(epoch from now() - opens_at)::bigint::text, 'null'), ',' order by id)
     from public.polls where id::text like 'dddddddd-0000-0000-0000-00000000300_'),
    (3 * 86400)::text || ',' || (4 * 86400)::text || ',' || (3 * 86400 + 60)::text || ',null');
  perform vote_fixture.expect('V02 backfilled polls readable by anon',
    vote_fixture.val_as('anon', $q$select count(*)::text from public.polls where id::text like 'dddddddd-0000-0000-0000-00000000300_'$q$),
    '3');
  raise notice 'ok V02 defaults and backfill';
end $$;
rollback to savepoint fixture;

-- V03 The save rules: open time format, close after open, the new keys' formats, Driver Select takes no
--     options; the editor on main (no new keys) keeps the stored values, a missing open time is filled in and
--     the schedule flag is saved off (BR1.1-BR1.6, BR2.1) ------------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.new_poll('Rules');
  v_ok jsonb := jsonb_build_array(vote_fixture.section('Q', 'single', array['A', 'B'], true));
  v_old jsonb;
begin
  perform vote_fixture.expect('V03 old editor save',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'Rules', 'is_schedule_vote', true, 'sections', jsonb_build_array(
      jsonb_build_object('name', 'Q', 'answer_type', 'single',
        'options', jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')))))),
    '{}');
  perform vote_fixture.expect('V03 old editor row',
    (select (opens_at = now())::text || '/' || driver_verification::text || '/' || is_schedule_vote::text
     from public.polls where id = v_poll), 'true/true/false');

  perform vote_fixture.expect('V03 bad open time',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'T', 'opens_at', 'soon', 'sections', v_ok)), 'invalid:opens_at:format');
  perform vote_fixture.expect('V03 close before open',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'T', 'opens_at', now() + interval '2 days',
      'closes_at', now() + interval '1 day', 'sections', v_ok)), 'invalid:closes_at:before_open');
  perform vote_fixture.expect('V03 close equal to open',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'T', 'opens_at', now() + interval '1 day',
      'closes_at', now() + interval '1 day', 'sections', v_ok)), 'invalid:closes_at:before_open');
  perform vote_fixture.expect('V03 verification format',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'T', 'driver_verification', 'yes', 'sections', v_ok)),
    'invalid:driver_verification:format');
  perform vote_fixture.expect('V03 required format',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'T', 'sections',
      jsonb_build_array(jsonb_set(v_ok -> 0, '{is_required}', '"yes"')))), 'invalid:section.1.is_required:format');
  perform vote_fixture.expect('V03 Driver Select with an option',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'T', 'sections',
      jsonb_build_array(vote_fixture.section('Who', 'driver', array['A'], true)))), 'invalid:section.1.options:count');
  -- A table check, not only the payload: the answer type list now has driver.
  perform vote_fixture.expect('V03 every type saves',
    vote_fixture.save(v_poll, jsonb_build_object('title', 'Rules', 'opens_at', now() + interval '1 hour',
      'closes_at', now() + interval '2 days', 'driver_verification', false, 'sections', vote_fixture.std_sections())), '{}');
  perform vote_fixture.expect('V03 read back',
    (select string_agg(s.answer_type || ':' || s.is_required::text || ':' ||
            (select count(*) from public.poll_options o where o.section_id = s.id)::text, ',' order by s.position)
     from public.poll_sections s where s.poll_id = v_poll),
    'single:true:2,multiple:false:3,stars:false:2,driver:false:0,text:false:0');
  perform vote_fixture.expect('V03 open time and verification saved',
    (select (opens_at = now() + interval '1 hour')::text || '/' || driver_verification::text
     from public.polls where id = v_poll), 'true/false');

  -- The editor on main: no opens_at, driver_verification or is_required keys.
  v_old := vote_fixture.payload_of(v_poll, false);
  perform vote_fixture.expect('V03 old editor keeps the new values', vote_fixture.save(v_poll, v_old), '{}');
  perform vote_fixture.expect('V03 kept',
    (select (opens_at = now() + interval '1 hour')::text || '/' || driver_verification::text || '/' ||
            (select string_agg(s.is_required::text, ',' order by s.position) from public.poll_sections s where s.poll_id = p.id)
     from public.polls p where p.id = v_poll), 'true/false/true,false,false,false,false');
  perform vote_fixture.expect('V03 null verification keeps the stored value',
    vote_fixture.save(v_poll, v_old || jsonb_build_object('driver_verification', null)), '{}');
  perform vote_fixture.expect('V03 still unverified', (select driver_verification from public.polls where id = v_poll), false);

  -- A blank open time saves on a draft, then Post refuses it; a posted poll cannot clear it.
  perform vote_fixture.expect('V03 blank open time on a draft',
    vote_fixture.save(v_poll, v_old || jsonb_build_object('opens_at', '')), '{}');
  perform vote_fixture.expect('V03 cleared', (select opens_at from public.polls where id = v_poll), null::timestamptz);
  perform vote_fixture.expect('V03 post without an open time', vote_fixture.post(v_poll, true), 'invalid:opens_at:required');
  perform vote_fixture.expect('V03 open time set',
    vote_fixture.save(v_poll, v_old || jsonb_build_object('opens_at', now() - interval '1 hour')), '{}');
  perform vote_fixture.expect('V03 post', vote_fixture.post(v_poll, true), 'ok');
  perform vote_fixture.expect('V03 posted poll cannot clear it',
    vote_fixture.save(v_poll, v_old || jsonb_build_object('opens_at', null)), 'invalid:opens_at:required');
  -- The direct table check, even from the owner.
  begin
    update public.polls set closes_at = opens_at where id = v_poll;
    perform vote_fixture.expect('V03 table check', 'updated', 'refused');
  exception when check_violation then
    null;
  end;
  raise notice 'ok V03 save rules';
end $$;
rollback to savepoint fixture;

-- V04 A posted poll before its open time is hidden from everyone but full admins, takes no votes, has no card,
--     no driver lists and no notifications; once the open time passes it shows and notifies (BR7.1, BR6.1) --
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Scheduled', false, null, now() + interval '1 hour', now() + interval '1 day');
  v_who text;
begin
  foreach v_who in array array['anon', 'eeeeeeee-0000-0000-0000-0000000030a2', 'eeeeeeee-0000-0000-0000-0000000030a3'] loop
    perform vote_fixture.expect('V04 poll hidden from ' || v_who,
      vote_fixture.val_as(v_who, format('select count(*)::text from public.polls where id = %L', v_poll)), '0');
    perform vote_fixture.expect('V04 sections hidden from ' || v_who,
      vote_fixture.val_as(v_who, format('select count(*)::text from public.poll_sections where poll_id = %L', v_poll)), '0');
    perform vote_fixture.expect('V04 options hidden from ' || v_who,
      vote_fixture.val_as(v_who, format('select count(*)::text from public.poll_options o join public.poll_sections s '
        'on s.id = o.section_id where s.poll_id = %L', v_poll)), '0');
  end loop;
  perform vote_fixture.expect('V04 full admin reads it',
    vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a1',
      format('select count(*)::text from public.poll_options o join public.poll_sections s on s.id = o.section_id '
        'where s.poll_id = %L', v_poll)), '7');
  perform vote_fixture.expect('V04 no vote',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, vote_fixture.pick_x(v_poll)), 'poll_not_open');
  perform vote_fixture.expect('V04 no card', vote_fixture.card('anon'), null::jsonb);
  perform vote_fixture.expect('V04 no driver list', vote_fixture.choices('anon', v_poll, 'select'), '');
  perform vote_fixture.expect('V04 no notifications', vote_fixture.k7(v_poll), '');

  -- Time passes: the owner moves the open time back.
  update public.polls set opens_at = now() - interval '1 minute' where id = v_poll;
  perform vote_fixture.expect('V04 shows',
    vote_fixture.val_as('anon', format('select count(*)::text from public.polls where id = %L', v_poll)), '1');
  perform vote_fixture.expect('V04 notifies the linked accounts', vote_fixture.k7(v_poll), 'a3,a4,a5');
  perform vote_fixture.expect('V04 card', vote_fixture.card('anon') ->> 'id', v_poll::text);
  perform vote_fixture.expect('V04 votes',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, vote_fixture.pick_x(v_poll)), 'ok');
  raise notice 'ok V04 scheduled poll';
end $$;
rollback to savepoint fixture;

-- V05 Logged-out voting by token (only its hash is stored), a re-vote replacing the answers, the voter's own
--     response, and every answer refusal (BR3.1, BR3.7, BR4.1-BR4.4, BR5.3) ------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Answers');
  v_a text := repeat('A', 43);
  v_b text := repeat('B', 43);
  v_pick text := vote_fixture.sec(v_poll, 'Pick');
  v_many text := vote_fixture.sec(v_poll, 'Many');
  v_rate text := vote_fixture.sec(v_poll, 'Rate');
  v_rival text := vote_fixture.sec(v_poll, 'Rival');
  v_why text := vote_fixture.sec(v_poll, 'Why');
  v_x jsonb;
  v_full jsonb;
  v_mine jsonb;
  v_response uuid;
  v_draft uuid := vote_fixture.new_poll('Draft');
begin
  v_x := vote_fixture.pick_x(v_poll);
  perform vote_fixture.expect('V05 no token', vote_fixture.vote('anon', v_poll, v_x), 'voter_token_required');
  perform vote_fixture.expect('V05 short token', vote_fixture.vote('anon', v_poll, v_x, null, 'short'), 'voter_token_required');
  perform vote_fixture.expect('V05 token with other characters',
    vote_fixture.vote('anon', v_poll, v_x, null, repeat('A', 42) || '='), 'voter_token_required');

  perform vote_fixture.expect('V05 nothing answered', vote_fixture.vote('anon', v_poll, '{}', null, v_a), 'missing:section.1');
  perform vote_fixture.expect('V05 blank Required',
    vote_fixture.vote('anon', v_poll, jsonb_build_object(v_pick, ' '), null, v_a), 'missing:section.1');
  perform vote_fixture.expect('V05 option from another question',
    vote_fixture.vote('anon', v_poll, jsonb_build_object(v_pick, vote_fixture.opt(v_poll, 'Many', 'P')), null, v_a),
    'invalid:section.1');
  perform vote_fixture.expect('V05 Select One given a list',
    vote_fixture.vote('anon', v_poll, jsonb_build_object(v_pick, jsonb_build_array(vote_fixture.opt(v_poll, 'Pick', 'X'))), null, v_a),
    'invalid:section.1');
  perform vote_fixture.expect('V05 Select Many not a list',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_many, vote_fixture.opt(v_poll, 'Many', 'P')), null, v_a),
    'invalid:section.2');
  perform vote_fixture.expect('V05 Select Many twice',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_many,
      jsonb_build_array(vote_fixture.opt(v_poll, 'Many', 'P'), vote_fixture.opt(v_poll, 'Many', 'P'))), null, v_a),
    'invalid:section.2');
  perform vote_fixture.expect('V05 six stars',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rate,
      jsonb_build_object(vote_fixture.opt(v_poll, 'Rate', 'S'), 6)), null, v_a), 'invalid:section.3');
  perform vote_fixture.expect('V05 stars as text',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rate,
      jsonb_build_object(vote_fixture.opt(v_poll, 'Rate', 'S'), '3')), null, v_a), 'invalid:section.3');
  perform vote_fixture.expect('V05 rating another question''s option',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rate,
      jsonb_build_object(vote_fixture.opt(v_poll, 'Pick', 'X'), 3)), null, v_a), 'invalid:section.3');
  perform vote_fixture.expect('V05 inactive driver',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rival, '99999999-0000-0000-0000-000000003004'), null, v_a),
    'invalid:section.4');
  perform vote_fixture.expect('V05 AI driver',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rival, '99999999-0000-0000-0000-000000003005'), null, v_a),
    'invalid:section.4');
  perform vote_fixture.expect('V05 hidden driver',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rival, '99999999-0000-0000-0000-000000003003'), null, v_a),
    'invalid:section.4');
  perform vote_fixture.expect('V05 not a driver id',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rival, 'nope'), null, v_a), 'invalid:section.4');
  perform vote_fixture.expect('V05 unknown driver',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_rival, gen_random_uuid()), null, v_a), 'invalid:section.4');
  perform vote_fixture.expect('V05 text too long',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_why, 'abcdefghijk'), null, v_a), 'invalid:section.5');
  perform vote_fixture.expect('V05 unknown question',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(gen_random_uuid(), 'x'), null, v_a), 'invalid:answers:section');
  perform vote_fixture.expect('V05 answers not an object',
    vote_fixture.vote('anon', v_poll, '[]', null, v_a), 'invalid:answers:format');
  perform vote_fixture.expect('V05 answers over 64 KB',
    vote_fixture.vote('anon', v_poll, v_x || jsonb_build_object(v_why, repeat('a', 70000)), null, v_a), 'answers_too_large');
  perform vote_fixture.expect('V05 nothing stored by the refusals', vote_fixture.responses(v_poll), 0);

  v_full := jsonb_build_object(
    v_pick, vote_fixture.opt(v_poll, 'Pick', 'X'),
    v_many, jsonb_build_array(vote_fixture.opt(v_poll, 'Many', 'P'), vote_fixture.opt(v_poll, 'Many', 'R')),
    v_rate, jsonb_build_object(vote_fixture.opt(v_poll, 'Rate', 'S'), 4, vote_fixture.opt(v_poll, 'Rate', 'T'), 2),
    v_rival, '99999999-0000-0000-0000-000000003006',
    v_why, '  Fast  ');
  perform vote_fixture.expect('V05 full vote', vote_fixture.vote('anon', v_poll, v_full, null, v_a), 'ok');
  perform vote_fixture.expect('V05 stored by hash only',
    (select (user_id is null)::text || '/' || (voter_key_hash = encode(sha256(convert_to(v_a, 'UTF8')), 'hex'))::text
            || '/' || coalesce(driver_id::text, 'null') || '/' || verified::text
     from public.poll_responses where poll_id = v_poll), 'true/true/null/false');
  perform vote_fixture.expect('V05 the token itself is nowhere',
    (select count(*)::integer from public.poll_responses r where r::text like '%' || v_a || '%'), 0);
  perform vote_fixture.expect('V05 answer rows',
    (select count(*)::integer from public.poll_answers a join public.poll_responses r on r.id = a.response_id
     where r.poll_id = v_poll), 7);

  v_mine := vote_fixture.mine('anon', v_poll, v_a);
  v_response := (v_mine ->> 'response_id')::uuid;
  perform vote_fixture.expect('V05 mine single', v_mine -> 'answers' ->> v_pick, vote_fixture.opt(v_poll, 'Pick', 'X'));
  perform vote_fixture.expect('V05 mine multiple', v_mine -> 'answers' -> v_many,
    jsonb_build_array(vote_fixture.opt(v_poll, 'Many', 'P'), vote_fixture.opt(v_poll, 'Many', 'R')));
  perform vote_fixture.expect('V05 mine stars', v_mine -> 'answers' -> v_rate,
    jsonb_build_object(vote_fixture.opt(v_poll, 'Rate', 'S'), 4, vote_fixture.opt(v_poll, 'Rate', 'T'), 2));
  perform vote_fixture.expect('V05 mine driver', v_mine -> 'answers' -> v_rival,
    '{"id": "99999999-0000-0000-0000-000000003006", "name": "Vote Free", "number": 306, "number_text": "306"}'::jsonb);
  perform vote_fixture.expect('V05 mine text trimmed', v_mine -> 'answers' ->> v_why, 'Fast');
  perform vote_fixture.expect('V05 other token sees nothing', vote_fixture.mine('anon', v_poll, v_b), null::jsonb);
  perform vote_fixture.expect('V05 no token sees nothing', vote_fixture.mine('anon', v_poll), null::jsonb);
  perform vote_fixture.expect('V05 an account sees nothing',
    vote_fixture.mine('eeeeeeee-0000-0000-0000-0000000030a6', v_poll, v_a), null::jsonb);

  -- Two tabs of one voter end as one response with the second tab's answers (BR3.7).
  perform vote_fixture.expect('V05 re-vote', vote_fixture.vote('anon', v_poll,
    jsonb_build_object(v_pick, vote_fixture.opt(v_poll, 'Pick', 'Y'), v_why, ''), null, v_a), 'ok');
  perform vote_fixture.expect('V05 still one response', vote_fixture.responses(v_poll), 1);
  v_mine := vote_fixture.mine('anon', v_poll, v_a);
  perform vote_fixture.expect('V05 same response', (v_mine ->> 'response_id')::uuid, v_response);
  perform vote_fixture.expect('V05 answers replaced in full', v_mine -> 'answers',
    jsonb_build_object(v_pick, vote_fixture.opt(v_poll, 'Pick', 'Y')));
  perform vote_fixture.expect('V05 a second browser is a second response',
    vote_fixture.vote('anon', v_poll, v_x, null, v_b), 'ok');
  perform vote_fixture.expect('V05 two responses', vote_fixture.responses(v_poll), 2);

  perform vote_fixture.expect('V05 draft', vote_fixture.vote('anon', v_draft, '{}', null, v_a), 'poll_not_open');
  perform vote_fixture.expect('V05 unknown poll', vote_fixture.vote('anon', gen_random_uuid(), '{}', null, v_a), 'poll_not_open');
  update public.polls set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 minute' where id = v_poll;
  perform vote_fixture.expect('V05 closed', vote_fixture.vote('anon', v_poll, v_x, null, v_a), 'poll_closed');
  raise notice 'ok V05 logged-out votes and refusals';
end $$;
rollback to savepoint fixture;

-- V06 A Required Star Rating needs every option rated (BR4.1) ----------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Stars', false,
    jsonb_build_array(vote_fixture.section('Rate', 'stars', array['S', 'T'], true)));
  v_rate text := vote_fixture.sec(v_poll, 'Rate');
begin
  perform vote_fixture.expect('V06 one of two rated',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a6', v_poll,
      jsonb_build_object(v_rate, jsonb_build_object(vote_fixture.opt(v_poll, 'Rate', 'S'), 3))), 'missing:section.1');
  perform vote_fixture.expect('V06 both rated',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a6', v_poll,
      jsonb_build_object(v_rate, jsonb_build_object(vote_fixture.opt(v_poll, 'Rate', 'S'), 3,
                                                    vote_fixture.opt(v_poll, 'Rate', 'T'), 5))), 'ok');
  raise notice 'ok V06 Required stars';
end $$;
rollback to savepoint fixture;

-- V07 Driver Verification: a pick is needed without a linked driver, AI and hidden drivers cannot be claimed,
--     one response per driver, a linked account replaces a claim, the replaced claimant must pick again, and
--     a second account of a driver that voted by account is refused (BR3.2-BR3.6) ---------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Verified', true);
  v_a text := repeat('A', 43);
  v_b text := repeat('B', 43);
  v_x jsonb;
  v_claim uuid;
begin
  v_x := vote_fixture.pick_x(v_poll);
  perform vote_fixture.expect('V07 verify list', vote_fixture.choices('anon', v_poll, 'verify'), '301,302,304,306');
  perform vote_fixture.expect('V07 no pick', vote_fixture.vote('anon', v_poll, v_x, null, v_a), 'driver_required');
  perform vote_fixture.expect('V07 AI', vote_fixture.vote('anon', v_poll, v_x, '99999999-0000-0000-0000-000000003005', v_a),
    'driver_invalid');
  perform vote_fixture.expect('V07 hidden', vote_fixture.vote('anon', v_poll, v_x, '99999999-0000-0000-0000-000000003003', v_a),
    'driver_invalid');
  perform vote_fixture.expect('V07 unknown', vote_fixture.vote('anon', v_poll, v_x, gen_random_uuid(), v_a), 'driver_invalid');
  perform vote_fixture.expect('V07 an inactive driver may claim',
    vote_fixture.vote('anon', v_poll, v_x, '99999999-0000-0000-0000-000000003004', v_b), 'ok');

  perform vote_fixture.expect('V07 claim Ann', vote_fixture.vote('anon', v_poll, v_x, '99999999-0000-0000-0000-000000003001', v_a), 'ok');
  select id into v_claim from public.poll_responses where poll_id = v_poll and driver_id = '99999999-0000-0000-0000-000000003001';
  perform vote_fixture.expect('V07 claim row',
    (select driver_source || '/' || verified::text from public.poll_responses where id = v_claim), 'claim/true');
  perform vote_fixture.expect('V07 Ann claimed again',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a6', v_poll, v_x, '99999999-0000-0000-0000-000000003001'),
    'driver_already_voted');
  perform vote_fixture.expect('V07 verify list drops claimed drivers', vote_fixture.choices('anon', v_poll, 'verify'), '302,306');
  perform vote_fixture.expect('V07 the index holds one per driver', (
    select case when count(*) = 1 then 'one' else 'more' end
    from public.poll_responses where poll_id = v_poll and driver_id = '99999999-0000-0000-0000-000000003001'), 'one');
  begin
    insert into public.poll_responses (poll_id, user_id, driver_id, driver_source, verified)
    values (v_poll, 'eeeeeeee-0000-0000-0000-0000000030a6', '99999999-0000-0000-0000-000000003001', 'claim', true);
    perform vote_fixture.expect('V07 unique index', 'inserted', 'refused');
  exception when unique_violation then
    null;
  end;

  -- Ann's own account replaces the claim (BR3.5).
  perform vote_fixture.expect('V07 account replaces the claim',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, v_x), 'ok');
  perform vote_fixture.expect('V07 claim gone', (select count(*)::integer from public.poll_responses where id = v_claim), 0);
  perform vote_fixture.expect('V07 account row',
    (select user_id::text || '/' || driver_source from public.poll_responses
     where poll_id = v_poll and driver_id = '99999999-0000-0000-0000-000000003001'),
    'eeeeeeee-0000-0000-0000-0000000030a3/account');
  perform vote_fixture.expect('V07 the replaced browser has no response', vote_fixture.mine('anon', v_poll, v_a), null::jsonb);
  perform vote_fixture.expect('V07 the replaced browser must pick again',
    vote_fixture.vote('anon', v_poll, v_x, null, v_a), 'driver_required');
  perform vote_fixture.expect('V07 and cannot take Ann back',
    vote_fixture.vote('anon', v_poll, v_x, '99999999-0000-0000-0000-000000003001', v_a), 'driver_already_voted');
  perform vote_fixture.expect('V07 Ann re-votes into the same response',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, v_x), 'ok');
  perform vote_fixture.relink('eeeeeeee-0000-0000-0000-0000000030a3', 'eeeeeeee-0000-0000-0000-0000000030a7');
  perform vote_fixture.expect('V07 Ann''s new account',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a7', v_poll, v_x), 'driver_already_voted');

  -- An unlinked account claims Bob; Bob's account then replaces it.
  perform vote_fixture.expect('V07 unlinked account needs a pick',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a6', v_poll, v_x), 'driver_required');
  perform vote_fixture.expect('V07 unlinked account claims Bob',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a6', v_poll, v_x, '99999999-0000-0000-0000-000000003002'), 'ok');
  perform vote_fixture.expect('V07 Bob replaces it', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a4', v_poll, v_x), 'ok');
  perform vote_fixture.expect('V07 end state',
    (select string_agg(coalesce(right(user_id::text, 3), 'tok') || ':' || right(driver_id::text, 1) || ':' || driver_source,
                       ',' order by right(driver_id::text, 1))
     from public.poll_responses where poll_id = v_poll),
    '0a3:1:account,0a4:2:account,tok:4:claim');
  -- The hidden driver's own account still votes as that driver.
  perform vote_fixture.expect('V07 hidden driver''s own account',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a5', v_poll, v_x), 'ok');
  raise notice 'ok V07 verification and claims';
end $$;
rollback to savepoint fixture;

-- V08 Without verification an account's driver is recorded but not exclusive, and browsers vote freely
--     (BR3.8) ------------------------------------------------------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Open to all', false);
  v_x jsonb;
begin
  v_x := vote_fixture.pick_x(v_poll);
  perform vote_fixture.expect('V08 Ann', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, v_x), 'ok');
  perform vote_fixture.relink('eeeeeeee-0000-0000-0000-0000000030a3', 'eeeeeeee-0000-0000-0000-0000000030a7');
  perform vote_fixture.expect('V08 Ann''s new account', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a7', v_poll, v_x), 'ok');
  perform vote_fixture.expect('V08 a pick is ignored',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a6', v_poll, v_x, '99999999-0000-0000-0000-000000003002'), 'ok');
  perform vote_fixture.expect('V08 browser', vote_fixture.vote('anon', v_poll, v_x, null, repeat('A', 43)), 'ok');
  perform vote_fixture.expect('V08 rows',
    (select string_agg(coalesce(right(driver_id::text, 1), '-') || ':' || coalesce(driver_source, '-') || ':' || verified::text,
                       ',' order by coalesce(right(driver_id::text, 1), '-'))
     from public.poll_responses where poll_id = v_poll),
    '-:-:false,-:-:false,1:account:false,1:account:false');
  raise notice 'ok V08 unverified poll';
end $$;
rollback to savepoint fixture;

-- V09 Once a poll has a vote: renames, the open time and the editor on main still save; Driver Verification,
--     Required, Max Length and the options do not (BR2.3) ---------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Locked', false);
  v_base jsonb;
begin
  perform vote_fixture.expect('V09 vote', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll,
    vote_fixture.pick_x(v_poll)), 'ok');
  perform vote_fixture.expect('V09 has votes', private.poll_has_votes(v_poll), true);
  v_base := vote_fixture.payload_of(v_poll, true);
  perform vote_fixture.expect('V09 unchanged save', vote_fixture.save(v_poll, v_base), '{}');
  perform vote_fixture.expect('V09 main editor save', vote_fixture.save(v_poll, vote_fixture.payload_of(v_poll, false)), '{}');
  perform vote_fixture.expect('V09 rename', vote_fixture.save(v_poll, jsonb_set(v_base, '{sections,0,name}', '"Pick again"')), '{}');
  perform vote_fixture.expect('V09 open time', vote_fixture.save(v_poll,
    v_base || jsonb_build_object('opens_at', now() - interval '3 hours')), '{}');
  perform vote_fixture.expect('V09 verification',
    vote_fixture.save(v_poll, v_base || jsonb_build_object('driver_verification', true)), 'locked_by_votes');
  perform vote_fixture.expect('V09 Required',
    vote_fixture.save(v_poll, jsonb_set(v_base, '{sections,1,is_required}', 'true')), 'locked_by_votes');
  perform vote_fixture.expect('V09 Max Length',
    vote_fixture.save(v_poll, jsonb_set(v_base, '{sections,4,text_max_length}', '20')), 'locked_by_votes');
  perform vote_fixture.expect('V09 add an option',
    vote_fixture.save(v_poll, jsonb_set(v_base, '{sections,1,options}',
      (v_base #> '{sections,1,options}') || jsonb_build_array(jsonb_build_object('name', 'New')))), 'locked_by_votes');
  perform vote_fixture.expect('V09 retype to Driver Select',
    vote_fixture.save(v_poll, jsonb_set(jsonb_set(v_base, '{sections,2,answer_type}', '"driver"'), '{sections,2,options}', '[]')),
    'locked_by_votes');
  perform vote_fixture.expect('V09 settings unchanged',
    (select p.driver_verification::text || '/' ||
            (select string_agg(s.is_required::text, ',' order by s.position) from public.poll_sections s where s.poll_id = p.id)
     from public.polls p where p.id = v_poll), 'false/true,false,false,false,false');
  raise notice 'ok V09 vote lock';
end $$;
rollback to savepoint fixture;

-- V10 A Driver Select answer stays valid on a re-vote after the driver became inactive; nobody new can pick
--     them (BR4.5) ----------------------------------------------------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Kept driver', false);
  v_rival text := vote_fixture.sec(v_poll, 'Rival');
  v_free jsonb;
begin
  v_free := vote_fixture.pick_x(v_poll) || jsonb_build_object(v_rival, '99999999-0000-0000-0000-000000003006');
  perform vote_fixture.expect('V10 pick Free', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, v_free), 'ok');
  update public.drivers set status_id = (select id from public.driver_statuses where name = 'Inactive')
  where id = '99999999-0000-0000-0000-000000003006';
  perform vote_fixture.expect('V10 kept on re-vote', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, v_free), 'ok');
  perform vote_fixture.expect('V10 new voter refused',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a4', v_poll, v_free), 'invalid:section.4');
  perform vote_fixture.expect('V10 changing to another inactive driver refused',
    vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll,
      vote_fixture.pick_x(v_poll) || jsonb_build_object(v_rival, '99999999-0000-0000-0000-000000003004')), 'invalid:section.4');
  raise notice 'ok V10 kept driver answer';
end $$;
rollback to savepoint fixture;

-- V11 Poll-open notifications: created on opening for driver-linked accounts, read by a vote for every
--     account of that driver, pending first and left unread in the bell, removed when unread on unpost (also a
--     closed poll) or when the open time moves later, and filled in by the 15-minute job (BR6.1-BR6.5) -------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Notify', true);
  v_closed uuid;
  v jsonb;
begin
  perform vote_fixture.expect('V11 created', vote_fixture.k7(v_poll), 'a3,a4,a5');
  perform vote_fixture.expect('V11 dedupe key',
    (select string_agg(distinct dedupe_key, ',') from public.notifications where poll_id = v_poll), '7:' || v_poll::text);

  -- A browser claims Ann: her account's row is read too (Bob's own vote below covers the voter's row).
  perform vote_fixture.expect('V11 a browser claims Ann', vote_fixture.vote('anon', v_poll,
    vote_fixture.pick_x(v_poll), '99999999-0000-0000-0000-000000003001', repeat('A', 43)), 'ok');
  perform vote_fixture.expect('V11 read for Ann''s account', vote_fixture.k7(v_poll), 'a3*,a4,a5');

  -- The bell: Bob has his pending row and an older round notification.
  insert into public.notifications (user_id, kind, subsession_id, dedupe_key, created_at)
  values ('eeeeeeee-0000-0000-0000-0000000030a4', 1, 9930001, '1:9930001', now() + interval '1 minute');
  v := vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a4', 'select public.open_my_notifications()::text')::jsonb;
  perform vote_fixture.expect('V11 pending first',
    concat_ws('|', v -> 'items' -> 0 ->> 'kind', v -> 'items' -> 0 ->> 'poll_title', v -> 'items' -> 0 ->> 'was_unread',
              v -> 'items' -> 1 ->> 'kind'), '7|Notify|true|1');
  perform vote_fixture.expect('V11 pending left unread', vote_fixture.k7(v_poll), 'a3*,a4,a5');
  perform vote_fixture.expect('V11 the rest marked',
    (select (read_at is not null)::text from public.notifications where dedupe_key = '1:9930001'), 'true');
  perform vote_fixture.expect('V11 unread_left', (v ->> 'unread_left')::integer, 1);
  perform vote_fixture.expect('V11 Bob votes', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a4', v_poll,
    vote_fixture.pick_x(v_poll)), 'ok');
  v := vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a4', 'select public.open_my_notifications()::text')::jsonb;
  perform vote_fixture.expect('V11 no longer pending', concat_ws('|', v -> 'items' -> 0 ->> 'kind', v ->> 'unread_left'), '1|0');

  -- Unpost removes the unread rows only; a re-post sends the missing ones again.
  perform vote_fixture.expect('V11 unpost', vote_fixture.post(v_poll, false), 'ok');
  perform vote_fixture.expect('V11 unread removed', vote_fixture.k7(v_poll), 'a3*,a4*');
  perform vote_fixture.expect('V11 repost', vote_fixture.post(v_poll, true), 'ok');
  perform vote_fixture.expect('V11 Hidden notified again', vote_fixture.k7(v_poll), 'a3*,a4*,a5');

  -- The open time moved later removes them; nothing new until it opens again.
  update public.polls set opens_at = now() + interval '1 hour' where id = v_poll;
  perform vote_fixture.expect('V11 moved later', vote_fixture.k7(v_poll), 'a3*,a4*');

  -- A closed poll keeps its rows until it is unposted.
  v_closed := vote_fixture.open_poll('Notify closed', false);
  update public.polls set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 minute' where id = v_closed;
  perform vote_fixture.expect('V11 closed keeps them', vote_fixture.k7(v_closed), 'a3,a4,a5');
  perform vote_fixture.expect('V11 closed unposted', vote_fixture.post(v_closed, false), 'ok');
  perform vote_fixture.expect('V11 closed rows removed', vote_fixture.k7(v_closed), '');
  raise notice 'ok V11 notifications';
end $$;
rollback to savepoint fixture;

-- V12 The 15-minute job notifies accounts linked after a poll opened, unless their driver has voted; only
--     service_role may run it (BR6.1, NFR5) -------------------------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Job', true);
begin
  perform vote_fixture.expect('V12 Bob votes', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a4', v_poll,
    vote_fixture.pick_x(v_poll)), 'ok');
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
    ('eeeeeeee-0000-0000-0000-0000000030a8', 'vote-a8@example.test', now(), '{"display_name":"Vote A8"}'),
    ('eeeeeeee-0000-0000-0000-0000000030a9', 'vote-a9@example.test', now(), '{"display_name":"Vote A9"}');
  delete from public.profiles where id in ('eeeeeeee-0000-0000-0000-0000000030a8', 'eeeeeeee-0000-0000-0000-0000000030a9');
  insert into public.profiles (id, role, display_name, driver_id) values
    ('eeeeeeee-0000-0000-0000-0000000030a8', 'driver', 'Vote Bob Two', null),
    ('eeeeeeee-0000-0000-0000-0000000030a9', 'driver', 'Vote Free', '99999999-0000-0000-0000-000000003006');
  -- Bob moves to a new account after voting: that account is not notified.
  perform vote_fixture.relink('eeeeeeee-0000-0000-0000-0000000030a4', 'eeeeeeee-0000-0000-0000-0000000030a8');
  perform vote_fixture.expect('V12 authenticated refused',
    vote_fixture.state_as('eeeeeeee-0000-0000-0000-0000000030a1', 'select public.notify_open_polls()'), '42501');
  perform vote_fixture.expect('V12 anon refused', vote_fixture.state_as('anon', 'select public.notify_open_polls()'), '42501');
  perform vote_fixture.expect('V12 job', vote_fixture.val_as('service_role', 'select public.notify_open_polls()::text'), '1');
  perform vote_fixture.expect('V12 only the new account whose driver has not voted', vote_fixture.k7(v_poll), 'a3,a4*,a5,a9');
  perform vote_fixture.expect('V12 again creates nothing',
    vote_fixture.val_as('service_role', 'select public.notify_open_polls()::text'), '0');
  raise notice 'ok V12 notification job';
end $$;
rollback to savepoint fixture;

-- V13 The homepage card: the open poll closing soonest with no response from the caller's account, driver or
--     browser; never a scheduled poll; only id, title, description and closes_at (BR7.2) -------------------------
do $$
declare
  v_soon uuid := vote_fixture.open_poll('Soon', false);
  v_later uuid := vote_fixture.open_poll('Later', true, null, null, now() + interval '2 days');
  v_open uuid := vote_fixture.open_poll('No close', false);
  v_a text := repeat('A', 43);
begin
  perform vote_fixture.open_poll('Scheduled', false, null, now() + interval '1 hour', now() + interval '2 hours');
  update public.polls set closes_at = null where id = v_open;
  perform vote_fixture.expect('V13 anon', vote_fixture.card('anon') ->> 'id', v_soon::text);
  perform vote_fixture.expect('V13 keys',
    (select string_agg(k, ',' order by k) from jsonb_object_keys(vote_fixture.card('anon')) k), 'closes_at,description,id,title');

  perform vote_fixture.vote('anon', v_soon, vote_fixture.pick_x(v_soon), null, v_a);
  perform vote_fixture.expect('V13 browser voted', vote_fixture.card('anon', v_a) ->> 'title', 'Later');
  perform vote_fixture.expect('V13 other browsers unaffected', vote_fixture.card('anon') ->> 'title', 'Soon');

  perform vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_soon, vote_fixture.pick_x(v_soon));
  perform vote_fixture.expect('V13 account voted', vote_fixture.card('eeeeeeee-0000-0000-0000-0000000030a3') ->> 'title', 'Later');
  perform vote_fixture.relink('eeeeeeee-0000-0000-0000-0000000030a3', 'eeeeeeee-0000-0000-0000-0000000030a7');
  perform vote_fixture.expect('V13 the driver''s new account',
    vote_fixture.card('eeeeeeee-0000-0000-0000-0000000030a7') ->> 'title', 'Later');
  -- A browser that claimed Bob's driver hides the poll from Bob's account too.
  perform vote_fixture.vote('anon', v_later, vote_fixture.pick_x(v_later), '99999999-0000-0000-0000-000000003002', v_a);
  perform vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a4', v_soon, vote_fixture.pick_x(v_soon));
  perform vote_fixture.expect('V13 claimed driver', vote_fixture.card('eeeeeeee-0000-0000-0000-0000000030a4') ->> 'title', 'No close');
  perform vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a4', v_open, vote_fixture.pick_x(v_open));
  perform vote_fixture.expect('V13 all voted', vote_fixture.card('eeeeeeee-0000-0000-0000-0000000030a4'), null::jsonb);
  raise notice 'ok V13 homepage card';
end $$;
rollback to savepoint fixture;

-- V14 Results for full admins only: counts, star averages and spread, driver totals, a page of responses
--     with real driver names (BR5.2, BR5.5) ---------------------------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Results', false);
  v_rate text := vote_fixture.sec(v_poll, 'Rate');
  v_rival text := vote_fixture.sec(v_poll, 'Rival');
  v_s text := vote_fixture.opt(v_poll, 'Rate', 'S');
  v jsonb;
  v_who text;
begin
  perform vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll, vote_fixture.pick_x(v_poll)
    || jsonb_build_object(v_rate, jsonb_build_object(v_s, 4), v_rival, '99999999-0000-0000-0000-000000003006'));
  perform vote_fixture.vote('anon', v_poll, jsonb_build_object(vote_fixture.sec(v_poll, 'Pick'),
    vote_fixture.opt(v_poll, 'Pick', 'Y'), v_rate, jsonb_build_object(v_s, 2)), null, repeat('A', 43));
  perform vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a5', v_poll, vote_fixture.pick_x(v_poll));

  v := vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.poll_results(%L)::text', v_poll))::jsonb;
  perform vote_fixture.expect('V14 total', (v ->> 'total')::integer, 3);
  perform vote_fixture.expect('V14 Select One counts',
    (select string_agg(o ->> 'name' || '=' || (o ->> 'count'), ',') from jsonb_array_elements(v -> 'sections' -> 0 -> 'options') o),
    'X=2,Y=1');
  perform vote_fixture.expect('V14 stars',
    (v -> 'sections' -> 2 -> 'options' -> 0 ->> 'average') || ' ' || (v -> 'sections' -> 2 -> 'options' -> 0 -> 'stars')::text,
    '3.00 [0, 1, 0, 1, 0]');
  perform vote_fixture.expect('V14 answered', (v -> 'sections' -> 2 ->> 'answered')::integer, 2);
  perform vote_fixture.expect('V14 drivers',
    (v -> 'sections' -> 3 -> 'drivers' -> 0 ->> 'number') || '/' || (v -> 'sections' -> 3 -> 'drivers' -> 0 ->> 'count'), '306/1');
  perform vote_fixture.expect('V14 real names for admins',
    (select count(*)::integer from jsonb_array_elements(v -> 'responses') r where r -> 'driver' ->> 'name' = 'Vote Hidden'), 1);
  perform vote_fixture.expect('V14 answer label',
    (select r -> 'answers' ->> v_rival from jsonb_array_elements(v -> 'responses') r where r -> 'answers' ? v_rival),
    '#306 Vote Free');
  perform vote_fixture.expect('V14 page',
    (select jsonb_array_length(vote_fixture.val_as('eeeeeeee-0000-0000-0000-0000000030a1',
       format('select public.poll_results(%L, 2, 2)::text', v_poll))::jsonb -> 'responses')), 1);

  foreach v_who in array array['eeeeeeee-0000-0000-0000-0000000030a2', 'eeeeeeee-0000-0000-0000-0000000030a3'] loop
    perform vote_fixture.expect('V14 refused ' || v_who,
      vote_fixture.err_as(v_who, format('select public.poll_results(%L)', v_poll)), 'not_allowed');
  end loop;
  perform vote_fixture.expect('V14 anon', vote_fixture.state_as('anon', format('select public.poll_results(%L)', v_poll)), '42501');
  perform vote_fixture.expect('V14 unknown poll',
    vote_fixture.err_as('eeeeeeee-0000-0000-0000-0000000030a1', format('select public.poll_results(%L)', gen_random_uuid())),
    'not_found');
  raise notice 'ok V14 results';
end $$;
rollback to savepoint fixture;

-- V15 The two driver lists: Driver Select is active, non-AI, not hidden; nothing for a closed, draft or
--     unknown poll or an unknown purpose (BR4.3, BR5.4) ---------------------------------------------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Lists', false);
  v_draft uuid := vote_fixture.new_poll('Lists draft');
begin
  perform vote_fixture.expect('V15 select', vote_fixture.choices('anon', v_poll, 'select'), '301,302,306');
  perform vote_fixture.expect('V15 verify', vote_fixture.choices('eeeeeeee-0000-0000-0000-0000000030a6', v_poll, 'verify'),
    '301,302,304,306');
  perform vote_fixture.expect('V15 only id, number (also as typed) and name',
    (select string_agg(k, ',' order by k) from jsonb_object_keys(vote_fixture.val_as('anon',
       format('select (public.poll_driver_choices(%L, %L) -> 0)::text', v_poll, 'select'))::jsonb) k), 'id,name,number,number_text');
  perform vote_fixture.expect('V15 unknown purpose', vote_fixture.choices('anon', v_poll, 'all'), '');
  perform vote_fixture.expect('V15 draft', vote_fixture.choices('anon', v_draft, 'select'), '');
  perform vote_fixture.expect('V15 unknown poll', vote_fixture.choices('anon', gen_random_uuid(), 'select'), '');
  update public.polls set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 minute' where id = v_poll;
  perform vote_fixture.expect('V15 closed', vote_fixture.choices('anon', v_poll, 'select'), '');
  raise notice 'ok V15 driver lists';
end $$;
rollback to savepoint fixture;

-- V16 A poll with votes cannot be deleted, even once unposted; one without votes can (R-01) -------------------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Delete voted', false);
  v_empty uuid := vote_fixture.open_poll('Delete empty', false);
begin
  perform vote_fixture.expect('V16 vote', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll,
    vote_fixture.pick_x(v_poll)), 'ok');
  perform vote_fixture.expect('V16 posted', vote_fixture.err_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.delete_poll(%L)', v_poll)), 'posted_cannot_delete');
  perform vote_fixture.expect('V16 unpost', vote_fixture.post(v_poll, false), 'ok');
  perform vote_fixture.expect('V16 unposted with votes', vote_fixture.err_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.delete_poll(%L)', v_poll)), 'poll_has_votes');
  perform vote_fixture.expect('V16 votes kept', vote_fixture.responses(v_poll), 1);
  perform vote_fixture.expect('V16 unpost empty', vote_fixture.post(v_empty, false), 'ok');
  perform vote_fixture.expect('V16 no votes deletes', vote_fixture.err_as('eeeeeeee-0000-0000-0000-0000000030a1',
    format('select public.delete_poll(%L)', v_empty)), 'ok');
  perform vote_fixture.expect('V16 gone', (select count(*)::integer from public.polls where id = v_empty), 0);
  raise notice 'ok V16 delete with votes';
end $$;
rollback to savepoint fixture;

-- V17 An account whose insert hits a claim of its driver that landed after its check replaces the claim on a
--     retry (BR3.5). A trigger inserts the claim inside the account's own insert to stand in for the second
--     session; that claim is undone with the failed insert, so this checks the retry, not the delete. -------
do $$
declare
  v_poll uuid := vote_fixture.open_poll('Race', true);
begin
  create sequence vote_fixture.race_seq;
  create function vote_fixture.race_claim() returns trigger
    language plpgsql as $f$
  begin
    if new.driver_source = 'account' then
      if nextval('vote_fixture.race_seq') = 1 then
        insert into public.poll_responses (poll_id, voter_key_hash, driver_id, driver_source, verified)
        values (new.poll_id, repeat('c', 64), new.driver_id, 'claim', true);
      end if;
    end if;
    return new;
  end;
  $f$;
  grant usage on schema vote_fixture to public;
  grant usage on sequence vote_fixture.race_seq to public;
  create trigger race_claim before insert on public.poll_responses
    for each row execute function vote_fixture.race_claim();

  perform vote_fixture.expect('V17 account vote', vote_fixture.vote('eeeeeeee-0000-0000-0000-0000000030a3', v_poll,
    vote_fixture.pick_x(v_poll)), 'ok');
  perform vote_fixture.expect('V17 inserted twice', (select last_value from vote_fixture.race_seq), 2::bigint);
  perform vote_fixture.expect('V17 the account holds the driver',
    (select string_agg(coalesce(right(user_id::text, 3), 'tok') || ':' || driver_source, ',')
     from public.poll_responses where poll_id = v_poll), '0a3:account');
  raise notice 'ok V17 account retry past a claim';
end $$;
rollback to savepoint fixture;

rollback;
