-- Admin finishing position edits on Race Results (intent 261215-result-position-edit; FR1, FR3, NFR1, NFR2,
-- NFR4).
--
-- What:
--   0. A guard: the migration refuses to apply while any curated_race_results row holds an adjusted_position
--      other than its own finish_position. Nothing writes that column today, so such a row would be an older
--      hand-set order that this feature would silently overwrite; it has to be reviewed first.
--   1. public.race_position_adjustments: one row ("pin") per driver per race whose finishing position a full
--      admin moved, holding the slot the driver now finishes in. One driver per slot. Admins and Staff can
--      read it; nobody writes it directly. The imported position stays in curated_race_results.finish_position.
--   2. private.apply_race_positions(subsession, race): writes every row's slot into adjusted_position in one
--      UPDATE. A pinned driver takes its pin; everyone else keeps the imported order in the slots left free.
--      A slot equal to the imported position is stored as null, so a race with no pins is back to the import.
--   3. public.set_race_results(subsession, race, incidents, positions): the one write path behind Edit
--      Results. Full admins only. It validates the raw JSON before any cast, saves incident counts through
--      set_race_incidents and positions as pins in the same transaction, then applies the pins. Moving a
--      driver back to the imported position removes the pin; two moved drivers can't share a slot.
--   4. private.reapply_race_positions(), an AFTER INSERT statement trigger on curated_race_results. The CSV
--      import deletes a race's rows and inserts them again one by one; the trigger re-applies the pins to
--      the rows inserted so far, and drops a pin when the import already puts the driver in that slot.
--   5. curated_race_results_shown gains original_position as its last column: the imported position of a
--      driver an admin moved, otherwise null (also for the drivers shifted by the move). Who moved the
--      driver and when stay admin-only.
--
-- Why: the owner corrects a race's finishing order after the race (for example a finish iRacing got wrong).
-- Scoring reads each row's slot as coalesce(adjusted_position, finish_position), so the corrected order
-- drives the final position, the class position, points and position bonuses, and the existing statement
-- triggers re-score the round and its standings. finish_position, laps, margins and the leader reference do
-- not change, and time penalties still apply on top of the edited order. The rule is enforced here, not in
-- page code.
--
-- Expand only: a new table, type, functions and trigger, and a new last column on the view. The code on main
-- never selects original_position and keeps working. Undo with
-- supabase/down/20261215120000_race_position_adjustments.down.sql.

-- 0. Guard ------------------------------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.curated_race_results r
    where r.adjusted_position is not null and r.adjusted_position is distinct from r.finish_position
  ) then
    raise exception 'curated_race_results has rows whose adjusted_position differs from finish_position. '
      'That is an older hand-set order this migration would overwrite; review those rows (and clear '
      'adjusted_position with a data fix if they are no longer wanted) before applying it.';
  end if;
end $$;

-- 1. The pins table -----------------------------------------------------------------------------------------
create table public.race_position_adjustments (
  subsession_id bigint not null references public.curated_rounds (subsession_id) on delete cascade,
  race_number integer not null check (race_number >= 1),
  cust_id bigint not null check (cust_id > 0),
  adjusted_position integer not null check (adjusted_position between 1 and 999),
  adjusted_by uuid not null,
  adjusted_at timestamp with time zone not null default now(),
  primary key (subsession_id, race_number, cust_id),
  unique (subsession_id, race_number, adjusted_position)
);

comment on table public.race_position_adjustments is
  'Finishing positions a full admin moved on Race Results: the slot each moved driver finishes in. Written '
  'only by set_race_results and the reapply_race_positions trigger; private.apply_race_positions turns the '
  'pins into curated_race_results.adjusted_position.';

alter table public.race_position_adjustments enable row level security;
revoke all on table public.race_position_adjustments from public, anon, authenticated;
grant select on table public.race_position_adjustments to authenticated;

create policy race_position_adjustments_admin_select on public.race_position_adjustments
  for select to authenticated using (private.is_admin());

