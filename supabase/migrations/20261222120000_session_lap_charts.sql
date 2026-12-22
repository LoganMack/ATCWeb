-- Lap charts for a round's sessions (lap-chart-results FR1, FR3; BR1.1, BR1.3, BR1.7, BR3.1; NFR1, NFR2,
-- NFR7, NFR9).
--
-- Why: admins and Staff upload iRacing lap-chart JSON exports so the results page can draw a lap chart and
-- show each driver's laps. The browser turns a file into a compact per-driver record (lap times, line
-- crossings and flags, about 30-40 KB a race); this stores it once per session, keeps it away from the
-- public except through a masked view, and keeps the gzipped original in a private bucket.
--
-- What:
--   * public.session_lap_charts, one row per (round, session, race number), with the compact record in
--     drivers and the per-driver totals (pit stops, laps) in summaries. Readable by admins and Staff only;
--     nobody writes it directly.
--   * public.save_session_lap_chart(...), a definer that requires an admin or Staff caller, re-runs every
--     upload check (BR1.3) in SQL, then upserts the row and adds 1 to version in the same statement. It
--     leaves original_path alone, so the old original stays linked until a new one is recorded.
--   * public.set_session_lap_chart_original(...), which swaps in the stored original's path once the file
--     exists and returns the path it replaced, so the site can remove that file, and
--     public.delete_session_lap_chart(...), which only a full Admin may call.
--   * public.session_lap_charts_shown, the public read: a definer view that replaces a hidden driver's
--     cust_id with private.hidden_cust_id(driver_id) inside drivers and summaries, exactly as
--     curated_race_results_shown does, and shows no names or uploader.
--   * The private bucket lap-charts (5 MB, gzip only): admins and Staff read, upload and replace. A full
--     Admin deletes any object; admins and Staff delete only objects no lap chart points at
--     (private.is_unreferenced_lap_chart_object), so a replaced original can be removed but the live one
--     cannot.
--
-- Why in the database: who may write or delete, and the upload limits, are access and business rules (team
-- rule), so the functions and policies decide them whatever the page sends. Refusals are raised as
-- '<CODE>: <message>', which src/lib/db/lapCharts.ts reads.
--
-- Expand only: a new table, view, functions, bucket and policies; nothing existing changes, so the code on
-- main keeps working. Undo with supabase/down/20261222120000_session_lap_charts.down.sql.

-- 1. The table ------------------------------------------------------------------------------------------
create table public.session_lap_charts (
  subsession_id bigint not null references public.curated_rounds (subsession_id) on delete cascade,
  session text not null,
  race_number integer not null default 0,
  source_subsession_id bigint not null,
  lap_count integer not null,
  driver_count integer not null,
  drivers jsonb not null,
  summaries jsonb not null,
  original_path text,
  uploaded_by uuid default auth.uid() references public.profiles (id) on delete set null,
  uploaded_at timestamptz not null default now(),
  version integer not null default 1,
  constraint session_lap_charts_pkey primary key (subsession_id, session, race_number),
  constraint session_lap_charts_session_check check (session in ('practice', 'qualifying', 'race')),
  constraint session_lap_charts_race_number_check
    check ((session = 'race' and race_number >= 1) or (session <> 'race' and race_number = 0)),
  constraint session_lap_charts_lap_count_check check (lap_count between 1 and 300),
  constraint session_lap_charts_driver_count_check check (driver_count between 1 and 80),
  constraint session_lap_charts_drivers_check
    check (jsonb_typeof(drivers) = 'array' and pg_column_size(drivers) <= 1572864),
  constraint session_lap_charts_summaries_check check (jsonb_typeof(summaries) = 'array'),
  constraint session_lap_charts_version_check check (version >= 1)
);

comment on table public.session_lap_charts is
  'One uploaded iRacing lap chart per round session (lap-chart-results FR1). Admin and Staff read only; written '
  'through save_session_lap_chart. Public reads go through session_lap_charts_shown.';

create index session_lap_charts_uploaded_by_idx on public.session_lap_charts (uploaded_by);

