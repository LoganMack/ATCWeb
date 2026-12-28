-- Lets the race sync server add lap charts (builds on 20261222120000_session_lap_charts.sql).
--
-- Why: the retrieval server that loads race results can also read every session's laps from the iRacing API,
-- so nobody has to export and upload them by hand. It signs in with the service-role key, which has no user,
-- so save_session_lap_chart refuses it.
--
-- What:
--   * private.write_session_lap_chart(...): the upload checks and the upsert, moved out of
--     save_session_lap_chart so both callers share one copy. p_replace = false leaves an existing chart alone.
--     New here: only the known fields are stored. The website strips the rest before saving, but the sync
--     server doesn't go through it, and the public view masks cust_id only.
--   * public.save_session_lap_chart(...): same signature, caller check and result; now calls the function above.
--   * public.add_session_lap_chart(...): service_role only. Adds a chart to a session that has none and returns
--     true; returns false, changing nothing, when there is one, so a manual upload is never overwritten.
--
-- Charts added this way have no uploader and no stored original file; iRacing keeps the original.
-- Undo with supabase/down/20261228120000_server_lap_charts.down.sql.

-- 1. The shared checks and write ---------------------------------------------------------------------------
create function private.write_session_lap_chart(
  p_subsession_id bigint,
  p_session text,
  p_race_number integer,
  p_source_subsession_id bigint,
  p_drivers jsonb,
  p_summaries jsonb,
  p_replace boolean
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
  v_drivers jsonb;
  v_summaries jsonb;
  v_version integer;
  v_uploaded_at timestamptz;
begin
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

  -- Store only the known fields, in the order sent: anything else (a display_name, say) would be public,
  -- because session_lap_charts_shown masks cust_id and passes the rest through.
  select jsonb_agg(jsonb_build_object(
      'cust_id', d.value -> 'cust_id',
      'car_number', d.value -> 'car_number',
      'lap_times', d.value -> 'lap_times',
      'crossings', d.value -> 'crossings',
      'flags', d.value -> 'flags'
    ) order by d.ord)
    into v_drivers
    from jsonb_array_elements(p_drivers) with ordinality d (value, ord);
  select jsonb_agg(jsonb_build_object(
      'cust_id', s.value -> 'cust_id',
      'pit_stops', s.value -> 'pit_stops',
      'laps', s.value -> 'laps'
    ) order by s.ord)
    into v_summaries
    from jsonb_array_elements(p_summaries) with ordinality s (value, ord);

  -- Replace: upsert and bump the version in one statement. original_path is not touched, so the old
  -- original stays linked (and safe from Staff deletes) until set_session_lap_chart_original records the
  -- new one; if that upload never arrives, the old file is still there.
  insert into public.session_lap_charts as c (
    subsession_id, session, race_number, source_subsession_id, lap_count, driver_count, drivers, summaries,
    original_path, uploaded_by, uploaded_at, version
  ) values (
    p_subsession_id, p_session, p_race_number, p_source_subsession_id, v_lap_count, v_count, v_drivers,
    v_summaries, null, (select auth.uid()), now(), 1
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
  where p_replace
  returning c.version, c.uploaded_at into v_version, v_uploaded_at;

  -- No row comes back when the session already has a chart and p_replace is false.
  if found then
    return query select v_version, v_uploaded_at;
  end if;
end;
$$;

comment on function private.write_session_lap_chart(bigint, text, integer, bigint, jsonb, jsonb, boolean) is
  'Checks and stores a lap chart for save_session_lap_chart and add_session_lap_chart, which decide who may '
  'call. Returns no row when a chart exists and p_replace is false.';

revoke all on function private.write_session_lap_chart(bigint, text, integer, bigint, jsonb, jsonb, boolean)
  from public, anon, authenticated, service_role;

-- 2. The website's save: unchanged for its callers --------------------------------------------------------
create or replace function public.save_session_lap_chart(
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
begin
  if not private.is_admin() then
    raise exception 'NOT_ALLOWED: only admins and Staff can save lap charts' using errcode = '42501';
  end if;

  return query
    select w.version, w.uploaded_at
    from private.write_session_lap_chart(
      p_subsession_id, p_session, p_race_number, p_source_subsession_id, p_drivers, p_summaries, true) w;
end;
$$;

-- 3. The sync server's add --------------------------------------------------------------------------------
create function public.add_session_lap_chart(
  p_subsession_id bigint,
  p_session text,
  p_race_number integer,
  p_drivers jsonb,
  p_summaries jsonb
) returns boolean
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  return exists (
    select 1
    from private.write_session_lap_chart(
      p_subsession_id, p_session, p_race_number, p_subsession_id, p_drivers, p_summaries, false)
  );
end;
$$;

comment on function public.add_session_lap_chart(bigint, text, integer, jsonb, jsonb) is
  'The race sync server (service_role only): adds a lap chart to a session that has none. True when added, '
  'false when the session already has one.';

revoke all on function public.add_session_lap_chart(bigint, text, integer, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.add_session_lap_chart(bigint, text, integer, jsonb, jsonb) to service_role;