-- 2. Applying the pins ----------------------------------------------------------------------------------------
create function private.apply_race_positions(p_subsession_id bigint, p_race_number integer)
  returns integer
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_changed integer;
begin
  -- Pins above the race's row count (after a shorter re-import) keep their slot; the free slots still
  -- outnumber the unpinned rows, so every row gets one.
  with entrant as (
    select r.cust_id, r.finish_position, p.adjusted_position as pin
    from public.curated_race_results r
    left join public.race_position_adjustments p
      on p.subsession_id = r.subsession_id and p.race_number = r.race_number and p.cust_id = r.cust_id
    where r.subsession_id = p_subsession_id and r.race_number = p_race_number
  ),
  free_slot as (
    select s.slot, row_number() over (order by s.slot) as n
    from generate_series(1, (select count(*) from entrant)::integer) as s (slot)
    where not exists (select 1 from entrant e where e.pin = s.slot)
  ),
  unpinned as (
    select e.cust_id, row_number() over (order by e.finish_position, e.cust_id) as n
    from entrant e
    where e.pin is null
  ),
  placed as (
    select e.cust_id, e.pin as slot from entrant e where e.pin is not null
    union all
    select u.cust_id, f.slot from unpinned u join free_slot f on f.n = u.n
  )
  update public.curated_race_results r
  set adjusted_position = nullif(s.slot, r.finish_position), updated_at = now()
  from placed s
  where r.subsession_id = p_subsession_id and r.race_number = p_race_number and r.cust_id = s.cust_id
    and r.adjusted_position is distinct from nullif(s.slot, r.finish_position);

  get diagnostics v_changed = row_count;
  return v_changed;
end;
$$;

comment on function private.apply_race_positions(bigint, integer) is
  'Writes one race''s finishing slots into curated_race_results.adjusted_position in one UPDATE: pinned '
  'drivers in their pin, the rest in imported order in the free slots, null where the slot is the imported '
  'position. Returns the number of rows changed.';

revoke all on function private.apply_race_positions(bigint, integer) from public, anon, authenticated;

-- 3. The write function -------------------------------------------------------------------------------------
create type private.position_change as (
  cust_id bigint,
  new_position integer,
  imported_position integer,
  ord bigint
);

create function public.set_race_results(
  p_subsession_id bigint,
  p_race_number integer,
  p_incidents jsonb,
  p_positions jsonb
)
  returns jsonb
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_element jsonb;
  v_cust numeric;
  v_position numeric;
  v_seen bigint[] := '{}';
  v_incident_count integer;
  v_position_count integer;
  v_incidents jsonb;
  v_incidents_changed integer := 0;
  v_positions_changed integer := 0;
  v_entrants integer;
  v_missing bigint;
  v_bad bigint;
  v_clash bigint;
  v_clash_slot integer;
  v_changes private.position_change[];
  v_issue text;
