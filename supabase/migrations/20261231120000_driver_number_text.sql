-- Driver numbers keep the leading zeroes they were typed with (04, 004, 00).
--
-- What:
--   * drivers and driver_season_car_numbers gain car_number_text, and signup_requests gains
--     requested_number_texts: the number as typed, 1 to 3 digits, beside the whole number it reads as;
--   * a CHECK on each table refuses a text that reads as a different number, and a trigger fills or resets the
--     text when a save gives only the number;
--   * set_driver_car_number(), submit_driver_signup() and submit_signup_request() take an optional text, and
--     approve_signup_request() gives the driver the form they asked for;
--   * drivers_shown, list_unlinked_drivers(), my_link_state(), the sign-up answers, the poll functions and the
--     Spotter Guide views return the text beside the number. my_incidents() and incident_submissions(), which
--     already return text, return the typed form, and so does spotter_render_jobs() in the field it already has,
--     so an older copy of the drawing script draws 04 too.
--
-- Why: the whole number stays the identity, so 4, 04 and 004 are one number for every existing unique index,
-- comparison and sort. Keeping the text beside it, tied by a CHECK, means the two can never disagree whatever
-- a page or the Discord bot sends.
--
-- No driver's number changes here: every existing row gets its plain number, and a plain number keeps its
-- Spotter Guide fingerprint, so no picture is drawn again.
--
-- Expand only: existing columns, fields and named arguments stay, and calls without a text work as before, so
-- the code on main keeps working. A function whose signature or result changes is dropped and created again with
-- the grants it had. Undo with supabase/down/20261231120000_driver_number_text.down.sql.

-- 1. The rule for a list of numbers and their texts. A CHECK runs it as the writer, so the writers may execute it.
create function private.number_texts_match(p_numbers integer[], p_texts text[]) returns boolean
  language sql immutable parallel safe
  set search_path = ''
  as $$
  select coalesce(cardinality(p_numbers) = cardinality(p_texts), false)
    and not exists (
      select 1 from unnest(p_numbers, p_texts) as u (n, t)
      where case when u.t ~ '^[0-9]{1,3}$' then u.t::integer is distinct from u.n else true end
    );
$$;

comment on function private.number_texts_match(integer[], text[]) is
  'Whether each text is 1 to 3 digits and reads as the number at the same place.';

revoke all on function private.number_texts_match(integer[], text[]) from public, anon, authenticated, service_role;
grant execute on function private.number_texts_match(integer[], text[]) to authenticated, service_role;

-- 2. The columns, filled with the plain number. The triggers are off while filling, so nobody's updated_by or
--    updated_at changes and nothing is rescored.
alter table public.drivers add column car_number_text text;
alter table public.driver_season_car_numbers add column car_number_text text;
alter table public.signup_requests add column requested_number_texts text[];

alter table public.drivers disable trigger user;
update public.drivers set car_number_text = car_number::text where car_number is not null;
alter table public.drivers enable trigger user;
update public.driver_season_car_numbers set car_number_text = car_number::text where car_number_text is null;
update public.signup_requests set requested_number_texts = requested_numbers::text[] where requested_number_texts is null;

alter table public.driver_season_car_numbers alter column car_number_text set not null;
alter table public.signup_requests alter column requested_number_texts set not null;

alter table public.drivers add constraint drivers_car_number_text_check check (
  case
    when car_number is null then car_number_text is null
    when car_number_text ~ '^[0-9]{1,3}$' then car_number_text::integer = car_number
    else false
  end);
alter table public.driver_season_car_numbers add constraint driver_season_car_numbers_car_number_text_check check (
  case when car_number_text ~ '^[0-9]{1,3}$' then car_number_text::integer = car_number else false end);
alter table public.signup_requests add constraint signup_requests_requested_number_texts_check
  check (private.number_texts_match(requested_numbers, requested_number_texts));

comment on column public.drivers.car_number_text is
  'car_number as typed, leading zeroes kept. Always reads as car_number, which decides who holds a number.';
comment on column public.driver_season_car_numbers.car_number_text is
  'car_number as typed, leading zeroes kept. Always reads as car_number.';
comment on column public.signup_requests.requested_number_texts is
  'requested_numbers as typed, in the same order, leading zeroes kept.';

-- 3. Saves that give only a number. A text left over from another number is replaced; a mismatched text given
--    with this save is left for the CHECK to refuse.
create function private.fill_car_number_text() returns trigger
  language plpgsql
  set search_path = ''
  as $$
begin
  if new.car_number is null then
    new.car_number_text := null;
  elsif new.car_number_text is null
    or (tg_op = 'UPDATE'
        and new.car_number is distinct from old.car_number
        and new.car_number_text is not distinct from old.car_number_text) then
    new.car_number_text := new.car_number::text;
  end if;
  return new;
end;
$$;

create function private.fill_requested_number_texts() returns trigger
  language plpgsql
  set search_path = ''
  as $$
begin
  if new.requested_number_texts is null
    or (tg_op = 'UPDATE'
        and new.requested_numbers is distinct from old.requested_numbers
        and new.requested_number_texts is not distinct from old.requested_number_texts) then
    new.requested_number_texts := new.requested_numbers::text[];
  end if;
  return new;
