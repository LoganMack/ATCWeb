-- Poll voting: open and close times, Required and Driver Select sections, Driver Verification, stored votes,
-- the poll-open notification, admin results and the homepage card (intent 261130-poll-changes-batch; FR2-FR10,
-- NFR1, NFR2, NFR5, NFR7; rules BR1.1-BR8.2).
--
-- What:
--   1. polls.opens_at (Voting Open Time) with the close-after-open check, polls.driver_verification (false for
--      the polls that exist now, true for new ones) and poll_sections.is_required (true). Posted polls get
--      opens_at = when they were first posted, or created, so they stay visible (BR8.1, BR8.2). The column
--      grant on polls gains the two new columns.
--   2. A fifth section type, driver (Driver Select), with no options; notifications gain kind 7 ("Voting is
--      open"), one per account and poll (dedupe key 7:<poll id>).
--   3. public.poll_responses (one per voter: an account, or the SHA-256 of a logged-out browser's token; the
--      driver it counts for, if any) and public.poll_answers (one row per value; Select Many and Star Rating
--      write one row per option). Row Level Security on, no policies and no grants: only the definer functions
--      below read or write them (BR5.1). `verified` records whether the poll asked for Driver Verification, so
--      the one-response-per-driver index applies only then (BR3.4, BR3.8).
--   4. Replaced, same signatures: private.poll_has_votes (now real), poll_structure and poll_payload_structure
--      (the vote lock now covers Required, Max Length and each option's Circuits layout), poll_check_payload
--      (open time, Driver Select, Required), save_poll (keys the editor on main does not send keep their stored
--      values; the lock also covers Driver Verification; is_schedule_vote is always saved false),
--      set_poll_posted (refuses without an open time), create_poll (new polls are verified), delete_poll
--      (refuses a poll with votes, which an unposted poll can hold) and open_my_notifications (pending kind 7
--      rows first and left unread, plus poll_title). The three poll read
--      policies hide a posted poll until its open time, except from full admins (BR7.1).
--   5. New: cast_poll_vote, my_poll_response, poll_driver_choices and poll_card (anon and authenticated),
--      poll_results (full admins, checked inside), notify_open_polls (service_role, called by the 15-minute
--      job) and the polls trigger that creates kind 7 rows when a poll becomes open and removes unread ones
--      when it is unposted or its open time moves into the future (BR6.1, BR6.2).
--
-- Why in the database: who may vote, one response per driver, account and browser, the answer checks, the
-- voting window and admin-only results are access and business rules (team rule, NFR1), so they hold whatever
-- a page sends. Refusals raise a stable message with errcode P0001 that src/lib/db/polls.ts and
-- src/lib/db/pollVotes.ts map to friendly text. A logged-out voter's token is never stored, only its hash
-- (NFR2). Every notification write is wrapped so a failure is a warning and never blocks a save or a post.
--
-- Expand only. The code on main keeps working: its editor sends no opens_at, driver_verification or
-- is_required, and save_poll keeps the stored values (or the save time for a missing open time), so an old
-- save never resets an Optional section or trips the vote lock; its public page reads polls whose opens_at
-- was backfilled. is_schedule_vote and the kind 6 trigger stay until a later clean-up PR. Undo with
-- supabase/down/20261130120000_poll_voting.down.sql, which refuses while votes, Driver Select sections or
-- kind 7 notifications exist. So once the first vote is cast this change is fix-forward only: correct it with
-- a new migration rather than undoing it.

-- 1. Poll columns (BR1.1-BR1.5, BR8.1, BR8.2) ---------------------------------------------------------------

alter table public.polls add column opens_at timestamptz;
-- Existing polls keep today's behaviour; the default then changes so new rows start verified (BR8.2).
alter table public.polls add column driver_verification boolean not null default false;
alter table public.polls alter column driver_verification set default true;
alter table public.poll_sections add column is_required boolean not null default true;

comment on column public.polls.opens_at is
  'Voting Open Time: needed to post; a posted poll is hidden and takes no votes until then (BR1.2, BR7.1).';
comment on column public.polls.driver_verification is
  'Driver Verification Required: each response counts for one driver (BR3.2-BR3.5). Locked once the poll has votes.';
comment on column public.poll_sections.is_required is
  'A Required section must be answered to vote (BR4.1). Locked once the poll has votes.';

-- Posted polls open from when they were first posted (or created), so they stay visible. The guard only
-- matters for a closing time at or before that, which the editor never allowed.
update public.polls set opens_at = case
    when closes_at is not null and closes_at <= coalesce(first_posted_at, created_at)
      then closes_at - interval '1 minute'
    else coalesce(first_posted_at, created_at)
  end
where status = 'posted' and opens_at is null;

alter table public.polls
  add constraint polls_closes_after_opens_check check (opens_at is null or closes_at is null or closes_at > opens_at);

grant select (opens_at, driver_verification) on table public.polls to anon, authenticated;

-- 2. Driver Select and kind 7 (BR2.1, BR6.5) --------------------------------------------------------------------

alter table public.poll_sections drop constraint poll_sections_answer_type_check;
alter table public.poll_sections
  add constraint poll_sections_answer_type_check
  check (answer_type in ('single', 'multiple', 'stars', 'driver', 'text'));

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind between 1 and 7);
alter table public.notifications drop constraint notifications_refs_check;
alter table public.notifications add constraint notifications_refs_check check (
  (kind between 1 and 4 and subsession_id is not null and appeal_id is null and poll_id is null)
  or (kind = 5 and subsession_id is not null and appeal_id is not null and poll_id is null)
  or (kind in (6, 7) and subsession_id is null and appeal_id is null and poll_id is not null)
);

-- 3. Votes (BR3.4, BR3.7, BR5.1; entities.md Poll Response and Poll Answer) ------------------------------------

create table public.poll_responses (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  voter_key_hash text,
  driver_id uuid references public.drivers (id) on delete set null,
  driver_source text,
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Never both; neither only after the account was deleted, and the response still counts in the totals.
  constraint poll_responses_voter_check check (user_id is null or voter_key_hash is null),
  constraint poll_responses_voter_key_hash_check check (voter_key_hash ~ '^[0-9a-f]{64}$'),
  constraint poll_responses_driver_source_check check (driver_source in ('account', 'claim')),
  -- A deleted driver nulls driver_id and leaves the source, so only this direction is checked.
  constraint poll_responses_driver_has_source_check check (driver_id is null or driver_source is not null)
);

comment on table public.poll_responses is
  'One voter''s response to one poll (poll voting): an account, or the SHA-256 of a logged-out browser''s token. '
  'No policies or grants; read and written only by the poll definer functions.';
comment on column public.poll_responses.verified is
  'The poll asked for Driver Verification when this was cast, so the one-per-driver index applies (BR3.4).';

create unique index poll_responses_user_key on public.poll_responses (poll_id, user_id) where user_id is not null;
create unique index poll_responses_voter_key on public.poll_responses (poll_id, voter_key_hash)
  where voter_key_hash is not null;
create unique index poll_responses_driver_key on public.poll_responses (poll_id, driver_id)
  where verified and driver_id is not null;
create index poll_responses_poll_id_idx on public.poll_responses (poll_id, created_at desc);
create index poll_responses_user_id_idx on public.poll_responses (user_id) where user_id is not null;
create index poll_responses_driver_id_idx on public.poll_responses (driver_id) where driver_id is not null;

create table public.poll_answers (
  id uuid primary key default gen_random_uuid(),
  response_id uuid not null references public.poll_responses (id) on delete cascade,
  section_id uuid not null references public.poll_sections (id) on delete cascade,
  option_id uuid references public.poll_options (id) on delete cascade,
  star_value integer,
  answer_driver_id uuid references public.drivers (id) on delete cascade,
  text_value text,
  -- Select One and Select Many: an option; Star Rating: an option with its stars; Driver Select: a driver;
  -- Plain Text: the text.
  constraint poll_answers_value_check check (
    (star_value is not null and option_id is not null and answer_driver_id is null and text_value is null)
    or (star_value is null and num_nonnulls(option_id, answer_driver_id, text_value) = 1)
  ),
  constraint poll_answers_star_value_check check (star_value between 1 and 5),
  constraint poll_answers_text_value_check check (char_length(text_value) between 1 and 500)
);

comment on table public.poll_answers is
  'The values of one poll response, one row per option (Select One, Select Many, Star Rating), driver or text. '
  'No policies or grants; read and written only by the poll definer functions.';

create unique index poll_answers_option_key on public.poll_answers (response_id, section_id, option_id)
  where option_id is not null;
create unique index poll_answers_value_key on public.poll_answers (response_id, section_id)
  where option_id is null;
create index poll_answers_response_id_idx on public.poll_answers (response_id);
create index poll_answers_section_id_idx on public.poll_answers (section_id);
create index poll_answers_option_id_idx on public.poll_answers (option_id) where option_id is not null;
create index poll_answers_answer_driver_id_idx on public.poll_answers (answer_driver_id)
  where answer_driver_id is not null;

alter table public.poll_responses enable row level security;
alter table public.poll_answers enable row level security;

-- Supabase grants every new public table to anon and authenticated by default, so start from nothing.
revoke all on table public.poll_responses, public.poll_answers from public, anon, authenticated;

-- 4. Helpers -----------------------------------------------------------------------------------------------------

-- Posted, the open time reached and the close time not yet (FR2.5).
create function private.poll_is_open(p_status text, p_opens_at timestamptz, p_closes_at timestamptz)
  returns boolean
  language sql stable
  set search_path = ''
  as $$
  select p_status = 'posted' and p_opens_at is not null and p_opens_at <= now()
    and (p_closes_at is null or p_closes_at > now());
$$;

-- The stored form of a logged-out browser's token: 32 random bytes as base64url (43 characters), hashed.
-- Anything else is no token (NFR2).
create function private.poll_voter_hash(p_token text) returns text
  language sql stable
  set search_path = ''
  as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{43}$'
              then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end;
$$;

-- A driver whose account hides their name (FR4.2, NFR2), whoever is asking.
create function private.driver_name_hidden(p_driver_id uuid) returns boolean
  language sql stable
  set search_path = ''
  as $$
  select exists (
    select 1
    from public.profiles pr
    join public.account_settings s on s.profile_id = pr.id
    where pr.driver_id = p_driver_id and s.hide_name
  );
$$;

-- Driver Select: an active driver (not Inactive, not AI) whose name is not hidden (BR4.3).
create function private.poll_driver_selectable(p_driver_id uuid) returns boolean
  language sql stable
  set search_path = ''
  as $$
  select exists (
    select 1
    from public.drivers d
    join public.driver_statuses ds on ds.id = d.status_id
    where d.id = p_driver_id and not d.is_ai and ds.name <> 'Inactive'
  ) and not private.driver_name_hidden(p_driver_id);
$$;

-- Which driver are you: a non-AI driver of any status whose name is not hidden (BR3.3).
create function private.poll_driver_verifiable(p_driver_id uuid) returns boolean
  language sql stable
  set search_path = ''
  as $$
  select exists (select 1 from public.drivers d where d.id = p_driver_id and not d.is_ai)
    and not private.driver_name_hidden(p_driver_id);
$$;

revoke all on function private.poll_is_open(text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function private.poll_voter_hash(text) from public, anon, authenticated;
revoke all on function private.driver_name_hidden(uuid) from public, anon, authenticated;
revoke all on function private.poll_driver_selectable(uuid) from public, anon, authenticated;
revoke all on function private.poll_driver_verifiable(uuid) from public, anon, authenticated;

-- 5. Reads: hidden until the open time (BR7.1) ---------------------------------------------------------------------

alter policy polls_select on public.polls
  using ((status = 'posted' and opens_at <= now()) or (select private.is_full_admin()));

alter policy poll_sections_select on public.poll_sections
  using (
    exists (
      select 1 from public.polls p
      where p.id = poll_sections.poll_id
        and ((p.status = 'posted' and p.opens_at <= now()) or (select private.is_full_admin()))
    )
  );

alter policy poll_options_select on public.poll_options
  using (
    exists (
      select 1
      from public.poll_sections s
      join public.polls p on p.id = s.poll_id
      where s.id = poll_options.section_id
        and ((p.status = 'posted' and p.opens_at <= now()) or (select private.is_full_admin()))
    )
  );

-- 6. The vote lock (BR2.3) ----------------------------------------------------------------------------------------

create or replace function private.poll_has_votes(p_poll_id uuid) returns boolean
  language sql stable
  set search_path = ''
  as $$ select exists (select 1 from public.poll_responses r where r.poll_id = p_poll_id); $$;

comment on function private.poll_has_votes(uuid) is
  'True once a poll has a response, which locks its sections, options, answer types, Required flags and Driver '
  'Verification (BR2.3). cast_poll_vote takes FOR SHARE on the poll row, so no vote lands mid-save.';

-- The poll's questions and options as one string: ids, answer types, Required, Max Length, each option's
-- Circuits layout and the order. Copied from 20261115120001_polls.sql with the three new parts.
create or replace function private.poll_structure(p_poll_id uuid) returns text
  language sql stable
  set search_path = ''
  as $$
  select coalesce(string_agg(s.id::text || ':' || s.answer_type || ':' || s.is_required::text || ':'
    || coalesce(s.text_max_length::text, '') || '[' || coalesce((
    select string_agg(o.id::text || '@' || coalesce(o.layout_id::text, ''), ',' order by o.position)
    from public.poll_options o where o.section_id = s.id
  ), '') || ']', ';' order by s.position), '')
  from public.poll_sections s
  where s.poll_id = p_poll_id;
$$;

-- The same string built from a payload whose is_required keys save_poll has filled in; a new section or
-- option (no id) never matches a stored one.
create or replace function private.poll_payload_structure(p_poll jsonb) returns text
  language sql immutable
  set search_path = ''
  as $$
  select coalesce(string_agg(lower(coalesce(nullif(s.value ->> 'id', ''), 'new')) || ':' || (s.value ->> 'answer_type')
    || ':' || coalesce((s.value ->> 'is_required')::boolean, true)::text || ':'
    || case when s.value ->> 'answer_type' = 'text' then coalesce(s.value ->> 'text_max_length', '') else '' end
    || '[' || coalesce((
      select string_agg(lower(coalesce(nullif(o.value ->> 'id', ''), 'new')) || '@'
                        || lower(coalesce(nullif(o.value ->> 'layout_id', ''), '')), ',' order by o.ordinality)
      from jsonb_array_elements(case when jsonb_typeof(s.value -> 'options') = 'array'
                                     then s.value -> 'options' else '[]'::jsonb end) with ordinality o
    ), '') || ']', ';' order by s.ordinality), '')
  from jsonb_array_elements(p_poll -> 'sections') with ordinality s;
$$;

-- 7. Validation and writes (BR1.1-BR1.6, BR2.1-BR2.3) -------------------------------------------------------------
-- Copied from 20261118120000_records_text_polls.sql; the changes are opens_at, driver_verification, the driver
-- answer type and is_required.

create or replace function private.poll_check_payload(p_poll_id uuid, p_poll jsonb, p_stored_closes_at timestamptz)
  returns void
  language plpgsql stable
  set search_path = ''
  as $$
declare
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_image constant text := '^' || p_poll_id::text || '/[A-Za-z0-9_-]+-[0-9]+\.(png|jpg|webp)$';
  v_sections jsonb;
  v_section jsonb;
  v_options jsonb;
  v_option jsonb;
  v_opens timestamptz;
  v_closes timestamptz;
  v_text text;
  v_field text;
  v_names text[];
  v_layouts uuid[];
  v_section_ids uuid[] := '{}';
  v_option_ids uuid[] := '{}';
  v_id uuid;
  v_min integer;
  v_max integer;
  v_is_text boolean;
  v_no_options boolean;
begin
  if p_poll is null or jsonb_typeof(p_poll) <> 'object' then
    raise exception 'invalid:poll:format' using errcode = 'P0001';
  end if;

  if char_length(private.poll_trim(p_poll ->> 'title')) not between 1 and 120 then
    raise exception 'invalid:title:length' using errcode = 'P0001';
  end if;
  if char_length(private.poll_trim(p_poll ->> 'description')) > 2000 then
    raise exception 'invalid:description:length' using errcode = 'P0001';
  end if;
  if coalesce(jsonb_typeof(p_poll -> 'is_schedule_vote'), 'null') not in ('boolean', 'null') then
    raise exception 'invalid:is_schedule_vote:format' using errcode = 'P0001';
  end if;
  if coalesce(jsonb_typeof(p_poll -> 'driver_verification'), 'null') not in ('boolean', 'null') then
    raise exception 'invalid:driver_verification:format' using errcode = 'P0001';
  end if;

  -- Either time may be blank on a draft; save_poll refuses a blank open time on a posted poll (BR1.1, BR1.2).
  if coalesce(p_poll ->> 'opens_at', '') <> '' then
    begin
      v_opens := (p_poll ->> 'opens_at')::timestamptz;
    exception when others then
      raise exception 'invalid:opens_at:format' using errcode = 'P0001';
    end;
  end if;

  if coalesce(p_poll ->> 'closes_at', '') <> '' then
    begin
      v_closes := (p_poll ->> 'closes_at')::timestamptz;
    exception when others then
      raise exception 'invalid:closes_at:format' using errcode = 'P0001';
    end;
    -- An unchanged closing date that has since passed is kept (BR2.4).
    if v_closes is distinct from p_stored_closes_at and v_closes <= now() then
      raise exception 'invalid:closes_at:past' using errcode = 'P0001';
    end if;
  end if;

  if v_opens is not null and v_closes is not null and v_closes <= v_opens then
    raise exception 'invalid:closes_at:before_open' using errcode = 'P0001';
  end if;

  -- The type is checked before the length: jsonb_array_length raises on a non-array, and OR does not
  -- promise to stop at the first true operand.
  v_sections := p_poll -> 'sections';
  if v_sections is null or jsonb_typeof(v_sections) <> 'array' then
    raise exception 'invalid:sections:count' using errcode = 'P0001';
  end if;
  if jsonb_array_length(v_sections) not between 1 and 20 then
    raise exception 'invalid:sections:count' using errcode = 'P0001';
  end if;

  for i in 0 .. jsonb_array_length(v_sections) - 1 loop
    v_section := v_sections -> i;
    v_field := 'section.' || (i + 1);
    if jsonb_typeof(v_section) <> 'object' then
      raise exception 'invalid:%:format', v_field using errcode = 'P0001';
    end if;
    if char_length(private.poll_trim(v_section ->> 'name')) not between 1 and 120 then
      raise exception 'invalid:%.name:length', v_field using errcode = 'P0001';
    end if;
    if coalesce(v_section ->> 'answer_type', '') not in ('single', 'multiple', 'stars', 'driver', 'text') then
      raise exception 'invalid:%.answer_type:value', v_field using errcode = 'P0001';
    end if;
    if coalesce(jsonb_typeof(v_section -> 'is_required'), 'null') not in ('boolean', 'null') then
      raise exception 'invalid:%.is_required:format', v_field using errcode = 'P0001';
    end if;
    v_is_text := v_section ->> 'answer_type' = 'text';
    v_no_options := v_section ->> 'answer_type' in ('text', 'driver');

    -- A Text question needs a whole number from 1 to 500; other types ignore the field (BR5.1). The shape
    -- is checked before the cast, because OR does not promise to stop at the first true operand.
    if v_is_text then
      v_text := v_section ->> 'text_max_length';
      if jsonb_typeof(v_section -> 'text_max_length') is distinct from 'number' or v_text !~ '^[0-9]{1,3}$' then
        raise exception 'invalid:%.text_max_length:range', v_field using errcode = 'P0001';
      end if;
      if v_text::integer not between 1 and 500 then
        raise exception 'invalid:%.text_max_length:range', v_field using errcode = 'P0001';
      end if;
    end if;

    v_text := nullif(v_section ->> 'id', '');
    if v_text is not null then
      if v_text !~ v_uuid then
        raise exception 'invalid:%.id:format', v_field using errcode = 'P0001';
      end if;
      v_id := v_text::uuid;
      if v_id = any (v_section_ids) then
        raise exception 'invalid:%.id:duplicate', v_field using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.poll_sections s where s.id = v_id and s.poll_id = p_poll_id) then
        raise exception 'invalid:%.id:foreign', v_field using errcode = 'P0001';
      end if;
      v_section_ids := v_section_ids || v_id;
    end if;

    -- Plain Text and Driver Select take no options (missing counts as none); the others keep their counts
    -- (BR2.2).
    v_options := v_section -> 'options';
    if v_no_options and v_options is null then
      v_options := '[]'::jsonb;
    end if;
    v_min := case when v_no_options then 0 when v_section ->> 'answer_type' = 'stars' then 1 else 2 end;
    v_max := case when v_no_options then 0 else 30 end;
    if v_options is null or jsonb_typeof(v_options) <> 'array' then
      raise exception 'invalid:%.options:count', v_field using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_options) not between v_min and v_max then
      raise exception 'invalid:%.options:count', v_field using errcode = 'P0001';
    end if;

    v_names := '{}';
    v_layouts := '{}';
    for j in 0 .. jsonb_array_length(v_options) - 1 loop
      v_option := v_options -> j;
      v_field := 'section.' || (i + 1) || '.option.' || (j + 1);
      if jsonb_typeof(v_option) <> 'object' then
        raise exception 'invalid:%:format', v_field using errcode = 'P0001';
      end if;
      v_text := private.poll_trim(v_option ->> 'name');
      if char_length(v_text) not between 1 and 120 then
        raise exception 'invalid:%.name:length', v_field using errcode = 'P0001';
      end if;
      if lower(v_text) = any (v_names) then
        raise exception 'invalid:%.name:duplicate', v_field using errcode = 'P0001';
      end if;
      v_names := v_names || lower(v_text);

      v_text := nullif(v_option ->> 'id', '');
      if v_text is not null then
        if v_text !~ v_uuid then
          raise exception 'invalid:%.id:format', v_field using errcode = 'P0001';
        end if;
        v_id := v_text::uuid;
        if v_id = any (v_option_ids) then
          raise exception 'invalid:%.id:duplicate', v_field using errcode = 'P0001';
        end if;
        if not exists (
          select 1 from public.poll_options o
          join public.poll_sections s on s.id = o.section_id
          where o.id = v_id and s.poll_id = p_poll_id
        ) then
          raise exception 'invalid:%.id:foreign', v_field using errcode = 'P0001';
        end if;
        v_option_ids := v_option_ids || v_id;
      end if;

      v_text := nullif(v_option ->> 'image_path', '');
      if v_text is not null and v_text !~ v_image then
        raise exception 'invalid:%.image:path', v_field using errcode = 'P0001';
      end if;

      -- A Circuits pick: an existing layout, once per question, with no uploaded image (BR6.3, BR6.4).
      v_text := nullif(v_option ->> 'layout_id', '');
      if v_text is not null then
        if v_text !~ v_uuid then
          raise exception 'invalid:%.layout:foreign', v_field using errcode = 'P0001';
        end if;
        v_id := v_text::uuid;
        if not exists (select 1 from public.circuit_layouts l where l.id = v_id) then
          raise exception 'invalid:%.layout:foreign', v_field using errcode = 'P0001';
        end if;
        if v_id = any (v_layouts) then
          raise exception 'invalid:%.layout:duplicate', v_field using errcode = 'P0001';
        end if;
        if nullif(v_option ->> 'image_path', '') is not null then
          raise exception 'invalid:%.layout:image', v_field using errcode = 'P0001';
        end if;
        v_layouts := v_layouts || v_id;
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.save_poll(p_poll_id uuid, p_expected_updated_at timestamptz, p_poll jsonb)
  returns text[]
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_poll public.polls%rowtype;
  v_payload jsonb;
  v_opens timestamptz;
  v_verification boolean;
  v_old_paths text[];
  v_sections jsonb;
  v_section jsonb;
  v_option jsonb;
  v_options jsonb;
  v_section_id uuid;
  v_option_id uuid;
  v_max_length integer;
  v_kept_sections uuid[] := '{}';
  v_kept_options uuid[] := '{}';
  v_description text;
  v_unused text[];