alter table public.session_lap_charts enable row level security;

create policy "admin read session lap charts" on public.session_lap_charts
  for select to authenticated
  using (public.is_admin());

-- Supabase grants every new public table to anon and authenticated by default, so start from nothing.
-- Writes go only through the definer functions below.
revoke all on table public.session_lap_charts from public, anon, authenticated;
grant select on table public.session_lap_charts to authenticated;

-- 2. Save (BR1.1, BR1.3, BR1.7) ------------------------------------------------------------------------
-- The same checks, in the same order, as src/lib/lapCharts/validate.ts; the page's check is only a fast
-- refusal and this one is the guard.
create function public.save_session_lap_chart(
  p_subsession_id bigint,
  p_session text,
  p_race_number integer,
  p_source_subsession_id bigint,
  p_drivers jsonb,
  p_summaries jsonb
) returns table (version integer, uploaded_at timestamptz)
  language plpgsql security definer
  set search_path = ''
  as $$
#variable_conflict use_column
declare
  v_count integer;
  v_driver jsonb;
  v_laps integer;
  v_lap_count integer := 0;
  v_version integer;
  v_uploaded_at timestamptz;
begin
  if not private.is_admin() then
    raise exception 'NOT_ALLOWED: only admins and Staff can save lap charts' using errcode = '42501';
  end if;

  -- (2) The session and race number.
  if p_session is null or p_session not in ('practice', 'qualifying', 'race') then
    raise exception 'INVALID: unknown session' using errcode = '22023';
  end if;
  if (p_session = 'race' and (p_race_number is null or p_race_number < 1 or p_race_number > 99))
    or (p_session <> 'race' and p_race_number is distinct from 0) then
    raise exception 'INVALID: the race number does not fit the session' using errcode = '22023';
  end if;

  -- (3) 1..80 drivers, each with a unique positive integer cust_id. Every number below must be a JSON
  -- integer (digits only, so 1.0 and "1" are refused) before it is compared or cast: jsonb keeps 1.0 as
  -- written, and '1.0'::bigint would fail with 22P02 instead of the INVALID refusal.
  if p_drivers is null or jsonb_typeof(p_drivers) <> 'array' then
    raise exception 'INVALID: drivers must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_drivers);
  if v_count < 1 then
    raise exception 'INVALID: no drivers' using errcode = '22023';
  end if;
  if v_count > 80 then
    raise exception 'INVALID: too many drivers (%, max 80)', v_count using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_drivers) e (value)
    where case
      when jsonb_typeof(e.value -> 'cust_id') = 'number' and (e.value ->> 'cust_id') ~ '^[0-9]+$'
        then (e.value -> 'cust_id')::numeric < 1
          or (e.value -> 'cust_id')::numeric > 9007199254740991
      else true
    end
  ) then
    raise exception 'INVALID: every driver needs a positive whole cust_id' using errcode = '22023';
  end if;
  if (select count(distinct (e.value ->> 'cust_id')::bigint) from jsonb_array_elements(p_drivers) e (value)) <> v_count then
    raise exception 'INVALID: a driver appears more than once' using errcode = '22023';
  end if;

  -- (4) Laps: at most 300, matching lengths, whole numbers, lap times -1 or 1-3600 s, crossings never back.
  for v_driver in select e.value from jsonb_array_elements(p_drivers) e (value) loop
    if jsonb_typeof(v_driver -> 'lap_times') is distinct from 'array'
      or jsonb_typeof(v_driver -> 'flags') is distinct from 'array'
      or jsonb_typeof(v_driver -> 'crossings') is distinct from 'array' then
      raise exception 'INVALID: a driver is missing lap times, flags or crossings' using errcode = '22023';
    end if;
    v_laps := jsonb_array_length(v_driver -> 'lap_times');
    if v_laps > 300 then
      raise exception 'INVALID: too many laps (%, max 300)', v_laps using errcode = '22023';
    end if;
    if jsonb_array_length(v_driver -> 'flags') <> v_laps or jsonb_array_length(v_driver -> 'crossings') <> v_laps + 1 then
      raise exception 'INVALID: lap times, flags and crossings do not line up' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_driver -> 'lap_times') x (value)
      where case
        when jsonb_typeof(x.value) = 'number' and (x.value #>> '{}') ~ '^-?[0-9]+$'
          then x.value::numeric <> -1 and (x.value::numeric < 10000 or x.value::numeric > 36000000)
        else true
      end
    ) then
      raise exception 'INVALID: a lap time is out of range' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_driver -> 'flags') x (value)
      where case
        when jsonb_typeof(x.value) = 'number' and (x.value #>> '{}') ~ '^[0-9]+$'
          then x.value::numeric > 2147483647
        else true
      end
    ) then
      raise exception 'INVALID: a lap flag is not a whole number' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_driver -> 'crossings') x (value)
      where case
        when jsonb_typeof(x.value) = 'number' and (x.value #>> '{}') ~ '^[0-9]+$'
          then false
        else true
      end
    ) then
      raise exception 'INVALID: a crossing time is not a whole number' using errcode = '22023';
    end if;
    if exists (
      select 1
      from (
        select x.value::numeric as at_line, lag(x.value::numeric) over (order by x.ord) as before
        from jsonb_array_elements(v_driver -> 'crossings') with ordinality x (value, ord)
      ) s
      where s.before is not null and s.at_line < s.before
    ) then
      raise exception 'INVALID: crossing times go backwards' using errcode = '22023';
    end if;
    if v_driver ? 'car_number' and jsonb_typeof(v_driver -> 'car_number') not in ('string', 'null') then
      raise exception 'INVALID: a car number is not text' using errcode = '22023';
    end if;
    v_lap_count := greatest(v_lap_count, v_laps);
  end loop;
  if v_lap_count < 1 then
    raise exception 'INVALID: the file has no laps' using errcode = '22023';
  end if;

  -- The summaries: one per driver, small whole numbers. The view casts a summary's cust_id to bigint, so it
  -- must be a JSON integer too (jsonb equality alone would let 1.0 match a driver's 1).
  if p_summaries is null or jsonb_typeof(p_summaries) <> 'array' or jsonb_array_length(p_summaries) <> v_count then
    raise exception 'INVALID: one summary per driver is needed' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_summaries) s (value)
    where case
      when jsonb_typeof(s.value -> 'cust_id') = 'number' and (s.value ->> 'cust_id') ~ '^[0-9]+$'
        and jsonb_typeof(s.value -> 'pit_stops') = 'number' and (s.value ->> 'pit_stops') ~ '^[0-9]+$'
        and jsonb_typeof(s.value -> 'laps') = 'number' and (s.value ->> 'laps') ~ '^[0-9]+$'
        then (s.value -> 'pit_stops')::numeric > 300
          or (s.value -> 'laps')::numeric > 300
          or not exists (
            select 1 from jsonb_array_elements(p_drivers) d (value)
            where d.value -> 'cust_id' = s.value -> 'cust_id'
          )
      else true
    end
  ) then
    raise exception 'INVALID: a driver summary does not match the drivers' using errcode = '22023';
  end if;

  -- (5) The round exists.
  if not exists (select 1 from public.curated_rounds r where r.subsession_id = p_subsession_id) then
    raise exception 'NOT_FOUND: no such round' using errcode = 'P0002';
  end if;

  -- Replace: upsert and bump the version in one statement. original_path is not touched, so the old
  -- original stays linked (and safe from Staff deletes) until set_session_lap_chart_original records the
  -- new one; if that upload never arrives, the old file is still there.
  insert into public.session_lap_charts as c (
    subsession_id, session, race_number, source_subsession_id, lap_count, driver_count, drivers, summaries,
    original_path, uploaded_by, uploaded_at, version
  ) values (
    p_subsession_id, p_session, p_race_number, p_source_subsession_id, v_lap_count, v_count, p_drivers,
    p_summaries, null, (select auth.uid()), now(), 1
  )
  on conflict on constraint session_lap_charts_pkey do update set
    source_subsession_id = excluded.source_subsession_id,
    lap_count = excluded.lap_count,
    driver_count = excluded.driver_count,
    drivers = excluded.drivers,
    summaries = excluded.summaries,
    uploaded_by = excluded.uploaded_by,
    uploaded_at = now(),
    version = c.version + 1
  returning c.version, c.uploaded_at into v_version, v_uploaded_at;

  return query select v_version, v_uploaded_at;
