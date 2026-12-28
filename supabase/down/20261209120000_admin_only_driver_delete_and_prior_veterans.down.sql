-- Down script for 20261209120000_admin_only_driver_delete_and_prior_veterans.sql.
--
-- Puts back the drivers delete policy as the baseline had it (public.is_admin(): Admin or Staff) and drops
-- public.prior_veteran_driver_ids. Run it only while no deployed code calls the function: the homepage
-- Season Leaders card would then show its unavailable message.

drop function if exists public.prior_veteran_driver_ids(uuid);

drop policy "admin delete drivers" on public.drivers;
create policy "admin delete drivers" on public.drivers for delete using (public.is_admin());
