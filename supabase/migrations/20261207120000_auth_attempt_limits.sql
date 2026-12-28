-- Sign-up and password-reset limits, the scheduled clean-up of unconfirmed accounts and the admin sign-up
-- counts (intent 261207-signup-abuse; FR2, FR5, FR6, NFR1, NFR3; rules BR2.1-BR2.9, BR5.1-BR5.4, BR6.3).
--
-- What:
--   1. private.auth_attempts: one row per accepted request that makes Supabase Auth send an email (a sign-up
--      or a password reset), keyed by a keyed hash of the visitor's IP group, never the address. Row Level
--      Security on, no policies, no grants to the API roles: only the definer functions below touch it.
--   2. public.claim_auth_attempt(kind, ip_hash, ip_limit, site_limit): counts the hash's attempts of that kind
--      in the last 60 minutes (and, for sign-ups, every sign-up attempt), refuses with ip_limit or site_limit,
--      or records the attempt and returns its id. Checks of one kind are serialised with a transaction
--      advisory lock, so two requests can never both take the last slot (BR2.3). The limits come from the
--      server code (src/lib/authAttempts.ts) and are range-checked here (BR2.9).
--   3. public.release_auth_attempt(id): deletes one attempt, used when Supabase refused the call because the
--      bot check failed, so failed checks never fill the site-wide ceiling (BR2.5).
--   4. public.run_auth_hygiene(max): the 15-minute job deletes up to `max` accounts (oldest first) never
--      confirmed 7 days after sign-up, with role driver, no driver link and not the Broadcaster, clearing
--      their reporter links first as admin_delete_user does. A run that deletes any adds one summary Activity
--      Log entry with no address in it; the deleted accounts' "user added" entries stay (owner's decision).
--      It also purges attempts older than 24 hours (BR5.1-BR5.3).
--   5. public.signup_activity(): accounts created and sign-up attempts in the last hour, for the admin home
--      banner; Admin and Staff only, checked inside (BR6.3).
--   The first three functions run only for service_role (BR2.4, BR5.4); the Worker calls them with the service
--   key.
--
-- Why in the database: the limits and the clean-up are access and business rules (team rule, NFR3), and only
-- the database can count and record in one atomic step.
--
-- Expand only: new objects, nothing on main reads or changes them. Undo with
-- supabase/down/20261207120000_auth_attempt_limits.down.sql.

-- 1. The attempts table --------------------------------------------------------------------------------------

create table private.auth_attempts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('signup', 'reset')),
  ip_hash text not null check (char_length(ip_hash) between 16 and 64),
  attempted_at timestamptz not null default now()
);

comment on table private.auth_attempts is
  'Accepted sign-up and reset requests for the hourly limits, kept 24 hours. No policies or grants; read and written only by the auth attempt definer functions.';

alter table private.auth_attempts enable row level security;
revoke all on table private.auth_attempts from public, anon, authenticated;

create index auth_attempts_kind_time_idx on private.auth_attempts (kind, attempted_at);
create index auth_attempts_kind_ip_time_idx on private.auth_attempts (kind, ip_hash, attempted_at);

-- 2. The check (BR2.1-BR2.4, BR2.9) ----------------------------------------------------------------------------

create function public.claim_auth_attempt(p_kind text, p_ip_hash text, p_ip_limit integer, p_site_limit integer)
  returns jsonb
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_window timestamptz := now() - interval '60 minutes';
  v_id bigint;
begin
  if p_kind is null or p_kind not in ('signup', 'reset') then
    raise exception 'INVALID: unknown attempt kind' using errcode = 'invalid_parameter_value';
  end if;
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 64 then
    raise exception 'INVALID: bad ip hash' using errcode = 'invalid_parameter_value';
  end if;
  if p_ip_limit is null or p_ip_limit not between 1 and 1000 then
    raise exception 'INVALID: ip limit out of range' using errcode = 'invalid_parameter_value';
  end if;
  -- Sign-ups also have a site-wide ceiling; resets have none, so their site limit must be left out.
  if p_kind = 'signup' and (p_site_limit is null or p_site_limit not between 1 and 1000) then
    raise exception 'INVALID: site limit out of range' using errcode = 'invalid_parameter_value';
  end if;
  if p_kind = 'reset' and p_site_limit is not null then
    raise exception 'INVALID: resets take no site limit' using errcode = 'invalid_parameter_value';
  end if;

  -- One check of a kind at a time, until this transaction ends, so the count and the insert are one step.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('auth_attempt:' || p_kind));

  if (select count(*) from private.auth_attempts a
      where a.kind = p_kind and a.ip_hash = p_ip_hash and a.attempted_at > v_window) >= p_ip_limit then
    return jsonb_build_object('allowed', false, 'reason', 'ip_limit', 'attempt_id', null);
  end if;
  if p_kind = 'signup'
     and (select count(*) from private.auth_attempts a
          where a.kind = 'signup' and a.attempted_at > v_window) >= p_site_limit then
    return jsonb_build_object('allowed', false, 'reason', 'site_limit', 'attempt_id', null);
  end if;

  insert into private.auth_attempts (kind, ip_hash) values (p_kind, p_ip_hash) returning id into v_id;
  return jsonb_build_object('allowed', true, 'reason', 'ok', 'attempt_id', v_id);