end;
$$;

revoke all on function private.fill_car_number_text() from public, anon, authenticated, service_role;
revoke all on function private.fill_requested_number_texts() from public, anon, authenticated, service_role;

create trigger drivers_fill_car_number_text
  before insert or update of car_number, car_number_text on public.drivers
  for each row execute function private.fill_car_number_text();
create trigger driver_season_car_numbers_fill_car_number_text
  before insert or update of car_number, car_number_text on public.driver_season_car_numbers
  for each row execute function private.fill_car_number_text();
create trigger signup_requests_fill_requested_number_texts
  before insert or update of requested_numbers, requested_number_texts on public.signup_requests
  for each row execute function private.fill_requested_number_texts();

-- 4. The admin's save. Without a text, the driver's own number keeps its form and a new number shows plain.
drop function public.set_driver_car_number(uuid, integer);
create function public.set_driver_car_number(p_driver_id uuid, p_car_number integer, p_car_number_text text default null)
  returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  v_holder record;
begin
  if not is_admin() then
    raise exception 'Only an admin can change car numbers'
      using errcode = 'insufficient_privilege';
  end if;

  if p_car_number is not null then
    select d.id, d.name, ds.name as status_name
      into v_holder
    from public.drivers d
    join public.driver_statuses ds on ds.id = d.status_id
    where d.car_number = p_car_number
      and d.id <> p_driver_id;

    if found then
      if v_holder.status_name <> 'Inactive' then
        raise exception 'Car #% is already in use by % (%)',
          coalesce(p_car_number_text, p_car_number::text), v_holder.name, v_holder.status_name
          using errcode = 'unique_violation';
      end if;
      -- The current holder is Inactive — Logan: "if you overwrite the
      -- number of someone who is inactive, they should go into the
      -- unassigned category by having their number removed." Cleared
      -- BEFORE this driver's own number is set, so the two writes never
      -- collide against the unique index above even momentarily.
      update public.drivers set car_number = null where id = v_holder.id;
    end if;
  end if;

  update public.drivers
  set car_number = p_car_number,
      car_number_text = coalesce(p_car_number_text, car_number_text)
  where id = p_driver_id;
end;
$$;

revoke all on function public.set_driver_car_number(uuid, integer, text) from public, anon;
grant execute on function public.set_driver_car_number(uuid, integer, text) to authenticated, service_role;

-- 5. The New Driver Sign-Up call; otherwise as in 20261109120003_website_signup_fields.sql.
drop function public.submit_driver_signup(text, integer, integer, bigint, text, text);
create function public.submit_driver_signup(p_name text, p_car_number integer, p_irating integer,
  p_iracing_cust_id bigint, p_nationality_1 text default null, p_nationality_2 text default null,
  p_car_number_text text default null)
  returns uuid
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_car_number_text text := coalesce(p_car_number_text, p_car_number::text);
  v_nationality_1 text := nullif(lower(btrim(coalesce(p_nationality_1, ''))), '');
  v_nationality_2 text := nullif(lower(btrim(coalesce(p_nationality_2, ''))), '');
  v_id uuid;
  v_constraint text;
begin
  v_name := private.check_driver_request(v_uid, p_name, p_car_number, p_iracing_cust_id);
  if not private.number_texts_match(array[p_car_number], array[v_car_number_text]) then
    raise exception 'INVALID: car_number: Enter a car number from 0 to 999' using errcode = 'P0001';
  end if;
  if p_irating is null or p_irating < 0 or p_irating > 20000 then
    raise exception 'INVALID: irating: Enter your iRating (0 to 20000)' using errcode = 'P0001';
  end if;
  if v_nationality_1 is not null and v_nationality_1 !~ '^[a-z]{2}$' then
    raise exception 'INVALID: nationality_1: Pick a country from the list' using errcode = 'P0001';
  end if;
  if v_nationality_2 is not null and (v_nationality_1 is null or v_nationality_2 !~ '^[a-z]{2}$') then
    raise exception 'INVALID: nationality_2: Pick Nationality 1 first' using errcode = 'P0001';
  end if;
  if v_nationality_2 = v_nationality_1 then
    raise exception 'INVALID: nationality_2: Pick a different country from Nationality 1' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.signup_requests
    where status = 'pending' and p_car_number = any (requested_numbers)
  ) then
    raise exception 'CAR_NUMBER_REQUESTED: Car number % has already been asked for by another driver', v_car_number_text
      using errcode = 'P0001';
  end if;

  begin
    insert into public.signup_requests (source, requester_profile_id, name, iracing_cust_id, requested_numbers,
      requested_number_texts, irating, nationality_1, nationality_2)
    values ('website', v_uid, v_name, p_iracing_cust_id, array[p_car_number],
      array[v_car_number_text], p_irating, v_nationality_1, v_nationality_2)
    returning id into v_id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    -- A second request sent at the same moment as the first.
    if v_constraint = 'signup_requests_one_pending_per_requester' then
      raise exception 'REQUEST_PENDING: You already have a request waiting for an admin' using errcode = 'P0001';
    end if;
    raise;
  end;
  return v_id;
