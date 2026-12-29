-- Spotter Guide: a public picture of each driver's active livery.
--
-- What: this migration adds
--   * liveries.car_name, which of the four series cars a livery is painted for (null until the driver picks);
--   * private.spotter_wanted, the pictures that should exist now: the active livery of each linked driver and
--     season, with its car and the driver's number for that season, and a fingerprint of those three;
--   * public.spotter_renders, one row per picture made, and public.spotter_renders_shown, what pages read;
--   * the public storage bucket spotter-cars (WebP, 300 KB at most), at <livery_id>/<fingerprint>.webp;
--   * public.driver_last_cars, the series car each driver last raced, for drivers with no picture;
--   * three service_role functions for the render script's endpoints (src/pages/api/spotter/): the pictures to
--     make, saving one, and clearing those no longer wanted.
--
-- Why in the database: who is public is an access rule. The paint files stay private (liveries policies are
-- unchanged); only a picture is public. A driver who hides their name gets no picture, because paints often
-- carry the name. A picture whose livery, car or number has changed stops showing at once, so the guide never
-- shows a wrong car, and the script replaces it on its next run.
--
-- Expand only: a nullable column, new objects and grants. The code on main never sends car_name, so its
-- uploads keep working. Undo with supabase/down/20261229120000_spotter_guide.down.sql.

-- 1. The livery's car. The names match src/lib/carSpecs.ts and the race data.
alter table public.liveries add column car_name text
  constraint liveries_car_name_check check (car_name in (
    'Hyundai Veloster N TCR', 'Hyundai Elantra N TCR', 'Honda Civic Type R TCR', 'Audi RS3 LMS Gen2 TCR'
  ));

comment on column public.liveries.car_name is
  'The series car this livery is painted for. Null on liveries uploaded before the Spotter Guide.';

grant insert (car_name) on table public.liveries to authenticated;
grant update (car_name) on table public.liveries to authenticated;

-- 2. The pictures that should exist. The base .tga of a livery never changes, so its id stands for the paint.
--    account_settings is read directly, not through private.hidden_drivers, whose answer depends on the caller.
create view private.spotter_wanted as
select
  w.livery_id,
  w.profile_id,
  w.driver_id,
  w.season_id,
  w.car_name,
  w.car_number,
  md5(w.livery_id::text || '|' || w.car_name || '|' || w.car_number::text) as fingerprint
from (
  select
    l.id as livery_id,
    l.profile_id,
    l.driver_id,
    l.season_id,
    l.car_name,
    coalesce(n.car_number, d.car_number) as car_number
  from public.liveries l
  join public.profiles p on p.id = l.profile_id and p.driver_id = l.driver_id
  join public.drivers d on d.id = l.driver_id and not d.is_ai
  left join public.driver_season_car_numbers n on n.driver_id = l.driver_id and n.season_id = l.season_id
  left join public.account_settings s on s.profile_id = l.profile_id
  where l.is_active and l.car_name is not null and not coalesce(s.hide_name, false)
) w
where w.car_number is not null;

comment on view private.spotter_wanted is
  'The Spotter Guide pictures that should exist now, each with a fingerprint of its livery, car and number.';

revoke all on table private.spotter_wanted from public, anon, authenticated, service_role;

-- 3. The pictures made.
create table public.spotter_renders (
  livery_id uuid primary key references public.liveries (id) on delete cascade,
  fingerprint text not null,
  image_path text not null unique,
  rendered_at timestamptz not null default now(),
  constraint spotter_renders_path_check check (image_path = livery_id::text || '/' || fingerprint || '.webp')
);

comment on table public.spotter_renders is
  'Spotter Guide pictures in the spotter-cars bucket. Read through spotter_renders_shown; written by the render endpoints.';

alter table public.spotter_renders enable row level security;
revoke all on table public.spotter_renders from public, anon, authenticated, service_role;

create view public.spotter_renders_shown with (security_invoker = false, security_barrier = true) as
select w.driver_id, w.season_id, w.car_name, w.car_number, r.image_path
from public.spotter_renders r
join private.spotter_wanted w on w.livery_id = r.livery_id and w.fingerprint = r.fingerprint;

comment on view public.spotter_renders_shown is
  'Each driver''s current Spotter Guide picture per season. Leaves out drivers who hide their name and outdated pictures.';