begin
  if not private.is_full_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  -- The row lock serialises saves, posts and votes on this poll.
  select * into v_poll from public.polls p where p.id = p_poll_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_poll.updated_at is distinct from p_expected_updated_at then
    raise exception 'stale' using errcode = 'P0001';
  end if;

  -- Keys the editor on main does not send keep their stored values: a missing open time keeps the stored
  -- one, or the save time when there is none, so a draft it saved can still be posted (BR1.2, BR1.5).
  v_payload := p_poll;
  if jsonb_typeof(p_poll) = 'object' then
    if not (p_poll ? 'opens_at') then
      v_payload := v_payload || jsonb_build_object('opens_at', coalesce(v_poll.opens_at, now()));
    end if;
    if coalesce(jsonb_typeof(p_poll -> 'driver_verification'), 'null') = 'null' then
      v_payload := v_payload || jsonb_build_object('driver_verification', v_poll.driver_verification);
    end if;
  end if;

  perform private.poll_check_payload(p_poll_id, v_payload, v_poll.closes_at);

  -- A section with no is_required keeps its stored flag, and a new one is Required (BR1.5).
  v_payload := jsonb_set(v_payload, '{sections}', (
    select jsonb_agg(
      case when coalesce(jsonb_typeof(s.value -> 'is_required'), 'null') = 'null'
           then s.value || jsonb_build_object('is_required', coalesce((
             select ps.is_required from public.poll_sections ps
             where ps.id = nullif(s.value ->> 'id', '')::uuid and ps.poll_id = p_poll_id), true))
           else s.value end
      order by s.ordinality)
    from jsonb_array_elements(v_payload -> 'sections') with ordinality s
  ));

  v_opens := nullif(v_payload ->> 'opens_at', '')::timestamptz;
  if v_poll.status = 'posted' and v_opens is null then
    raise exception 'invalid:opens_at:required' using errcode = 'P0001';
  end if;
  v_verification := (v_payload ->> 'driver_verification')::boolean;

  if private.poll_has_votes(p_poll_id)
     and (private.poll_structure(p_poll_id) <> private.poll_payload_structure(v_payload)
          or v_verification is distinct from v_poll.driver_verification) then
    raise exception 'locked_by_votes' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(o.image_path), '{}') into v_old_paths
  from public.poll_options o
  join public.poll_sections s on s.id = o.section_id
  where s.poll_id = p_poll_id and o.image_path is not null;

  -- The schedule-vote flag is retired and always saved off (BR1.6).
  v_description := nullif(private.poll_trim(v_payload ->> 'description'), '');
  update public.polls set
    title = private.poll_trim(v_payload ->> 'title'),
    description = v_description,
    opens_at = v_opens,
    closes_at = nullif(v_payload ->> 'closes_at', '')::timestamptz,
    driver_verification = v_verification,
    is_schedule_vote = false,
    updated_at = now()
  where id = p_poll_id;

  -- Positions follow the payload order (BR1.4); the deferred unique constraints allow swaps.
  v_sections := v_payload -> 'sections';
  for i in 0 .. jsonb_array_length(v_sections) - 1 loop
    v_section := v_sections -> i;
    v_section_id := nullif(v_section ->> 'id', '')::uuid;
    -- Stored only for Text, so the table's type check holds whatever else the payload carries.
    v_max_length := case when v_section ->> 'answer_type' = 'text'
                         then (v_section ->> 'text_max_length')::integer end;
    if v_section_id is null then
      insert into public.poll_sections (poll_id, name, answer_type, text_max_length, is_required, position)
      values (p_poll_id, private.poll_trim(v_section ->> 'name'), v_section ->> 'answer_type', v_max_length,
              (v_section ->> 'is_required')::boolean, i)
      returning id into v_section_id;
    else
      update public.poll_sections set
        name = private.poll_trim(v_section ->> 'name'),
        answer_type = v_section ->> 'answer_type',
        text_max_length = v_max_length,
        is_required = (v_section ->> 'is_required')::boolean,
        position = i
      where id = v_section_id and poll_id = p_poll_id;
    end if;
    v_kept_sections := v_kept_sections || v_section_id;

    v_options := coalesce(v_section -> 'options', '[]'::jsonb);
    for j in 0 .. jsonb_array_length(v_options) - 1 loop
      v_option := v_options -> j;
      v_option_id := nullif(v_option ->> 'id', '')::uuid;
      if v_option_id is null then
        insert into public.poll_options (section_id, name, image_path, layout_id, position)
        values (v_section_id, private.poll_trim(v_option ->> 'name'), nullif(v_option ->> 'image_path', ''),
                nullif(v_option ->> 'layout_id', '')::uuid, j)
        returning id into v_option_id;
      else
        update public.poll_options set
          section_id = v_section_id,
          name = private.poll_trim(v_option ->> 'name'),
          image_path = nullif(v_option ->> 'image_path', ''),
          layout_id = nullif(v_option ->> 'layout_id', '')::uuid,
          position = j
        where id = v_option_id;
      end if;
      v_kept_options := v_kept_options || v_option_id;
    end loop;
  end loop;

  delete from public.poll_options o
  using public.poll_sections s
  where s.id = o.section_id and s.poll_id = p_poll_id and o.id <> all (v_kept_options);
  delete from public.poll_sections s where s.poll_id = p_poll_id and s.id <> all (v_kept_sections);

  -- Files the poll no longer points at; the caller deletes them (BR4.2).
  select coalesce(array_agg(distinct p.path), '{}') into v_unused
  from unnest(v_old_paths) as p (path)
  where not exists (
    select 1 from public.poll_options o
    join public.poll_sections s on s.id = o.section_id
    where s.poll_id = p_poll_id and o.image_path = p.path
  );
  return v_unused;