end;
$$;

revoke all on function public.submit_driver_signup(text, integer, integer, bigint, text, text, text) from public, anon;
grant execute on function public.submit_driver_signup(text, integer, integer, bigint, text, text, text) to authenticated;

-- 6. The Discord bot's sign-up; otherwise as in the baseline.
drop function public.submit_signup_request(text, text, text, integer[], bigint);
create function public.submit_signup_request(p_discord_user_id text, p_discord_username text, p_name text,
  p_numbers integer[], p_iracing_cust_id bigint default null, p_number_texts text[] default null)
  returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_texts text[] := coalesce(p_number_texts, p_numbers::text[]);
  v_number integer;
  v_holder text;
  v_assigned integer;
  v_assigned_text text;
  v_taken jsonb := '[]'::jsonb;
  v_id uuid;
begin
  if p_discord_user_id is null or p_discord_user_id !~ '^[0-9]{1,25}$' then
    raise exception 'invalid: discord_user_id must be a Discord user ID';
  end if;
  if length(v_name) = 0 or length(v_name) > 80 then
    raise exception 'invalid: name must be 1-80 characters';
  end if;
  if p_numbers is null or cardinality(p_numbers) = 0 or cardinality(p_numbers) > 3 then
    raise exception 'invalid: give 1 to 3 numbers';
  end if;
  if exists (select 1 from unnest(p_numbers) n where n is null or n < 0 or n > 999) then
    raise exception 'invalid: numbers must be between 0 and 999';
  end if;
  if (select count(distinct n) from unnest(p_numbers) n) <> cardinality(p_numbers) then
    raise exception 'invalid: numbers must not repeat';
  end if;
  if not private.number_texts_match(p_numbers, v_texts) then
    raise exception 'invalid: each number must match its text';
  end if;
  if p_iracing_cust_id is not null and p_iracing_cust_id <= 0 then
    raise exception 'invalid: iracing_id must be a positive number';
  end if;

  for v_i in 1 .. cardinality(p_numbers) loop
    v_number := p_numbers[v_i];
    -- Same rule as car_number_holder(), except a number held by the person
    -- signing up doesn't block them: a returning driver re-signing with
    -- their own number. "Same person" = same iRacing ID, or the same name
    -- when either side has no iRacing ID (the same test Admin > Sign-ups
    -- uses to suggest a returning driver).
    select d.name into v_holder
    from public.drivers d
    join public.driver_statuses ds on ds.id = d.status_id
    where d.car_number = v_number
      and ds.name <> 'Inactive'
      and not (
        (p_iracing_cust_id is not null and d.iracing_cust_id = p_iracing_cust_id)
        or (lower(d.name) = lower(v_name) and (p_iracing_cust_id is null or d.iracing_cust_id is null))
      )
    limit 1;
    if v_holder is null then
      v_assigned := v_number;
      v_assigned_text := v_texts[v_i];
      exit;
    end if;
    v_taken := v_taken || jsonb_build_object('number', v_number, 'number_text', v_texts[v_i], 'holder', v_holder);
    v_holder := null;
  end loop;

  if v_assigned is null then
    return jsonb_build_object('status', 'all_taken', 'taken', v_taken);
  end if;

  -- One pending sign-up per Discord user: signing up again replaces the
  -- pending one instead of queueing a duplicate.
  update public.signup_requests
  set discord_username = nullif(btrim(coalesce(p_discord_username, '')), ''),
      name = v_name,
      iracing_cust_id = p_iracing_cust_id,
      requested_numbers = p_numbers,
      requested_number_texts = v_texts,
      created_at = now()
  where discord_user_id = p_discord_user_id and status = 'pending'
  returning id into v_id;

  if v_id is null then
    insert into public.signup_requests (discord_user_id, discord_username, name, iracing_cust_id, requested_numbers,
      requested_number_texts)
    values (p_discord_user_id, nullif(btrim(coalesce(p_discord_username, '')), ''), v_name, p_iracing_cust_id, p_numbers,
      v_texts)
    returning id into v_id;
    return jsonb_build_object('status', 'pending', 'request_id', v_id, 'assigned_number', v_assigned,
      'assigned_number_text', v_assigned_text, 'taken', v_taken, 'replaced_previous', false);
  end if;

  return jsonb_build_object('status', 'pending', 'request_id', v_id, 'assigned_number', v_assigned,
    'assigned_number_text', v_assigned_text, 'taken', v_taken, 'replaced_previous', true);
end;
$$;

revoke all on function public.submit_signup_request(text, text, text, integer[], bigint, text[]) from public, anon, authenticated;
grant execute on function public.submit_signup_request(text, text, text, integer[], bigint, text[]) to service_role;

-- 7. Approval gives the first free number in its requested form; otherwise as in
--    20261109120003_website_signup_fields.sql.
create or replace function public.approve_signup_request(p_request_id uuid, p_name text, p_iracing_cust_id bigint,
  p_class_id integer, p_driver_id uuid default null::uuid) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  v_request public.signup_requests%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_driver_id uuid := p_driver_id;
  v_iracing_cust_id bigint := p_iracing_cust_id;
  v_current_number integer;
  v_number integer;
  v_number_text text;
  v_has_raced boolean;
  v_status_id integer;
  v_current_status text;
  v_existing_cust_id bigint;
  v_driver_name text;
  v_requester_driver_id uuid;
  v_requester_is_broadcaster boolean;
