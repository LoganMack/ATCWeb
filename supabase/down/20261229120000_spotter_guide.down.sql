-- Undoes 20261229120000_spotter_guide.sql: drops the render functions, views, table and bucket, and
-- liveries.car_name.
--
-- Data is lost: every livery's chosen car and the record of the pictures. Revert the site code first and stop
-- running the render script. Then empty the bucket (Storage > spotter-cars in the dashboard, or the Storage
-- API), because its row is removed here and Storage refuses to drop a bucket that still holds objects.

-- Storage blocks direct deletes from its tables unless asked; the bucket must already be empty.
set local storage.allow_delete_query = 'true';
delete from storage.buckets where id = 'spotter-cars';

drop function public.clear_stale_spotter_renders();
drop function public.save_spotter_render(uuid, text);
drop function public.spotter_render_jobs();
drop view public.driver_last_cars;
drop view public.spotter_renders_shown;
drop table public.spotter_renders;
drop view private.spotter_wanted;

-- The column's check and grants go with it.
alter table public.liveries drop column car_name;