end;
$$;

create or replace function public.set_poll_posted(p_poll_id uuid, p_posted boolean) returns void
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_poll public.polls%rowtype;
begin
  if not private.is_full_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  select * into v_poll from public.polls p where p.id = p_poll_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if coalesce(p_posted, false) then
    if v_poll.status = 'posted' then
      return;
    end if;
    if v_poll.closes_at is not null and v_poll.closes_at <= now() then
      raise exception 'closing_passed' using errcode = 'P0001';
    end if;
    -- A draft whose first save never landed has no sections, and a poll needs at least one (BR1.2).
    if not exists (select 1 from public.poll_sections s where s.poll_id = p_poll_id) then
      raise exception 'invalid:sections:count' using errcode = 'P0001';
    end if;
    -- A poll needs a Voting Open Time before it is posted (BR1.2). Every save fills one in, so only a draft
    -- last saved before this migration can reach Post without it.
    if v_poll.opens_at is null then
      raise exception 'invalid:opens_at:required' using errcode = 'P0001';
    end if;
    -- updated_at moves on Post and Unpost too, so an editor opened before either is refused as stale (BR5.5).
    update public.polls set
      status = 'posted',
      posted_at = now(),
      first_posted_at = coalesce(first_posted_at, now()),
      updated_at = now()
    where id = p_poll_id;
  else
    if v_poll.status = 'draft' then
      return;
    end if;
    update public.polls set status = 'draft', posted_at = null, updated_at = now() where id = p_poll_id;
  end if;