end;
$$;

comment on function public.claim_auth_attempt(text, text, integer, integer) is
  'service_role: the hourly sign-up and reset limits; records the attempt when allowed (BR2.1-BR2.3, BR2.9).';

-- 3. Release (BR2.5) -------------------------------------------------------------------------------------------

create function public.release_auth_attempt(p_attempt_id bigint) returns boolean
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  delete from private.auth_attempts a where a.id = p_attempt_id;
  return found;
end;
$$;

comment on function public.release_auth_attempt(bigint) is
  'service_role: removes one attempt that Supabase refused for a failed bot check, so it stops counting (BR2.5).';

-- 4. The scheduled clean-up (BR5.1-BR5.3) ---------------------------------------------------------------------

create function public.run_auth_hygiene(p_max integer default 50) returns jsonb
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_ids uuid[];
  v_deleted integer := 0;
  v_purged integer := 0;
begin
  if p_max is null or p_max not between 1 and 1000 then
    raise exception 'INVALID: batch size out of range' using errcode = 'invalid_parameter_value';
  end if;

  select coalesce(array_agg(s.id), '{}') into v_ids
  from (
    select u.id
    from auth.users u
    join public.profiles p on p.id = u.id
    where u.email_confirmed_at is null
      and u.created_at < now() - interval '7 days'
      and p.role = 'driver'
      and p.driver_id is null
      and not p.is_broadcaster
    order by u.created_at, u.id
    limit p_max
  ) s;

  if cardinality(v_ids) > 0 then
    -- As admin_delete_user: keep any incident report, without its reporter.
    update public.incident_reports r set reporter_id = null where r.reporter_id = any (v_ids);
    -- No row lock above (the safe-update scan reads any FOR UPDATE as an UPDATE), so the delete re-checks
    -- that the account is still unconfirmed: one confirmed meanwhile is kept.
    delete from auth.users u where u.id = any (v_ids) and u.email_confirmed_at is null;
    get diagnostics v_deleted = row_count;
  end if;

  if v_deleted > 0 then
    insert into public.activity_log (actor_id, actor_name, action, entity_type, entity_label, details)
    values (null, 'System', 'delete', 'user', 'Unconfirmed accounts',
            format('Removed %s accounts never confirmed within 7 days', v_deleted));
  end if;

  delete from private.auth_attempts a where a.attempted_at < now() - interval '24 hours';
  get diagnostics v_purged = row_count;

  return jsonb_build_object('deleted_unconfirmed', v_deleted, 'purged_attempts', v_purged);
end;
$$;

comment on function public.run_auth_hygiene(integer) is
  'service_role: the 15-minute job deletes up to p_max accounts unconfirmed after 7 days (role driver, unlinked, not the Broadcaster), logs one summary entry and purges attempts older than 24 hours (BR5.1-BR5.3).';

revoke all on function public.claim_auth_attempt(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.release_auth_attempt(bigint) from public, anon, authenticated;
revoke all on function public.run_auth_hygiene(integer) from public, anon, authenticated;
grant execute on function public.claim_auth_attempt(text, text, integer, integer) to service_role;
grant execute on function public.release_auth_attempt(bigint) to service_role;
grant execute on function public.run_auth_hygiene(integer) to service_role;

-- 5. Sign-up activity for the admin home (BR6.1-BR6.3) --------------------------------------------------------

create function public.signup_activity() returns jsonb
  language plpgsql stable security definer
  set search_path = ''
  as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN: Only Admin and Staff can read sign-up activity' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'accounts_last_hour',
    (select count(*) from auth.users u where u.created_at > now() - interval '60 minutes'),
    'signup_attempts_last_hour',
    (select count(*) from private.auth_attempts a
     where a.kind = 'signup' and a.attempted_at > now() - interval '60 minutes'));
end;
$$;

comment on function public.signup_activity() is
  'Admin and Staff: accounts created and sign-up attempts in the last hour, for the admin home banner (BR6.1-BR6.3).';

revoke all on function public.signup_activity() from public, anon;
grant execute on function public.signup_activity() to authenticated;
