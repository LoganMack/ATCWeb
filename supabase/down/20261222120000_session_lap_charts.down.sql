-- Undoes 20261222120000_session_lap_charts.sql: drops the lap-charts storage policies, their helper
-- private.is_unreferenced_lap_chart_object and the bucket, the masked view, the three functions and the
-- session_lap_charts table.
--
-- Data is lost: every stored lap chart goes with the table. Delete the stored originals first (Storage >
-- lap-charts in the dashboard, or the Storage API), because the bucket row is removed here and Storage
-- refuses to drop a bucket that still holds objects. Revert the site code first, so nothing reads the view or
-- calls the functions.

drop policy "admin delete unreferenced lap charts" on storage.objects;
drop policy "full admin delete lap charts" on storage.objects;
drop policy "admin upload lap charts" on storage.objects;
drop policy "admin read lap charts" on storage.objects;
drop function private.is_unreferenced_lap_chart_object(text);

-- Storage blocks direct deletes from its tables unless asked; the bucket must already be empty.
set local storage.allow_delete_query = 'true';
delete from storage.buckets where id = 'lap-charts';

drop view public.session_lap_charts_shown;
drop function public.delete_session_lap_chart(bigint, text, integer);
drop function public.set_session_lap_chart_original(bigint, text, integer, integer, text);
drop function public.save_session_lap_chart(bigint, text, integer, bigint, jsonb, jsonb);
drop table public.session_lap_charts;