end;
$$;

create or replace function public.create_poll(p_title text) returns uuid
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_title text := private.poll_trim(p_title);
  v_id uuid;
begin
  if not private.is_full_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if char_length(v_title) not between 1 and 120 then
    raise exception 'invalid:title:length' using errcode = 'P0001';
  end if;
  -- New polls start with Driver Verification on (BR1.5).
  insert into public.polls (title, created_by, driver_verification)
  values (v_title, (select auth.uid()), true)
  returning id into v_id;
  return v_id;
end;
$$;

-- Copied from 20261115120001_polls.sql with the vote check: an unposted poll can still hold votes, and the
-- delete would cascade them away unseen.
create or replace function public.delete_poll(p_poll_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_status text;
begin
  if not private.is_full_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  select p.status into v_status from public.polls p where p.id = p_poll_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_status = 'posted' then
    raise exception 'posted_cannot_delete' using errcode = 'P0001';
  end if;
  if private.poll_has_votes(p_poll_id) then
    raise exception 'poll_has_votes' using errcode = 'P0001';
  end if;
  delete from public.polls where id = p_poll_id;
end;
$$;

comment on function public.delete_poll(uuid) is
  'Full admins: delete a draft poll with no votes, with its sections and options. The caller then clears its '
  'image folder.';

-- create or replace keeps the grants; restated so the file stands on its own.
revoke all on function private.poll_has_votes(uuid) from public, anon, authenticated;
revoke all on function private.poll_structure(uuid) from public, anon, authenticated;
revoke all on function private.poll_payload_structure(jsonb) from public, anon, authenticated;
revoke all on function private.poll_check_payload(uuid, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.save_poll(uuid, timestamptz, jsonb) from public, anon;
grant execute on function public.save_poll(uuid, timestamptz, jsonb) to authenticated;
revoke all on function public.set_poll_posted(uuid, boolean) from public, anon;
grant execute on function public.set_poll_posted(uuid, boolean) to authenticated;
revoke all on function public.create_poll(text) from public, anon;
grant execute on function public.create_poll(text) to authenticated;
revoke all on function public.delete_poll(uuid) from public, anon;
grant execute on function public.delete_poll(uuid) to authenticated;

-- 8. Voting (BR3.1-BR3.8, BR4.1-BR4.5, BR6.4) --------------------------------------------------------------------
-- answers is {<section id>: value}: Select One an option id; Select Many an array of option ids; Star Rating
-- {<option id>: 1-5}; Driver Select a driver id; Plain Text a string. Blank values are no answer.

create function public.cast_poll_vote(p_poll_id uuid, p_answers jsonb, p_driver_id uuid default null,
                                      p_voter_token text default null)
  returns jsonb
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_poll public.polls%rowtype;
  v_uid uuid := (select auth.uid());
  v_key text;
  v_account_driver uuid;
  v_existing public.poll_responses%rowtype;
  v_found boolean;
  v_other public.poll_responses%rowtype;
  v_driver uuid;
  v_source text;
  v_answers jsonb := coalesce(p_answers, '{}'::jsonb);
  v_section record;
  v_value jsonb;
  v_blank boolean;
  v_field text;
  v_rows jsonb := '[]'::jsonb;
  v_stored_driver uuid;
  v_text text;
  v_id uuid;
  v_total integer;
  v_distinct integer;
  v_matched integer;
  v_response_id uuid;
  v_constraint text;
  v_retry boolean := false;
begin
  -- anon can call this straight through the API, so refuse a huge body before scanning its keys (BR4.3).
  if octet_length(p_answers::text) > 65536 then
    raise exception 'answers_too_large' using errcode = 'P0001';
  end if;

  -- FOR SHARE: no vote lands while save_poll holds the row, and none after it changes the times (BR3.1).
  select * into v_poll from public.polls p where p.id = p_poll_id for share;
  if not found or v_poll.status <> 'posted' or v_poll.opens_at is null or v_poll.opens_at > now() then
    raise exception 'poll_not_open' using errcode = 'P0001';
  end if;
  if v_poll.closes_at is not null and v_poll.closes_at <= now() then
    raise exception 'poll_closed' using errcode = 'P0001';
  end if;

  -- Who is voting: an account, or a logged-out browser by the hash of its token (BR3.7).
  if v_uid is null then
    v_key := private.poll_voter_hash(p_voter_token);
    if v_key is null then
      raise exception 'voter_token_required' using errcode = 'P0001';
    end if;
  else
    select pr.driver_id into v_account_driver from public.profiles pr where pr.id = v_uid;
  end if;

  -- Two tabs of one voter run one after the other, and the second updates the first's response.
  perform pg_advisory_xact_lock(hashtextextended('poll_vote:' || p_poll_id::text || ':' || coalesce(v_uid::text, v_key), 0));

  -- A response deleted meanwhile by a claim replacement is simply not found (BR3.5).
  select * into v_existing from public.poll_responses r
  where r.poll_id = p_poll_id and (r.user_id = v_uid or r.voter_key_hash = v_key)
  for update;
  v_found := found;

  -- Whose vote it is (BR3.2, BR3.3, BR3.6, BR3.8).
  if v_found then
    v_driver := v_existing.driver_id;
    v_source := v_existing.driver_source;
  elsif v_poll.driver_verification then
    if v_account_driver is not null then
      v_driver := v_account_driver;
      v_source := 'account';
      select * into v_other from public.poll_responses r
      where r.poll_id = p_poll_id and r.driver_id = v_driver and r.verified
      for update;
      if found then
        if v_other.driver_source = 'claim' then
          delete from public.poll_responses r where r.id = v_other.id;
        else
          raise exception 'driver_already_voted' using errcode = 'P0001';
        end if;
      end if;
    else
      if p_driver_id is null then
        raise exception 'driver_required' using errcode = 'P0001';
      end if;
      if not private.poll_driver_verifiable(p_driver_id) then
        raise exception 'driver_invalid' using errcode = 'P0001';
      end if;
      if exists (select 1 from public.poll_responses r
                 where r.poll_id = p_poll_id and r.driver_id = p_driver_id and r.verified) then
        raise exception 'driver_already_voted' using errcode = 'P0001';
      end if;
      v_driver := p_driver_id;
      v_source := 'claim';
    end if;
  else
    v_driver := v_account_driver;
    v_source := case when v_account_driver is not null then 'account' end;
  end if;

  -- The answers (BR4.1-BR4.5).
  if jsonb_typeof(v_answers) <> 'object' then
    raise exception 'invalid:answers:format' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_object_keys(v_answers) k
    where not exists (select 1 from public.poll_sections s where s.poll_id = p_poll_id and s.id::text = k)
  ) then
    raise exception 'invalid:answers:section' using errcode = 'P0001';
  end if;

  for v_section in
    select s.id, s.answer_type, s.is_required, s.text_max_length,
           row_number() over (order by s.position) as n
    from public.poll_sections s
    where s.poll_id = p_poll_id
    order by s.position
  loop
    v_field := 'section.' || v_section.n;
    v_value := v_answers -> v_section.id::text;
    v_blank := v_value is null or case jsonb_typeof(v_value)
      when 'null' then true
      when 'string' then private.poll_trim(v_value #>> '{}') = ''
      when 'array' then jsonb_array_length(v_value) = 0
      when 'object' then v_value = '{}'::jsonb
      else false
    end;
    if v_blank then
      if v_section.is_required then
        raise exception 'missing:%', v_field using errcode = 'P0001';
      end if;
      continue;
    end if;

    if v_section.answer_type = 'single' then
      if jsonb_typeof(v_value) <> 'string' or not exists (
        select 1 from public.poll_options o where o.section_id = v_section.id and o.id::text = v_value #>> '{}'
      ) then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('section_id', v_section.id, 'option_id', v_value #>> '{}'));

    elsif v_section.answer_type = 'multiple' then
      if jsonb_typeof(v_value) <> 'array' then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      if jsonb_array_length(v_value) > 30 then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      select count(*), count(distinct e.value), count(o.id) into v_total, v_distinct, v_matched
      from jsonb_array_elements(v_value) e
      left join public.poll_options o
        on o.section_id = v_section.id
       and o.id::text = case when jsonb_typeof(e.value) = 'string' then e.value #>> '{}' end;
      if v_total <> v_distinct or v_total <> v_matched then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      v_rows := v_rows || (
        select jsonb_agg(jsonb_build_object('section_id', v_section.id, 'option_id', e.value #>> '{}'))
        from jsonb_array_elements(v_value) e
      );

    elsif v_section.answer_type = 'stars' then
      if jsonb_typeof(v_value) <> 'object' then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      if exists (
        select 1 from jsonb_each(v_value) e
        where not exists (select 1 from public.poll_options o where o.section_id = v_section.id and o.id::text = e.key)
           or jsonb_typeof(e.value) <> 'number'
           or (e.value #>> '{}') !~ '^[1-5]$'
      ) then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      -- A Required rating needs every option rated.
      if v_section.is_required and (select count(*) from jsonb_object_keys(v_value))
         < (select count(*) from public.poll_options o where o.section_id = v_section.id) then
        raise exception 'missing:%', v_field using errcode = 'P0001';
      end if;
      v_rows := v_rows || (
        select jsonb_agg(jsonb_build_object('section_id', v_section.id, 'option_id', e.key,
                                            'star_value', (e.value #>> '{}')::integer))
        from jsonb_each(v_value) e
      );

    elsif v_section.answer_type = 'driver' then
      if jsonb_typeof(v_value) <> 'string' or (v_value #>> '{}') !~ v_uuid then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      v_id := (v_value #>> '{}')::uuid;
      v_stored_driver := null;
      if v_found then
        select a.answer_driver_id into v_stored_driver
        from public.poll_answers a
        where a.response_id = v_existing.id and a.section_id = v_section.id;
      end if;
      -- An unchanged earlier answer stays valid even if the driver has since become inactive or hidden (BR4.5).
      if v_id is distinct from v_stored_driver and not private.poll_driver_selectable(v_id) then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('section_id', v_section.id, 'answer_driver_id', v_id));

    else
      if jsonb_typeof(v_value) <> 'string' then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      v_text := private.poll_trim(v_value #>> '{}');
      if char_length(v_text) > coalesce(v_section.text_max_length, 500) then
        raise exception 'invalid:%', v_field using errcode = 'P0001';
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('section_id', v_section.id, 'text_value', v_text));
    end if;
  end loop;

  -- Write: a returning voter's answers are replaced in full (BR4.4).
  if v_found then
    update public.poll_responses set updated_at = now() where id = v_existing.id;
    delete from public.poll_answers a where a.response_id = v_existing.id;
    v_response_id := v_existing.id;
  else
    begin
      insert into public.poll_responses (poll_id, user_id, voter_key_hash, driver_id, driver_source, verified)
      values (p_poll_id, v_uid, v_key, v_driver, v_source, v_poll.driver_verification)
      returning id into v_response_id;
    exception when unique_violation then
      -- Two picks of one driver at once: the loser gets the same refusal, never a raw error (BR3.4).
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'poll_responses_driver_key' then
        raise exception 'vote_conflict' using errcode = 'P0001';
      end if;
      if v_source is distinct from 'account' then
        raise exception 'driver_already_voted' using errcode = 'P0001';
      end if;
      v_retry := true;
    end;
    -- A claim of the account's driver committed after the check above: an account still replaces a claim
    -- (BR3.5), so remove it and insert once more. A second clash is another account of the driver.
    if v_retry then
      delete from public.poll_responses r
      where r.poll_id = p_poll_id and r.driver_id = v_driver and r.verified and r.driver_source = 'claim';
      begin
        insert into public.poll_responses (poll_id, user_id, voter_key_hash, driver_id, driver_source, verified)
        values (p_poll_id, v_uid, v_key, v_driver, v_source, v_poll.driver_verification)
        returning id into v_response_id;
      exception when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'poll_responses_driver_key' then
          raise exception 'driver_already_voted' using errcode = 'P0001';
        end if;
        raise exception 'vote_conflict' using errcode = 'P0001';
      end;
    end if;
  end if;

  insert into public.poll_answers (response_id, section_id, option_id, star_value, answer_driver_id, text_value)
  select v_response_id, (r ->> 'section_id')::uuid, (r ->> 'option_id')::uuid, (r ->> 'star_value')::integer,
         (r ->> 'answer_driver_id')::uuid, r ->> 'text_value'
  from jsonb_array_elements(v_rows) r;

  -- The poll-open notification is read for the voter and for every account of the response's driver (BR6.4).
  update public.notifications n set read_at = now()
  where n.kind = 7 and n.poll_id = p_poll_id and n.read_at is null
    and (n.user_id = v_uid
         or (v_driver is not null and n.user_id in (select pr.id from public.profiles pr where pr.driver_id = v_driver)));

  return jsonb_build_object('response_id', v_response_id);
end;
$$;

comment on function public.cast_poll_vote(uuid, jsonb, uuid, text) is
  'Records or replaces the caller''s response to an open poll in one transaction (BR3.1-BR4.5). Logged-out '
  'callers pass their browser token; only its hash is stored. Returns {response_id}.';

-- The caller's own response, by account or by token (BR5.3). Driver names come through drivers_shown, so a
-- hidden driver shows as Hidden Driver to anyone not privileged.
create function public.my_poll_response(p_poll_id uuid, p_voter_token text default null) returns jsonb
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
    'driver', (select jsonb_build_object('id', d.id, 'number', d.car_number, 'name', d.name)
               from public.drivers_shown d where d.id = v_response.driver_id),
    'answers', coalesce((
      select jsonb_object_agg(g.section_id::text, case g.answer_type
          when 'single' then to_jsonb(g.first_option)
          when 'multiple' then g.options
          when 'stars' then g.stars
          when 'driver' then (select jsonb_build_object('id', d.id, 'number', d.car_number, 'name', d.name)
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

comment on function public.my_poll_response(uuid, text) is
  'The caller''s own response to a posted poll, matched by account or by the hash of the token sent (BR5.3); '
  'null when there is none.';

-- The two driver lists: id, number and name only, and only while the poll is open (BR5.4).
create function public.poll_driver_choices(p_poll_id uuid, p_purpose text) returns jsonb
  language sql stable security definer
  set search_path = ''
  as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'number', d.car_number, 'name', d.name)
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

comment on function public.poll_driver_choices(uuid, text) is
  'select: active drivers for a Driver Select section; verify: non-AI drivers with no response yet, for "Which '
  'driver are you?". Hidden names are left out; empty unless the poll is open (BR5.4).';

-- The homepage card: the open poll closing soonest that the caller has not voted on (BR7.2).
create function public.poll_card(p_voter_token text default null) returns jsonb
  language sql stable security definer
  set search_path = ''
  as $$
  with me as (
    select (select auth.uid()) as uid,
           (select pr.driver_id from public.profiles pr where pr.id = (select auth.uid())) as driver_id,
           case when (select auth.uid()) is null then private.poll_voter_hash(p_voter_token) end as voter_key
  )
  select jsonb_build_object('id', p.id, 'title', p.title, 'description', p.description, 'closes_at', p.closes_at)
  from public.polls p
  cross join me
  where private.poll_is_open(p.status, p.opens_at, p.closes_at)
    and not exists (
      select 1 from public.poll_responses r
      where r.poll_id = p.id
        and (r.user_id = me.uid or r.driver_id = me.driver_id or r.voter_key_hash = me.voter_key)
    )
  order by p.closes_at nulls last, p.opens_at, p.id
  limit 1;
$$;

comment on function public.poll_card(text) is
  'The open poll closing soonest with no response from the caller''s account, driver or browser, as '
  '{id, title, description, closes_at}, or null (BR7.2).';

-- Results for full admins (BR5.2, BR5.5): totals per section and a page of responses, newest first, with
-- real driver names.
create function public.poll_results(p_poll_id uuid, p_offset integer default 0, p_limit integer default 25)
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
            select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'number', d.car_number, 'name', d.name,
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
          'driver', (select jsonb_build_object('id', d.id, 'number', d.car_number, 'name', d.name)
                     from public.drivers d where d.id = r.driver_id),
          'answers', (
            select coalesce(jsonb_object_agg(g.section_id::text, g.label), '{}'::jsonb)
            from (
              select a.section_id, string_agg(case
                  when a.text_value is not null then a.text_value
                  when a.answer_driver_id is not null then (
                    select coalesce('#' || d.car_number || ' ', '') || d.name from public.drivers d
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

comment on function public.poll_results(uuid, integer, integer) is
  'Full admins: a poll''s response count, per-section totals and one page of responses, newest first, with '
  'real driver names (BR5.2, BR5.5).';

revoke all on function public.cast_poll_vote(uuid, jsonb, uuid, text) from public;
grant execute on function public.cast_poll_vote(uuid, jsonb, uuid, text) to anon, authenticated;
revoke all on function public.my_poll_response(uuid, text) from public;
grant execute on function public.my_poll_response(uuid, text) to anon, authenticated;
revoke all on function public.poll_driver_choices(uuid, text) from public;
grant execute on function public.poll_driver_choices(uuid, text) to anon, authenticated;
revoke all on function public.poll_card(text) from public;
grant execute on function public.poll_card(text) to anon, authenticated;
revoke all on function public.poll_results(uuid, integer, integer) from public, anon;
grant execute on function public.poll_results(uuid, integer, integer) to authenticated;

-- 9. The poll-open notification (BR6.1-BR6.3) ----------------------------------------------------------------------

-- Kind 7 for every driver-linked account with no response to this poll, by the account or its driver. A vote
-- committing while this runs can be missed (its FOR SHARE does not block ours), leaving a row for someone who
-- just voted; the bell marks it read on the next open, as they are no longer pending, so the only effect is a
-- briefly stale unread count.
create function private.poll_notify_open(p_poll_id uuid) returns integer
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_count integer;
begin
  insert into public.notifications (user_id, kind, poll_id, dedupe_key)
  select pr.id, 7, p.id, '7:' || p.id
  from public.polls p
  join public.profiles pr on pr.driver_id is not null
  where p.id = p_poll_id
    and private.poll_is_open(p.status, p.opens_at, p.closes_at)
    and not exists (
      select 1 from public.poll_responses r
      where r.poll_id = p.id and (r.user_id = pr.id or r.driver_id = pr.driver_id)
    )
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The 15-minute job (NFR5): every open poll, each read FOR SHARE so an edit waits; also covers accounts linked
-- after it opened. Its first run after deploy notifies every linked driver of the polls already open, which is
-- intended: nobody could vote on them before this change.
create function public.notify_open_polls() returns integer
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_poll uuid;
  v_total integer := 0;
begin
  for v_poll in
    select p.id from public.polls p
    where private.poll_is_open(p.status, p.opens_at, p.closes_at)
    order by p.id
    for share
  loop
    v_total := v_total + private.poll_notify_open(v_poll);
  end loop;
  return v_total;
end;
$$;

comment on function public.notify_open_polls() is
  'service_role: creates the missing kind 7 notifications for every open poll; returns the rows created (BR6.1).';

-- A save or post that leaves a poll open notifies at once; unposting (open or closed) or moving the open time
-- into the future removes the unread rows (BR6.1, BR6.2). A failure is a warning and never blocks the write.
create function private.notify_poll_open() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
begin
  if tg_op = 'UPDATE' and old.status = 'posted'
     and (new.status <> 'posted' or new.opens_at is null or new.opens_at > now()) then
    begin
      delete from public.notifications n where n.poll_id = new.id and n.kind = 7 and n.read_at is null;
    exception when others then
      raise warning 'poll-open notifications for poll % were not removed: %', new.id, sqlerrm;
    end;
  end if;
  if private.poll_is_open(new.status, new.opens_at, new.closes_at)
     and (tg_op = 'INSERT' or not private.poll_is_open(old.status, old.opens_at, old.closes_at)) then
    begin
      perform private.poll_notify_open(new.id);
    exception when others then
      raise warning 'poll-open notifications for poll % were not created: %', new.id, sqlerrm;
    end;
  end if;
  return null;
end;
$$;

revoke all on function private.poll_notify_open(uuid) from public, anon, authenticated, service_role;
revoke all on function private.notify_poll_open() from public, anon, authenticated, service_role;
revoke all on function public.notify_open_polls() from public, anon, authenticated;
grant execute on function public.notify_open_polls() to service_role;

create trigger polls_open_notify
  after insert or update on public.polls
  for each row execute function private.notify_poll_open();

-- Opening the bell (BR6.3): pending kind 7 rows (the poll is open and neither the caller nor their driver has
-- voted) come first and stay unread; then the newest others, 50 in all, and only those are marked read. Copied
-- from 20261115120002_notifications.sql with the pending rows and poll_title added.
create or replace function public.open_my_notifications() returns jsonb
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_uid uuid := (select auth.uid());
  v_driver uuid := (select pr.driver_id from public.profiles pr where pr.id = (select auth.uid()));
  v_items jsonb;
begin
  with pending as (
    select n.id
    from public.notifications n
    join public.polls p on p.id = n.poll_id
    where n.user_id = v_uid and n.read_at is null and n.kind = 7
      and private.poll_is_open(p.status, p.opens_at, p.closes_at)
      and not exists (
        select 1 from public.poll_responses r
        where r.poll_id = p.id and (r.user_id = v_uid or r.driver_id = v_driver)
      )
  ),
  shown as (
    select n.id, n.kind, n.created_at, n.read_at is null as was_unread, n.subsession_id, n.appeal_id, n.poll_id,
           exists (select 1 from pending pe where pe.id = n.id) as is_pending
    from public.notifications n
    where n.user_id = v_uid
    order by is_pending desc, n.created_at desc, n.kind, n.id
    limit 50
  ),
  marked as (
    update public.notifications n
       set read_at = now()
     where n.user_id = v_uid
       and n.read_at is null
       and n.id in (select s.id from shown s where not s.is_pending)
    returning n.id
  )
  select coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'kind', s.kind,
               'created_at', s.created_at,
               'was_unread', s.was_unread,
               'subsession_id', s.subsession_id,
               'season_label', coalesce(se.name, cr.season_label),
               'round_number', cr.round_number,
               'track_name', cr.track_name,
               'penalty_id', a.penalty_id,
               'poll_id', s.poll_id,
               'poll_title', po.title)
             order by s.is_pending desc, s.created_at desc, s.kind, s.id)
      from shown s
      left join public.curated_rounds cr on cr.subsession_id = s.subsession_id
      left join public.seasons se on se.id = cr.season_id
      left join public.incident_appeals a on a.id = s.appeal_id
      left join public.polls po on po.id = s.poll_id
    ), '[]'::jsonb)
  into v_items;

  return jsonb_build_object(
    'items', v_items,
    'unread_left', (
      select count(*)::integer
      from public.notifications n
      where n.user_id = v_uid and n.read_at is null
    )
  );
end;
$$;

comment on function public.open_my_notifications() is
  'Lists the caller''s pending poll-open notifications first (left unread), then the newest others, 50 in all, '
  'marking those read in one statement, then counts the unread left (BR6.3). Returns {items, unread_left}.';

revoke all on function public.open_my_notifications() from public, anon;
grant execute on function public.open_my_notifications() to authenticated;