begin
  if not is_admin() then
    raise exception 'Only an admin can approve sign-ups' using errcode = 'insufficient_privilege';
  end if;

  select * into v_request from public.signup_requests where id = p_request_id for update;
  if not found then
    raise exception 'Sign-up request not found';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This sign-up has already been %', v_request.status;
  end if;
  if p_class_id is null or not exists (select 1 from public.driver_classes where id = p_class_id) then
    raise exception 'Pick a class';
  end if;

  if v_request.source = 'website' then
    v_iracing_cust_id := coalesce(p_iracing_cust_id, v_request.iracing_cust_id);
    -- Request, then profile: the same lock order as link_my_driver.
    select driver_id, is_broadcaster into v_requester_driver_id, v_requester_is_broadcaster
    from public.profiles where id = v_request.requester_profile_id
    for update;
    if v_requester_driver_id is not null then
      raise exception 'REQUESTER_ALREADY_LINKED: The requester is already linked to a driver'
        using errcode = 'P0001';
    end if;
    if v_requester_is_broadcaster then
      raise exception 'REQUESTER_IS_BROADCASTER: This account is the Broadcaster, so it can''t be linked to a driver. Reject the request instead'
        using errcode = 'P0001';
    end if;
    if v_driver_id is not null and exists (select 1 from public.profiles where driver_id = v_driver_id) then
      raise exception 'DRIVER_ALREADY_LINKED: % is already linked to another account',
        (select name from public.drivers where id = v_driver_id) using errcode = 'P0001';
    end if;
  end if;

  -- Friendly versions of the drivers table's unique constraints.
  if v_iracing_cust_id is not null and exists (
    select 1 from public.drivers
    where iracing_cust_id = v_iracing_cust_id and (v_driver_id is null or id <> v_driver_id)
  ) then
    raise exception 'iRacing ID % already belongs to % — approve it as that returning driver instead',
      v_iracing_cust_id, (select name from public.drivers where iracing_cust_id = v_iracing_cust_id);
  end if;
  if v_driver_id is null and exists (select 1 from public.drivers where lower(name) = lower(v_name)) then
    raise exception 'A driver named % is already on the roster — approve it as that returning driver, or change the name',
      (select name from public.drivers where lower(name) = lower(v_name) limit 1);
  end if;

  if v_driver_id is not null then
    -- Returning driver: keep their number, in its form, if they still hold one.
    select car_number, car_number_text into v_current_number, v_number_text
    from public.drivers where id = v_driver_id for update;
    if not found then
      raise exception 'The selected roster driver no longer exists';
    end if;
  end if;

  if v_current_number is not null then
    v_number := v_current_number;
  else
    for v_i in 1 .. cardinality(v_request.requested_numbers) loop
      if public.car_number_holder(v_request.requested_numbers[v_i], v_driver_id) is null then
        v_number := v_request.requested_numbers[v_i];
        v_number_text := v_request.requested_number_texts[v_i];
        exit;
      end if;
    end loop;
    if v_number is null then
      raise exception 'None of the requested numbers (%) is free any more — reject this sign-up instead',
        array_to_string(v_request.requested_number_texts, ', ');
    end if;
  end if;

  if v_driver_id is null then
    if length(v_name) = 0 then
      raise exception 'A driver name is required';
    end if;
    select id into v_status_id from public.driver_statuses where name = 'New';
    insert into public.drivers (name, class_id, status_id, is_rookie, iracing_cust_id, sign_up_date, last_signed_up_at,
      starting_irating, nationality_1, nationality_2)
    values (v_name, p_class_id, v_status_id, true, v_iracing_cust_id, current_date, now(),
      v_request.irating, v_request.nationality_1, v_request.nationality_2)
    returning id into v_driver_id;
  else
    -- Never silently replace an iRacing ID: it's what links the driver to
    -- their results.
    select iracing_cust_id, name into v_existing_cust_id, v_driver_name from public.drivers where id = v_driver_id;
    if v_iracing_cust_id is not null and v_existing_cust_id is not null and v_iracing_cust_id <> v_existing_cust_id then
      raise exception '% already has iRacing ID %, but this sign-up says % — check which is right, and clear the iRacing ID field to keep theirs',
        v_driver_name, v_existing_cust_id, v_iracing_cust_id;
    end if;

    -- Veterans stay Veteran (they're exempt from inactivity). Anyone else goes
    -- back to Active if they've raced before, New if they never have — the
    -- same split sync_driver_statuses() uses.
    select ds.name into v_current_status
    from public.drivers d join public.driver_statuses ds on ds.id = d.status_id
    where d.id = v_driver_id;
    if v_current_status = 'Veteran' then
      select status_id into v_status_id from public.drivers where id = v_driver_id;
    else
      select lr.last_race_at is not null into v_has_raced
      from public.driver_last_race lr where lr.driver_id = v_driver_id;
      select id into v_status_id from public.driver_statuses
      where name = case when coalesce(v_has_raced, false) then 'Active' else 'New' end;
    end if;

    -- A returning driver's own iRating and nationalities win; the request only fills empty ones, and a
    -- second nationality is never set to the first.
    update public.drivers
    set status_id = v_status_id,
        class_id = p_class_id,
        iracing_cust_id = coalesce(iracing_cust_id, v_iracing_cust_id),
        last_signed_up_at = now(),
        starting_irating = coalesce(starting_irating, v_request.irating),
        nationality_1 = coalesce(nationality_1, v_request.nationality_1),
        nationality_2 = coalesce(nationality_2,
          case when coalesce(nationality_1, v_request.nationality_1) is not null
                and v_request.nationality_2 is distinct from coalesce(nationality_1, v_request.nationality_1)
               then v_request.nationality_2 end)
    where id = v_driver_id;
  end if;

  if v_current_number is null then
    -- Logan's number rule, including freeing it from an Inactive holder.
    perform public.set_driver_car_number(v_driver_id, v_number, v_number_text);
  end if;

  if v_request.source = 'website' then
    perform set_config('atc.approval_link', 'on', true);
    begin
      -- The unique link catches a race with another account.
      update public.profiles set driver_id = v_driver_id where id = v_request.requester_profile_id;
    exception
      when unique_violation then
        perform set_config('atc.approval_link', 'off', true);
        raise exception 'DRIVER_ALREADY_LINKED: % is already linked to another account',
          (select name from public.drivers where id = v_driver_id) using errcode = 'P0001';
      when check_violation then
        perform set_config('atc.approval_link', 'off', true);
        raise exception 'REQUESTER_IS_BROADCASTER: This account is the Broadcaster, so it can''t be linked to a driver. Reject the request instead'
          using errcode = 'P0001';
    end;
    perform set_config('atc.approval_link', 'off', true);
  end if;

  update public.signup_requests
  set status = 'approved',
      driver_id = v_driver_id,
      iracing_cust_id = case when source = 'website' then v_iracing_cust_id else iracing_cust_id end,
      decided_by = auth.uid(),
      decided_at = now()
  where id = p_request_id;

  -- The roster name, which for a returning driver can differ from the sign-up's.
  select name into v_driver_name from public.drivers where id = v_driver_id;
  return jsonb_build_object('driver_id', v_driver_id, 'driver_name', v_driver_name, 'car_number', v_number,
    'car_number_text', v_number_text);
end;
$$;

-- 8. The Link Driver page's list and pending request.
drop function public.list_unlinked_drivers();
create function public.list_unlinked_drivers()
  returns table (id uuid, name text, car_number integer, car_number_text text)
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED: Sign in to link your driver' using errcode = 'P0001';
  end if;
  return query
    select d.id, d.name, d.car_number, d.car_number_text
    from public.drivers d
    where not d.is_ai
      and not exists (select 1 from public.profiles p where p.driver_id = d.id)
    order by lower(d.name), d.id;
end;
$$;

revoke all on function public.list_unlinked_drivers() from public, anon;
grant execute on function public.list_unlinked_drivers() to authenticated;

create or replace function public.my_link_state() returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare
  v_uid uuid := auth.uid();
  v_driver_id uuid;
  v_is_broadcaster boolean;
  v_status text;
  v_name text;
  v_car_number integer;
  v_car_number_text text;
  v_reason text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED: Sign in to link your driver' using errcode = 'P0001';
  end if;
  select driver_id, is_broadcaster into v_driver_id, v_is_broadcaster from public.profiles where id = v_uid;
  select r.status, r.name, r.requested_numbers[1], r.requested_number_texts[1], r.reason
    into v_status, v_name, v_car_number, v_car_number_text, v_reason
  from public.signup_requests r
  where r.requester_profile_id = v_uid and r.source = 'website'
  order by r.created_at desc, r.id desc
  limit 1;
  return jsonb_build_object(
    'linked', v_driver_id is not null,
    'driver_id', v_driver_id,
    'broadcaster', coalesce(v_is_broadcaster, false),
    'broadcaster_slot_taken', exists (select 1 from public.profiles where is_broadcaster),
    'request', case
      when v_status in ('pending', 'rejected') then jsonb_build_object(
        'status', v_status, 'name', v_name, 'car_number', v_car_number, 'car_number_text', v_car_number_text,
        'reason', v_reason)
      else null
    end);
end;
$$;

-- 9. drivers_shown: the text as one more column at the end; otherwise as in 20261029120000_driver_privacy_views.sql.
create or replace view public.drivers_shown with (security_invoker = false, security_barrier = true) as
select
  d.id,
  d.car_number,
  case when h.name_hidden then 'Hidden Driver' else d.name end as name,
  d.status_id,
  d.class_id,
  d.team_id,
  d.is_rookie,
  d.car,
  d.appearances,
  d.starts,
  d.seasons_count,
  d.penalty_points,
  d.penalty_points_max,
  case when h.name_hidden then null else d.photo_url end as photo_url,
  case when h.profile_private then null else d.bio end as bio,
  d.created_at,
  d.updated_at,
  case
    when d.iracing_cust_id is null then null
    when h.name_hidden then private.hidden_cust_id(d.id)
    else d.iracing_cust_id
  end as iracing_cust_id,
  d.sign_up_date,
  d.on_probation,
  d.probation_started_at,
  d.is_hall_of_fame,
  d.nationality_1,
  d.nationality_2,
  d.starting_irating,
  d.created_by,
  d.updated_by,
  d.is_ai,
  d.last_signed_up_at,
  coalesce(h.name_hidden, false) as is_hidden,
  coalesce(h.profile_private, false) as profile_private,
  d.car_number_text
from public.drivers d
left join private.hidden_drivers h on h.driver_id = d.id;

-- 10. Incidents: the typed form in the text fields, still ordered by number. Otherwise as in
--     20261101120000_incident_management.sql and 20261111120000_incident_clips_and_ordering.sql.
create or replace function public.my_incidents()
  returns table (
    kind text,
    id uuid,
    subsession_id bigint,
    round_label text,
    occurred_at timestamptz,
    session text,
    lap integer,
    turn text,
    description text,
    penalized_car text,
    involved_cars text[],
    i_am_penalized boolean,
    my_comment_exists boolean,
    appeal_window_closes_at timestamptz,
    my_appeal_status text,
    points_before integer,
    points_after integer,
    time_or_points_changed boolean
  )
  language sql stable security definer
  set search_path = ''
  as $$
  with me as (
    select p.id as profile_id, p.driver_id
    from public.profiles p
    where p.id = (select auth.uid()) and p.driver_id is not null
  ),
  pending as (
    select
      'pending_report'::text as kind,
      r.id,
      r.subsession_id,
      r.session,
      r.lap,
      r.turn,
      r.description,
      null::text as penalized_car,
      array(
        select d.car_number_text
        from public.incident_report_drivers x
        join public.drivers d on d.id = x.driver_id
        where x.report_id = r.id and x.driver_id <> me.driver_id and d.car_number is not null
        order by d.car_number
      ) as involved_cars,
      false as i_am_penalized,
      exists (
        select 1 from public.driver_incident_comments c where c.report_id = r.id and c.driver_id = me.driver_id
      ) as my_comment_exists,
      null::timestamptz as appeal_window_closes_at,
      'none'::text as my_appeal_status,
      null::integer as points_before,
      null::integer as points_after,
      false as time_or_points_changed
    from me
    join public.incident_report_drivers ird on ird.driver_id = me.driver_id
    join public.incident_reports r on r.id = ird.report_id
    where r.status <> 'dismissed'
      and not exists (
        select 1 from public.round_incident_status s where s.subsession_id = r.subsession_id and s.posted
      )
  ),
  -- Two index lookups (penalties_driver_idx, penalty_involved_drivers_driver_id_idx) instead of an OR.
  my_penalty_ids as (
    select p.id from public.penalties p join me on p.driver_id = me.driver_id
    union
    select i.penalty_id from public.penalty_involved_drivers i join me on i.driver_id = me.driver_id
  ),
  posted as (
    select
      'posted_penalty'::text as kind,
      p.id,
      p.subsession_id,
      p.session_type as session,
      p.lap,
      null::text as turn,
      null::text as description,
      pd.car_number_text as penalized_car,
      array(
        select d.car_number_text
        from public.penalty_involved_drivers x
        join public.drivers d on d.id = x.driver_id
        where x.penalty_id = p.id and d.car_number is not null
        order by d.car_number
      ) as involved_cars,
      coalesce(p.driver_id = me.driver_id, false) as i_am_penalized,
      false as my_comment_exists,
      w.closes_at as appeal_window_closes_at,
      coalesce(a.status, 'none') as my_appeal_status,
      p.penalty_points as points_before,
      -- Same formula as effectivePenaltyPoints in src/lib/penalties/effective.ts; a test compares them.
      case when p.is_appealed then p.appeal_penalty_points else p.penalty_points end as points_after,
      (p.is_appealed
        and (coalesce(p.appeal_time_penalty_seconds, 0) <> coalesce(p.time_penalty_seconds, 0)
             or p.appeal_points_penalty <> p.points_penalty)) as time_or_points_changed
    from my_penalty_ids m
    join public.penalties p on p.id = m.id
    cross join me
    left join public.drivers pd on pd.id = p.driver_id
    cross join lateral (select private.appeal_window_closes_at(p.subsession_id) as closes_at) w
    left join lateral (
      select ia.status
      from public.incident_appeals ia
      where ia.penalty_id = p.id and ia.submitter_id = me.profile_id
      order by ia.created_at desc
      limit 1
    ) a on true
    where w.closes_at is not null
      and (now() < w.closes_at or a.status is not null)
  ),
  listed as (
    select * from pending
    union all
    select * from posted
  )
  select
    l.kind,
    l.id,
    l.subsession_id,
    concat_ws(' · ',
      coalesce(se.name, cr.season_label),
      case when cr.round_number is not null then 'Round ' || cr.round_number end,
      cr.track_name) as round_label,
    cr.start_time as occurred_at,
    l.session,
    l.lap,
    l.turn,
    l.description,
    l.penalized_car,
    l.involved_cars,
    l.i_am_penalized,
    l.my_comment_exists,
    l.appeal_window_closes_at,
    l.my_appeal_status,
    l.points_before,
    l.points_after,
    l.time_or_points_changed
  from listed l
  left join public.curated_rounds cr on cr.subsession_id = l.subsession_id
  left join public.seasons se on se.id = cr.season_id
  order by cr.start_time desc nulls last, l.lap desc nulls last, l.id
  limit 200;
$$;

create or replace function public.incident_submissions(p_subsession_id bigint)
  returns table (id uuid, submission_number integer, session text, lap integer, involved_cars text[])
  language sql stable security definer
  set search_path = ''
  as $$
  select
    r.id,
    o.number as submission_number,
    r.session,
    r.lap,
    array(
      select d.car_number_text
      from public.incident_report_drivers x
      join public.drivers d on d.id = x.driver_id
      where x.report_id = r.id and d.car_number is not null
      order by d.car_number
    ) as involved_cars
  from private.incident_report_order(p_subsession_id) o
  join public.incident_reports r on r.id = o.report_id
  where o.number is not null
    and not exists (
      select 1 from public.round_incident_status s where s.subsession_id = r.subsession_id and s.posted
    )
  order by o.number;
$$;

-- 11. Polls: number_text beside number; otherwise as in 20261130120000_poll_voting.sql.
create or replace function public.my_poll_response(p_poll_id uuid, p_voter_token text default null) returns jsonb
  language plpgsql stable security definer
  set search_path = ''
  as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  v_response public.poll_responses%rowtype;
begin
  if v_uid is null then
    v_key := private.poll_voter_hash(p_voter_token);
    if v_key is null then
      return null;
    end if;
  end if;
  select r.* into v_response
  from public.poll_responses r
  join public.polls p on p.id = r.poll_id
  where r.poll_id = p_poll_id and p.status = 'posted' and (r.user_id = v_uid or r.voter_key_hash = v_key);
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'response_id', v_response.id,
    'updated_at', v_response.updated_at,
    'driver_source', v_response.driver_source,
    'driver', (select jsonb_build_object('id', d.id, 'number', d.car_number, 'number_text', d.car_number_text,
                                         'name', d.name)
               from public.drivers_shown d where d.id = v_response.driver_id),
    'answers', coalesce((
      select jsonb_object_agg(g.section_id::text, case g.answer_type
          when 'single' then to_jsonb(g.first_option)
          when 'multiple' then g.options
          when 'stars' then g.stars
          when 'driver' then (select jsonb_build_object('id', d.id, 'number', d.car_number,
                                                        'number_text', d.car_number_text, 'name', d.name)
                              from public.drivers_shown d where d.id = g.driver_id)
          else to_jsonb(g.text_value)
        end)
      from (
        select a.section_id, s.answer_type,
               min(a.option_id::text) as first_option,
               jsonb_agg(a.option_id::text order by o.position) filter (where a.option_id is not null) as options,
               jsonb_object_agg(a.option_id::text, a.star_value) filter (where a.star_value is not null) as stars,
               min(a.answer_driver_id::text)::uuid as driver_id,
               min(a.text_value) as text_value
        from public.poll_answers a
        join public.poll_sections s on s.id = a.section_id
        left join public.poll_options o on o.id = a.option_id
        where a.response_id = v_response.id
        group by a.section_id, s.answer_type
      ) g
    ), '{}'::jsonb)
  );