end;
$$;

comment on function public.save_session_lap_chart(bigint, text, integer, bigint, jsonb, jsonb) is
  'Admins and Staff: checks and stores a session''s lap chart, adding 1 to version; returns the new version '
  'and the upload time. The stored original stays linked until a new one is recorded (BR1.3, BR1.7, BR1.9).';

revoke all on function public.save_session_lap_chart(bigint, text, integer, bigint, jsonb, jsonb) from public, anon;
grant execute on function public.save_session_lap_chart(bigint, text, integer, bigint, jsonb, jsonb) to authenticated;

-- 3. The original file's path (BR1.9) ------------------------------------------------------------------
-- Called after the file is in the bucket, for the version that was just saved, so a later save is never
-- given an older file. Swaps in the new path and returns the one it replaced (null for a first upload); once
-- swapped, no row points at the old file, so the storage delete policy lets the same admin or Staff caller
-- remove it.
create function public.set_session_lap_chart_original(
  p_subsession_id bigint,
  p_session text,
  p_race_number integer,
  p_version integer,
  p_path text
) returns text
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_previous text;
  v_version integer;
begin
  if not private.is_admin() then
    raise exception 'NOT_ALLOWED: only admins and Staff can store lap chart files' using errcode = '42501';
  end if;
  if p_path is null or p_path !~ ('^' || p_subsession_id::text || '/[a-z0-9-]+\.json\.gz$') then
    raise exception 'INVALID: unexpected file path' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'lap-charts' and o.name = p_path) then
    raise exception 'FILES_MISSING: upload the file first' using errcode = 'P0001';
  end if;

  select c.original_path, c.version into v_previous, v_version
  from public.session_lap_charts c
  where c.subsession_id = p_subsession_id and c.session = p_session and c.race_number = p_race_number
  for update;
  if not found then
    raise exception 'NOT_FOUND: no lap chart for this session' using errcode = 'P0002';
  end if;
  if v_version <> p_version then
    raise exception 'STALE: a newer lap chart was saved' using errcode = 'P0001';
  end if;

  update public.session_lap_charts c
  set original_path = p_path
  where c.subsession_id = p_subsession_id and c.session = p_session and c.race_number = p_race_number;

  return v_previous;