revoke all on table public.spotter_renders_shown from public, anon, authenticated, service_role;
grant select on table public.spotter_renders_shown to anon, authenticated;

-- The car a driver without a picture is shown in. curated_race_results_shown already shows every driver's car
-- in every race, so this gives away nothing new. Other cars (one-off events) are skipped.
create view public.driver_last_cars with (security_invoker = false, security_barrier = true) as
select distinct on (d.id) d.id as driver_id, r.car_name
from public.drivers d
join public.curated_race_results r on r.cust_id = d.iracing_cust_id
join public.curated_rounds c on c.subsession_id = r.subsession_id
where not d.is_ai
  and r.car_name in (
    'Hyundai Veloster N TCR', 'Hyundai Elantra N TCR', 'Honda Civic Type R TCR', 'Audi RS3 LMS Gen2 TCR'
  )
order by d.id, c.start_time desc, r.race_number desc;

comment on view public.driver_last_cars is
  'The series car each driver last raced, for Spotter Guide drivers with no livery picture.';

revoke all on table public.driver_last_cars from public, anon, authenticated, service_role;
grant select on table public.driver_last_cars to anon, authenticated;

-- 4. The render endpoints' functions.
create function public.spotter_render_jobs()
  returns table (livery_id uuid, file_path text, car_name text, car_number integer, fingerprint text)
  language sql stable security definer
  set search_path = ''
  as $$
  select w.livery_id, w.profile_id::text || '/' || w.livery_id::text || '/base.tga.gz',
    w.car_name, w.car_number, w.fingerprint
  from private.spotter_wanted w
  where not exists (
    select 1 from public.spotter_renders r
    where r.livery_id = w.livery_id and r.fingerprint = w.fingerprint
  )
  order by w.livery_id;
$$;

comment on function public.spotter_render_jobs() is
  'The Spotter Guide pictures still to make (service_role only).';

create function public.save_spotter_render(p_livery_id uuid, p_fingerprint text) returns boolean
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_path text := p_livery_id::text || '/' || p_fingerprint || '.webp';
begin
  -- The livery, car or number may have changed while the picture was being made.
  if not exists (
    select 1 from private.spotter_wanted w
    where w.livery_id = p_livery_id and w.fingerprint = p_fingerprint
  ) then
    return false;
  end if;
  if not exists (
    select 1 from storage.objects o where o.bucket_id = 'spotter-cars' and o.name = v_path
  ) then
    raise exception 'invalid: upload the picture first' using errcode = 'P0001';
  end if;
  insert into public.spotter_renders as r (livery_id, fingerprint, image_path)
  values (p_livery_id, p_fingerprint, v_path)
  on conflict (livery_id) do update
    set fingerprint = excluded.fingerprint, image_path = excluded.image_path, rendered_at = now();
  return true;
end;
$$;

comment on function public.save_spotter_render(uuid, text) is
  'Records an uploaded Spotter Guide picture (service_role only). False when it is no longer wanted.';

create function public.clear_stale_spotter_renders() returns setof text
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  delete from public.spotter_renders r
  where not exists (
    select 1 from private.spotter_wanted w
    where w.livery_id = r.livery_id and w.fingerprint = r.fingerprint
  );
  -- Files no row points at. The ten minutes spare one whose row is about to be saved.
  return query
    select o.name::text from storage.objects o
    where o.bucket_id = 'spotter-cars'
      and o.created_at < now() - interval '10 minutes'
      and not exists (select 1 from public.spotter_renders r where r.image_path = o.name)
    order by o.name
    limit 500;
end;
$$;

comment on function public.clear_stale_spotter_renders() is
  'Drops Spotter Guide pictures no longer wanted and returns the stored files to delete (service_role only).';

revoke all on function public.spotter_render_jobs() from public, anon, authenticated;
revoke all on function public.save_spotter_render(uuid, text) from public, anon, authenticated;
revoke all on function public.clear_stale_spotter_renders() from public, anon, authenticated;
grant execute on function public.spotter_render_jobs() to service_role;
grant execute on function public.save_spotter_render(uuid, text) to service_role;
grant execute on function public.clear_stale_spotter_renders() to service_role;

-- 5. The public bucket. It has no storage policies: only service_role, which bypasses them, writes to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('spotter-cars', 'spotter-cars', true, 307200, '{image/webp}'::text[])
on conflict (id) do update set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