end;
$$;

create or replace function public.poll_driver_choices(p_poll_id uuid, p_purpose text) returns jsonb
  language sql stable security definer
  set search_path = ''
  as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'number', d.car_number, 'number_text', d.car_number_text,
                                               'name', d.name)
                            order by d.car_number nulls last, d.name, d.id), '[]'::jsonb)
  from public.drivers d
  join public.driver_statuses ds on ds.id = d.status_id
  where p_purpose in ('select', 'verify')
    and exists (
      select 1 from public.polls p
      where p.id = p_poll_id and private.poll_is_open(p.status, p.opens_at, p.closes_at)
    )
    and not d.is_ai
    and not private.driver_name_hidden(d.id)
    and (p_purpose = 'verify' or ds.name <> 'Inactive')
    and (p_purpose = 'select'
         or not exists (select 1 from public.poll_responses r where r.poll_id = p_poll_id and r.driver_id = d.id));
$$;

create or replace function public.poll_results(p_poll_id uuid, p_offset integer default 0, p_limit integer default 25)
  returns jsonb
  language plpgsql stable security definer
  set search_path = ''
  as $$
declare
  v_poll public.polls%rowtype;
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 500);
begin
  if not private.is_full_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  select * into v_poll from public.polls p where p.id = p_poll_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'total', (select count(*) from public.poll_responses r where r.poll_id = p_poll_id),
    'driver_verification', v_poll.driver_verification,
    'sections', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'answer_type', s.answer_type,
          'is_required', s.is_required,
          'answered', (select count(distinct a.response_id) from public.poll_answers a where a.section_id = s.id),
          'options', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'id', o.id,
                'name', o.name,
                'count', (select count(*) from public.poll_answers a where a.option_id = o.id),
                'average', (select round(avg(a.star_value), 2) from public.poll_answers a
                            where a.option_id = o.id and a.star_value is not null),
                'stars', case when s.answer_type = 'stars' then (
                  select jsonb_agg(z.c order by z.n)
                  from (select n, (select count(*) from public.poll_answers a
                                   where a.option_id = o.id and a.star_value = n) as c
                        from generate_series(1, 5) as n) z
                ) end
              ) order by o.position), '[]'::jsonb)
            from public.poll_options o where o.section_id = s.id
          ),
          'drivers', case when s.answer_type = 'driver' then (
            select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'number', d.car_number,
                                                         'number_text', d.car_number_text, 'name', d.name,
                                                         'count', x.c)
                                      order by x.c desc, d.car_number nulls last, d.name), '[]'::jsonb)
            from (select a.answer_driver_id, count(*) as c from public.poll_answers a
                  where a.section_id = s.id and a.answer_driver_id is not null
                  group by a.answer_driver_id) x
            join public.drivers d on d.id = x.answer_driver_id
          ) end
        ) order by s.position), '[]'::jsonb)
      from public.poll_sections s where s.poll_id = p_poll_id
    ),
    'responses', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id,
          'created_at', r.created_at,
          'updated_at', r.updated_at,
          'driver_source', r.driver_source,
          'driver', (select jsonb_build_object('id', d.id, 'number', d.car_number, 'number_text', d.car_number_text,
                                               'name', d.name)
                     from public.drivers d where d.id = r.driver_id),
          'answers', (
            select coalesce(jsonb_object_agg(g.section_id::text, g.label), '{}'::jsonb)
            from (
              select a.section_id, string_agg(case
                  when a.text_value is not null then a.text_value
                  when a.answer_driver_id is not null then (
                    select coalesce('#' || d.car_number_text || ' ', '') || d.name from public.drivers d
                    where d.id = a.answer_driver_id)
                  when a.star_value is not null then o.name || ': ' || a.star_value
                  else o.name
                end, ', ' order by o.position nulls last) as label
              from public.poll_answers a
              left join public.poll_options o on o.id = a.option_id
              where a.response_id = r.id
              group by a.section_id
            ) g
          )
        ) order by r.created_at desc, r.id), '[]'::jsonb)
      from (
        select * from public.poll_responses r0 where r0.poll_id = p_poll_id
        order by r0.created_at desc, r0.id
        limit v_limit offset v_offset
      ) r
    )
  );