begin
  if not private.is_full_admin() then
    raise exception 'Only full admins can edit results.' using errcode = '42501';
  end if;

  if p_subsession_id is null or p_race_number is null or p_race_number < 1 then
    raise exception 'Invalid result changes.' using errcode = '22023';
  end if;
  if (p_incidents is not null and jsonb_typeof(p_incidents) <> 'array')
     or (p_positions is not null and jsonb_typeof(p_positions) <> 'array') then
    raise exception 'Invalid result changes.' using errcode = '22023';
  end if;
  v_incident_count := coalesce(jsonb_array_length(p_incidents), 0);
  v_position_count := coalesce(jsonb_array_length(p_positions), 0);
  if v_incident_count > 200 or v_position_count > 200 or v_incident_count + v_position_count = 0 then
    raise exception 'Invalid result changes.' using errcode = '22023';
  end if;

  -- Validate the raw position JSON before any cast, so a bad value is refused with the driver it belongs to.
  -- The hint tells the caller it was a position, not an incident count.
  for v_element in select e from jsonb_array_elements(coalesce(p_positions, '[]'::jsonb)) e loop
    v_cust := null;
    if jsonb_typeof(v_element) = 'object' and jsonb_typeof(v_element -> 'cust_id') = 'number' then
      v_cust := (v_element ->> 'cust_id')::numeric;
      if v_cust <> trunc(v_cust) or v_cust < 1 or v_cust > 9007199254740991 then
        v_cust := null;
      end if;
    end if;
    if v_cust is null then
      raise exception 'Invalid result changes.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_element -> 'position') is distinct from 'number' then
      raise exception 'Invalid position for driver %.', v_cust::bigint
        using errcode = '22023', detail = (v_cust::bigint)::text, hint = 'position';
    end if;
    v_position := (v_element ->> 'position')::numeric;
    if v_position <> trunc(v_position) or v_position < 1 or v_position > 999 or v_cust::bigint = any (v_seen) then
      raise exception 'Invalid position for driver %.', v_cust::bigint
        using errcode = '22023', detail = (v_cust::bigint)::text, hint = 'position';
    end if;
    v_seen := v_seen || v_cust::bigint;
  end loop;

  -- Incident counts first, in this transaction: a refused position below undoes them too.
  if v_incident_count > 0 then
    v_incidents := public.set_race_incidents(p_subsession_id, p_race_number, p_incidents);
    v_incidents_changed := coalesce((v_incidents ->> 'changed')::integer, 0);
  end if;

  if v_position_count > 0 then
    -- A second save of the same race waits here, then reads the first save's order.
    perform 1 from public.curated_race_results r
    where r.subsession_id = p_subsession_id and r.race_number = p_race_number
    for update;

    select count(*) into v_entrants from public.curated_race_results r
    where r.subsession_id = p_subsession_id and r.race_number = p_race_number;

    select c.cust_id into v_missing
    from (
      select (e ->> 'cust_id')::numeric::bigint as cust_id, ord
      from jsonb_array_elements(p_positions) with ordinality as x (e, ord)
    ) c
    where not exists (
      select 1 from public.curated_race_results r
      where r.subsession_id = p_subsession_id and r.race_number = p_race_number and r.cust_id = c.cust_id
    )
    order by c.ord
    limit 1;
    if v_missing is not null then
      raise exception 'Driver % is not in race % of this round.', v_missing, p_race_number
        using errcode = 'P0002', detail = v_missing::text;
    end if;

    select c.cust_id into v_bad
    from (
      select (e ->> 'cust_id')::numeric::bigint as cust_id, (e ->> 'position')::numeric::integer as new_position, ord
      from jsonb_array_elements(p_positions) with ordinality as x (e, ord)
    ) c
    where c.new_position > v_entrants
    order by c.ord
    limit 1;
    if v_bad is not null then
      raise exception 'Invalid position for driver %.', v_bad
        using errcode = '22023', detail = v_bad::text, hint = 'position';
    end if;

    -- Every real change once, before any write; a position equal to the driver's current slot is a no-op.
    select coalesce(array_agg(row(c.cust_id, c.new_position, r.finish_position, c.ord)::private.position_change
                              order by c.ord), '{}')
      into v_changes
    from (
      select (e ->> 'cust_id')::numeric::bigint as cust_id, (e ->> 'position')::numeric::integer as new_position, ord
      from jsonb_array_elements(p_positions) with ordinality as x (e, ord)
    ) c
    join public.curated_race_results r
      on r.subsession_id = p_subsession_id and r.race_number = p_race_number and r.cust_id = c.cust_id
    where c.new_position <> coalesce(r.adjusted_position, r.finish_position);

    v_positions_changed := coalesce(array_length(v_changes, 1), 0);
  end if;

  if v_positions_changed > 0 then
    -- Two drivers can't end in one slot: the pins kept from earlier saves plus every changed driver's target.
    with target as (
      select p.cust_id, p.adjusted_position as slot, null::bigint as ord
      from public.race_position_adjustments p
      where p.subsession_id = p_subsession_id and p.race_number = p_race_number
        and not exists (select 1 from unnest(v_changes) x where x.cust_id = p.cust_id)
      union all
      select x.cust_id, x.new_position, x.ord from unnest(v_changes) x
    )
    select t.cust_id, t.slot into v_clash, v_clash_slot
    from target t
    where t.ord is not null
      and exists (select 1 from target o where o.slot = t.slot and o.cust_id <> t.cust_id)
    order by t.ord
    limit 1;
    if v_clash is not null then
      raise exception 'Position % is already taken by another moved driver.', v_clash_slot
        using errcode = '23505', detail = v_clash::text;
    end if;

    -- Delete first, then insert, so a swap never meets itself on the one-driver-per-slot key. A driver set
    -- back to the imported position loses the pin.
    delete from public.race_position_adjustments p
    using unnest(v_changes) x
    where p.subsession_id = p_subsession_id and p.race_number = p_race_number and p.cust_id = x.cust_id;

    insert into public.race_position_adjustments
      (subsession_id, race_number, cust_id, adjusted_position, adjusted_by, adjusted_at)
    select p_subsession_id, p_race_number, x.cust_id, x.new_position, auth.uid(), now()
    from unnest(v_changes) x
    where x.new_position <> x.imported_position;

    perform private.apply_race_positions(p_subsession_id, p_race_number);

    -- Without a pin, a driver set back fills the free slots in imported order, which can differ from the
    -- imported position while other drivers stay moved. Pin those to the slot the admin asked for.
    insert into public.race_position_adjustments
      (subsession_id, race_number, cust_id, adjusted_position, adjusted_by, adjusted_at)
    select p_subsession_id, p_race_number, x.cust_id, x.new_position, auth.uid(), now()
    from unnest(v_changes) x
    join public.curated_race_results r
      on r.subsession_id = p_subsession_id and r.race_number = p_race_number and r.cust_id = x.cust_id
    where x.new_position = x.imported_position
      and coalesce(r.adjusted_position, r.finish_position) <> x.new_position;
    if found then
      perform private.apply_race_positions(p_subsession_id, p_race_number);
    end if;
  end if;

  select si.message into v_issue from public.scoring_issues si where si.subsession_id = p_subsession_id;

  return jsonb_build_object(
    'incidents_changed', v_incidents_changed,
    'positions_changed', v_positions_changed,
    'scoring_issue', v_issue
  );