end;
$$;

comment on function public.set_session_lap_chart_original(bigint, text, integer, integer, text) is
  'Admins and Staff: records the stored original file of the given lap chart version; returns the path it replaced.';

revoke all on function public.set_session_lap_chart_original(bigint, text, integer, integer, text) from public, anon;
grant execute on function public.set_session_lap_chart_original(bigint, text, integer, integer, text) to authenticated;

-- 4. Delete (BR1.1): full Admin only ----------------------------------------------------------------------
create function public.delete_session_lap_chart(
  p_subsession_id bigint,
  p_session text,
  p_race_number integer
) returns text
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_path text;
begin
  if not private.is_full_admin() then
    raise exception 'NOT_ALLOWED: only full admins can delete lap charts' using errcode = '42501';
  end if;
  delete from public.session_lap_charts c
  where c.subsession_id = p_subsession_id and c.session = p_session and c.race_number = p_race_number
  returning c.original_path into v_path;
  if not found then
    raise exception 'NOT_FOUND: no lap chart for this session' using errcode = 'P0002';
  end if;
  return v_path;
end;
$$;

comment on function public.delete_session_lap_chart(bigint, text, integer) is
  'Full admins: deletes a session''s lap chart and returns its original file''s path, for removal.';

revoke all on function public.delete_session_lap_chart(bigint, text, integer) from public, anon;
grant execute on function public.delete_session_lap_chart(bigint, text, integer) to authenticated;

