-- Admin-only driver delete, and the prior-veterans read for the homepage Season Leaders card
-- (intent 261209-driver-edit-season-leade; FR7.3, FR13, NFR1, NFR2; rules BR5.3, BR7.3, BR9.5).
--
-- What:
--   1. The drivers delete policy "admin delete drivers" now checks public.is_full_admin() (role admin) instead
--      of public.is_admin() (admin or staff). Deleting a driver cascades through their scores, penalties,
--      awards and links, so only a full Admin may do it, from the site or straight through the API. The
--      insert and update policies are unchanged: Staff keep every other driver edit (BR5.4).
--   2. public.prior_veteran_driver_ids(p_season_id): the ids of drivers with 3 or more appearances (distinct
--      rounds, exhibition and test rounds left out) in any championship season numbered lower than the given
--      season. They are not rookie-eligible in that season. This is the awards page's rookie rule
--      (src/lib/results/awards.ts), so the homepage card can find the current season's rookies without
--      reading every past season's results. A championship season is one named ATC<n>, the same rule as
--      isChampionshipSeason (src/lib/results/shared.ts). It returns ids only, never names, and reads only
--      what race_score_results_public already shows anon (which drivers have rows in which rounds), so it is
--      callable by anon and authenticated.
--
-- Why in the database: who may delete a driver is an access rule (team rule), and a page check alone would
-- leave the API open to Staff.
--
-- Expand only: the code on main lets Staff reach the delete only through the admin page, which refuses them
-- after this change ships, and nothing on main calls the new function. Undo with
-- supabase/down/20261209120000_admin_only_driver_delete_and_prior_veterans.down.sql.

-- 1. Delete policy (BR5.3) -----------------------------------------------------------------------------------

drop policy "admin delete drivers" on public.drivers;
create policy "admin delete drivers" on public.drivers for delete using (public.is_full_admin());

-- 2. Prior veterans (BR7.3, BR9.5) ---------------------------------------------------------------------------

create function public.prior_veteran_driver_ids(p_season_id uuid) returns setof uuid
  language sql stable security definer
  set search_path = ''
  as $$
  select distinct v.driver_id
  from (
    select r.driver_id
    from public.race_score_results r
    join public.seasons s on s.id = r.season_id
    where s.name ~* '^\s*ATC[0-9]+\s*$'
      and s.number < (select t.number from public.seasons t where t.id = p_season_id)
      and not exists (
        select 1 from public.round_overrides o
        where o.subsession_id = r.subsession_id and (o.is_exhibition or o.is_test)
      )
    group by r.driver_id, r.season_id
    having count(distinct r.subsession_id) >= 3
  ) v;
$$;

comment on function public.prior_veteran_driver_ids(uuid) is
  'Driver ids with 3+ non-exhibition appearances in an earlier championship season: not rookie-eligible in p_season_id. Ids only.';

revoke all on function public.prior_veteran_driver_ids(uuid) from public;
grant execute on function public.prior_veteran_driver_ids(uuid) to anon, authenticated, service_role;
