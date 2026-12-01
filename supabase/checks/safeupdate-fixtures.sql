-- Safe-update fixtures for 20261201120000_rating_state_where_clause.sql: no function in public or private
-- runs an UPDATE or DELETE without a WHERE clause (S01), and, where this session may load pg-safeupdate,
-- the Series iRating recompute and its error recorder run under it (S02).
--
-- Why: Supabase loads pg-safeupdate on every PostgREST connection (the authenticator role's
-- session_preload_libraries), and it refuses an UPDATE or DELETE without a WHERE clause, even inside a
-- definer function or a trigger. psql sessions do not load it, so the other fixture files never see that
-- refusal; on 2026-12-01 it rolled back a whole results upload.
--
-- Runs against an empty database rebuilt from supabase/migrations/ (CI job migrations-rebuild):
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/checks/safeupdate-fixtures.sql
--
-- Same conventions as scoring-fixtures.sql (supabase/checks/README.md): one transaction, rolled back at the end.

begin;

set local client_min_messages = notice;

-- S01 Every UPDATE and DELETE in a SQL or PL/pgSQL function of public or private has a WHERE ----------
-- A text scan of each body with comments removed. `on conflict ... do update set` has no table name after
-- UPDATE and is skipped; it is not refused by safeupdate.
do $$
declare
  v_found text;
begin
  select string_agg(format('%s: %s %s', s.fn, s.verb, s.tbl), '; ' order by s.fn, s.tbl) into v_found
  from (
    select n.nspname || '.' || p.proname as fn, m[1] as verb, m[2] as tbl, m[3] as rest
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    cross join lateral regexp_matches(
      regexp_replace(lower(p.prosrc), '--[^\n]*', '', 'g'),
      '\m(update|delete\s+from)\s+([a-z_][a-z0-9_.]*)\M([^;]*?)(?=;|\$\$|$)', 'g') as m
    where n.nspname in ('public', 'private')
      and p.prokind = 'f'
      and l.lanname in ('sql', 'plpgsql')
  ) s
  where s.tbl <> 'set'
    and s.rest !~ '\mwhere\M';

  if v_found is not null then
    raise exception 'safeupdate fixture failed: S01 UPDATE or DELETE without a WHERE clause: %', v_found;
  end if;
  raise notice 'ok S01 every UPDATE and DELETE has a WHERE';
end $$;

-- S02 The rating recompute and error recorder run under pg-safeupdate -------------------------------
-- LOAD needs a role allowed to load the library; where it is refused this case says so and is skipped,
-- and S01 still covers it. Loading lasts for this session, so it comes last.
do $$
begin
  begin
    execute 'load ''safeupdate''';
  exception when others then
    raise notice 'skip S02: could not load safeupdate here (%)', sqlerrm;
    return;
  end;

  insert into private.rating_queue (pending_from) values ('-infinity');
  perform private.rating_recompute();
  if (select count(*) from private.rating_queue) <> 0 then
    raise exception 'safeupdate fixture failed: S02 the recompute did not empty the queue';
  end if;
  if not (select s.last_run_at is not null from private.rating_state s) then
    raise exception 'safeupdate fixture failed: S02 the recompute did not record its run';
  end if;

  perform private.rating_record_error('safeupdate fixture');
  if not (select s.last_error = 'safeupdate fixture' from private.rating_state s) then
    raise exception 'safeupdate fixture failed: S02 the error was not recorded';
  end if;
  raise notice 'ok S02 the rating recompute and error recorder run under safeupdate';
end $$;

rollback;