-- 5. The public read (BR3.1, NFR7) ---------------------------------------------------------------------
-- Runs as its owner so anon can read it while the table stays admin-only. The hidden set is read once per
-- statement (a CTE used twice is materialised), with the same roster join as curated_race_results_shown.
create view public.session_lap_charts_shown with (security_invoker = false, security_barrier = true) as
with hidden as (
  -- One stand-in per customer id, so a doubled roster row can never repeat a driver in the arrays.
  select distinct on (rd.iracing_cust_id) rd.iracing_cust_id as cust_id, private.hidden_cust_id(rd.id) as masked_id
  from private.hidden_drivers h
  join public.drivers rd on rd.id = h.driver_id
  where h.name_hidden and rd.iracing_cust_id is not null
  order by rd.iracing_cust_id, rd.id
)
select
  c.subsession_id,
  c.session,
  c.race_number,
  c.lap_count,
  c.driver_count,
  c.version,
  c.uploaded_at,
  (
    select coalesce(jsonb_agg(
      case when hd.masked_id is null then e.value
           else jsonb_set(e.value, '{cust_id}', to_jsonb(hd.masked_id)) end
      order by e.ord), '[]'::jsonb)
    from jsonb_array_elements(c.drivers) with ordinality e (value, ord)
    left join hidden hd on hd.cust_id = (e.value ->> 'cust_id')::bigint
  ) as drivers,
  (
    select coalesce(jsonb_agg(
      case when hd.masked_id is null then s.value
           else jsonb_set(s.value, '{cust_id}', to_jsonb(hd.masked_id)) end
      order by s.ord), '[]'::jsonb)
    from jsonb_array_elements(c.summaries) with ordinality s (value, ord)
    left join hidden hd on hd.cust_id = (s.value ->> 'cust_id')::bigint
  ) as summaries
from public.session_lap_charts c;

comment on view public.session_lap_charts_shown is
  'session_lap_charts for pages (U4, BR3.1): a hidden roster driver''s cust_id is replaced by the same stand-in '
  'id as in curated_race_results_shown, in drivers and summaries. No names, uploader or file path.';

revoke all on table public.session_lap_charts_shown from public, anon, authenticated, service_role;
grant select on table public.session_lap_charts_shown to anon, authenticated, service_role;

-- 6. The private bucket for the gzipped originals (BR1.9, NFR3) ----------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lap-charts', 'lap-charts', false, 5242880, '{application/gzip}'::text[])
on conflict (id) do update set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 7. Storage policies (BR1.1, BR1.9): admins and Staff read, upload and replace. A full Admin deletes any
--    object; admins and Staff delete only an object no lap chart points at, which is a replaced original or
--    an upload that was never recorded, never the live file.

-- Storage policies run as the caller, who cannot read session_lap_charts' paths through the view, so this
-- definer looks them up. It returns only a yes or no about one path.
create function private.is_unreferenced_lap_chart_object(p_name text) returns boolean
  language sql stable security definer
  set search_path = ''
  as $$
  select not exists (
    select 1 from public.session_lap_charts c where c.original_path = p_name
  );
$$;

comment on function private.is_unreferenced_lap_chart_object(text) is
  'True when no session_lap_charts row has original_path = p_name (lap-charts bucket delete policy, BR1.9).';

revoke all on function private.is_unreferenced_lap_chart_object(text) from public, anon;
grant execute on function private.is_unreferenced_lap_chart_object(text) to authenticated;

create policy "admin read lap charts" on storage.objects
  for select to authenticated
  using (bucket_id = 'lap-charts' and public.is_admin());

create policy "admin upload lap charts" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'lap-charts' and public.is_admin());

-- No update policy: every upload goes to a new path, and an update would let Staff rename the live original
-- out from under its chart and then delete it as unreferenced.

create policy "full admin delete lap charts" on storage.objects
  for delete to authenticated
  using (bucket_id = 'lap-charts' and public.is_full_admin());

create policy "admin delete unreferenced lap charts" on storage.objects
  for delete to authenticated
  using (bucket_id = 'lap-charts' and public.is_admin() and private.is_unreferenced_lap_chart_object(name));
