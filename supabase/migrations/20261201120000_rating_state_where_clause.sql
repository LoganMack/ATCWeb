-- Series iRating: give the two updates of private.rating_state a WHERE clause, so the recompute works on
-- API connections.
--
-- What: replaces private.rating_recompute() and private.rating_record_error() with the same bodies as
-- 20261121120000_series_irating.sql, except that each `update private.rating_state set ...` now ends in
-- `where id` (the table has exactly one row, keyed by a boolean id that must be true). Same signatures,
-- owners and grants; nothing else changes.
--
-- Why: Supabase loads pg-safeupdate on every PostgREST connection (the authenticator role's
-- session_preload_libraries), and it refuses any UPDATE without a WHERE clause, even inside a definer
-- function. Uploading round 90499299's results on 2026-12-01 fired the at-commit recompute, its final
-- status update was refused, and the error recorder's update was refused the same way. That second error
-- escaped the recompute's exception handler, so the whole results upload was rolled back (PostgREST 400,
-- "UPDATE requires a WHERE clause"). The scheduled run, which also calls through PostgREST, would fail the
-- same way whenever it had work. The fixtures never caught it because psql sessions do not load
-- safeupdate; supabase/checks/series-rating-fixtures.sql case I16 now loads it.

create or replace function private.rating_recompute(p_from timestamptz default null) returns integer
  language plpgsql volatile security definer
  set search_path = ''
  as $$
declare
  v_ids bigint[];
  v_from timestamptz;
  v_old text[];
  v_new text[];
  v_race record;
  v_races integer := 0;
  v_started timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(private.rating_lock_key());

  select coalesce(array_agg(q.id), '{}'), min(q.pending_from) into v_ids, v_from from private.rating_queue q;
  v_from := least(v_from, p_from);
  if v_from is null then
    return 0;
  end if;

  -- Drivers who had a step from T on keep a summary only if earlier steps remain.
  select coalesce(array_agg(distinct st.kind || '|' || st.driver_id::text), '{}') into v_old
  from private.rating_steps st
  where st.race_started_at >= v_from;

  delete from private.rating_steps st where st.race_started_at >= v_from;

  for v_race in
    select r.subsession_id, r.race_number, r.season_id, cr.start_time,
      coalesce(ris.posted, false) as posted
    from (
      select distinct s.subsession_id, s.race_number, s.season_id
      from public.race_score_results s
      where s.subsession_id > 0
    ) r
    join public.curated_rounds cr on cr.subsession_id = r.subsession_id
    left join public.round_incident_status ris on ris.subsession_id = r.subsession_id
    where cr.start_time >= v_from
    order by cr.start_time, r.subsession_id, r.race_number
  loop
    perform private.rating_rate_race(
      v_race.subsession_id, v_race.race_number, v_race.season_id, v_race.start_time, v_race.posted);
    v_races := v_races + 1;
  end loop;

  select coalesce(array_agg(distinct st.kind || '|' || st.driver_id::text), '{}') into v_new
  from private.rating_steps st
  where st.race_started_at >= v_from;

  perform private.rating_write_summaries(array(select distinct p from unnest(v_old || v_new) as u (p)));

  delete from private.rating_queue q where q.id = any (v_ids);

  -- The WHERE is required: safeupdate refuses an UPDATE without one on API connections.
  update private.rating_state set
    last_run_at = now(),
    last_run_from = v_from,
    last_run_races = v_races,
    last_run_ms = (extract(epoch from clock_timestamp() - v_started) * 1000)::integer
  where id;

  return v_races;
end;
$$;

create or replace function private.rating_record_error(p_message text) returns void
  language sql volatile
  set search_path = ''
  as $$
  update private.rating_state set last_error = left(p_message, 500), last_error_at = now() where id;
$$;