end;
$$;

-- 12. Spotter Guide: the picture shows the typed form, so the form is in its fingerprint. Otherwise as in
--     20261230120000_spotter_guide_seasons.sql.
create or replace view private.spotter_wanted as
select
  w.livery_id,
  w.profile_id,
  w.driver_id,
  w.season_id,
  w.car_name,
  w.car_number,
  md5(w.livery_id::text || '|' || w.car_name || '|' || w.car_number_text) as fingerprint,
  w.car_number_text
from (
  select distinct on (l.driver_id, l.season_id)
    l.id as livery_id,
    l.profile_id,
    l.driver_id,
    l.season_id,
    l.car_name,
    coalesce(n.car_number, d.car_number) as car_number,
    coalesce(n.car_number_text, d.car_number_text) as car_number_text
  from public.liveries l
  join public.profiles p on p.id = l.profile_id and p.driver_id = l.driver_id
  join public.drivers d on d.id = l.driver_id and not d.is_ai
  left join public.driver_season_car_numbers n on n.driver_id = l.driver_id and n.season_id = l.season_id
  left join public.account_settings s on s.profile_id = l.profile_id
  where l.car_name is not null and not coalesce(s.hide_name, false)
  order by l.driver_id, l.season_id, l.is_active desc, l.created_at desc, l.id
) w
where w.car_number is not null;

create or replace view public.spotter_renders_shown with (security_invoker = false, security_barrier = true) as
select w.driver_id, w.season_id, w.car_name, w.car_number, r.image_path, w.car_number_text
from public.spotter_renders r
join private.spotter_wanted w on w.livery_id = r.livery_id and w.fingerprint = r.fingerprint;

drop function public.spotter_render_jobs();
create function public.spotter_render_jobs()
  returns table (livery_id uuid, file_path text, car_name text, car_number text, fingerprint text)
  language sql stable security definer
  set search_path = ''
  as $$
  select w.livery_id, w.profile_id::text || '/' || w.livery_id::text || '/base.tga.gz',
    w.car_name, w.car_number_text, w.fingerprint
  from private.spotter_wanted w
  where not exists (
    select 1 from public.spotter_renders r
    where r.livery_id = w.livery_id and r.fingerprint = w.fingerprint
  )
  order by w.livery_id;
$$;

comment on function public.spotter_render_jobs() is
  'The Spotter Guide pictures still to make, car_number as typed (service_role only).';

revoke all on function public.spotter_render_jobs() from public, anon, authenticated;
grant execute on function public.spotter_render_jobs() to service_role;
