-- Delete the accounts made by the sign-up abuse of 6-7 December 2026 (intent 261207-signup-abuse; FR4,
-- BR4.1, BR4.2, WF8).
--
-- What was wrong: a script used the public sign-up form to create accounts named user5x4gdddz342ds and
-- ugser541xyz2rxrs, each with someone else's email address, so Supabase sent confirmation emails to people
-- who never asked for them. None of these accounts is a league member.
--
-- What this does, in one transaction: it picks only accounts with one of those two usernames, created on
-- or after 6 December 2026 (UTC), with no driver link, role driver and not the Broadcaster (BR4.1). It
-- first returns their addresses and creation times, so the owner can save the list, then deletes their
-- "user added" Activity Log entries (matched by entity id), clears any incident report's reporter link (as
-- admin_delete_user does) and deletes the accounts, whose profiles go with them.
--
-- Safe to re-run (BR4.2): a second run matches nothing and changes nothing. This file never holds an
-- address; the README log records the date and the count only.
--
-- The Supabase SQL editor shows only the last result (the counts). To save the address list, run the
-- select in step 1 on its own first; it changes nothing.

begin;

create temporary table signup_abuse_targets on commit drop as
select u.id, u.email, u.created_at
from auth.users u
join public.profiles p on p.id = u.id
where u.raw_user_meta_data ->> 'display_name' in ('user5x4gdddz342ds', 'ugser541xyz2rxrs')
  and u.created_at >= timestamptz '2026-12-06 00:00:00+00'
  and p.driver_id is null
  and p.role = 'driver'
  and not p.is_broadcaster;

-- 1. The list to save: every matching address and when it was created.
select t.email, t.created_at
from signup_abuse_targets t
order by t.created_at, t.id;

-- 2. Their "user added" Activity Log entries.
with removed as (
  delete from public.activity_log l
  using signup_abuse_targets t
  where l.action = 'add'
    and l.entity_type = 'user'
    and l.entity_id = t.id::text
  returning l.id
)
select count(*) as activity_entries_removed from removed;

-- 3. Keep any incident report, without its reporter (as admin_delete_user does).
update public.incident_reports r
set reporter_id = null
from signup_abuse_targets t
where r.reporter_id = t.id;

-- 4. The accounts; their profiles are deleted with them.
with removed as (
  delete from auth.users u
  using signup_abuse_targets t
  where u.id = t.id
  returning u.id
)
select count(*) as accounts_removed from removed;

commit;