end;
$$;

comment on function public.set_race_results(bigint, integer, jsonb, jsonb) is
  'Full admins only: saves one race''s Edit Results changes in one transaction. p_incidents is '
  '[{cust_id, incidents}] as set_race_incidents takes it; p_positions is [{cust_id, position}] (whole numbers '
  'from 1 to the race''s entrant count). Either may be null or empty, not both; at most 200 entries each. '
  'Returns {incidents_changed, positions_changed, scoring_issue}.';

revoke all on function public.set_race_results(bigint, integer, jsonb, jsonb) from public, anon;
grant execute on function public.set_race_results(bigint, integer, jsonb, jsonb) to authenticated;

-- 4. The re-import trigger --------------------------------------------------------------------------------------
create function private.reapply_race_positions() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_race record;
begin
  -- The import already puts the driver in the admin's slot: nothing is moved any more.
  delete from public.race_position_adjustments p
  using new_rows n
  where p.subsession_id = n.subsession_id and p.race_number = n.race_number and p.cust_id = n.cust_id
    and p.adjusted_position = n.finish_position;

  -- Also re-apply a race that just lost its last pin, so rows shifted earlier go back to the import.
  for v_race in
    select distinct n.subsession_id, n.race_number
    from new_rows n
    where exists (
        select 1 from public.race_position_adjustments p
        where p.subsession_id = n.subsession_id and p.race_number = n.race_number
      )
      or exists (
        select 1 from public.curated_race_results r
        where r.subsession_id = n.subsession_id and r.race_number = n.race_number
          and r.adjusted_position is not null
      )
  loop
    perform private.apply_race_positions(v_race.subsession_id, v_race.race_number);
  end loop;

  return null;
end;
$$;

revoke all on function private.reapply_race_positions() from public, anon, authenticated;

create trigger reapply_race_positions after insert on public.curated_race_results
  referencing new table as new_rows
  for each statement execute function private.reapply_race_positions();

-- 5. The masked results view gains original_position ------------------------------------------------------------
create or replace view public.curated_race_results_shown with (security_invoker = false, security_barrier = true) as
select
  r.subsession_id,
  r.race_number,
  case when h.name_hidden then private.hidden_cust_id(rd.id) else r.cust_id end as cust_id,
  case when h.name_hidden then 'Hidden Driver' else r.display_name end as display_name,
  r.car_name,
  r.car_class_name,
  r.finish_position,
  r.starting_position,
  r.laps_complete,
  r.laps_led,
  r.interval_ten_thousandths,
  r.average_lap_ten_thousandths,
  r.best_lap_ten_thousandths,
  r.incidents,
  r.reason_out,
  r.penalty_points,
  r.adjusted_position,
  r.created_at,
  r.updated_at,
  case when rd.id is null then null else rd.id end as roster_driver_id,
  case when a.original_incidents is distinct from r.incidents then a.original_incidents end as original_incidents,
  case
    when p.cust_id is not null and r.adjusted_position is not null
      and r.adjusted_position is distinct from r.finish_position
    then r.finish_position
  end as original_position
from public.curated_race_results r
left join public.drivers rd on rd.iracing_cust_id = r.cust_id
left join private.hidden_drivers h on h.driver_id = rd.id
left join public.race_incident_adjustments a
  on a.subsession_id = r.subsession_id and a.race_number = r.race_number and a.cust_id = r.cust_id
left join public.race_position_adjustments p
  on p.subsession_id = r.subsession_id and p.race_number = r.race_number and p.cust_id = r.cust_id;

comment on view public.curated_race_results_shown is
  'curated_race_results for pages (U4): a hidden roster driver shows as "Hidden Driver" with a stand-in cust_id. '
  'original_incidents is the imported count when an admin changed it, otherwise null. original_position is the '
  'imported position of a driver an admin moved, otherwise null.';

revoke all on table public.curated_race_results_shown from public, anon, authenticated, service_role;
grant select on table public.curated_race_results_shown to anon, authenticated, service_role;
