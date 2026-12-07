-- Down script for 20261207120000_auth_attempt_limits.sql.
--
-- Drops the sign-up activity, clean-up, release and check functions and the attempts table. The counted
-- attempts go with it (they are kept at most 24 hours anyway). Accounts the clean-up already deleted, and its
-- summary Activity Log entries, are not brought back.

drop function if exists public.signup_activity();
drop function if exists public.run_auth_hygiene(integer);
drop function if exists public.release_auth_attempt(bigint);
drop function if exists public.claim_auth_attempt(text, text, integer, integer);
drop table if exists private.auth_attempts;
