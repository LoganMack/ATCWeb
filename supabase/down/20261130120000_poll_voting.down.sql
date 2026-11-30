-- Undoes 20261130120000_poll_voting.sql: drops the polls_open_notify trigger, the voting, card, results and
-- notification functions, poll_responses and poll_answers and the helpers; restores open_my_notifications,
-- private.poll_has_votes, poll_structure, poll_payload_structure, poll_check_payload, save_poll,
-- set_poll_posted, create_poll, delete_poll and the three poll read policies as they were before; restores the
-- notifications kind and refs checks and the four-type answer check; drops polls.opens_at,
-- polls.driver_verification and poll_sections.is_required with their check and grant.
--
-- It refuses to run while any vote, Driver Select section or kind 7 notification exists, because dropping them
-- would silently lose people's votes and questions: delete those polls' votes (and change or delete the
-- Driver Select sections) first. Revert the site code first, so nothing calls the dropped functions. Once
-- members have voted, deleting their votes to undo this is not acceptable, so the change is fix-forward only.

do $$
declare
  v_votes integer := (select count(*) from public.poll_responses);
  v_driver integer := (select count(*) from public.poll_sections where answer_type = 'driver');
  v_kind7 integer := (select count(*) from public.notifications where kind = 7);
begin
  if v_votes > 0 or v_driver > 0 or v_kind7 > 0 then
    raise exception 'Refusing to undo 20261130120000_poll_voting: remove % vote(s), % Driver Select section(s) and % poll-open notification(s) first',
      v_votes, v_driver, v_kind7;
  end if;
end $$;

-- 1. Notifications --------------------------------------------------------------------------------------------

drop trigger polls_open_notify on public.polls;
drop function private.notify_poll_open();
drop function public.notify_open_polls();
drop function private.poll_notify_open(uuid);

create or replace function public.open_my_notifications() returns jsonb
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_items jsonb;
begin
  with shown as (
    select n.id, n.kind, n.created_at, n.read_at is null as was_unread, n.subsession_id, n.appeal_id, n.poll_id
    from public.notifications n
    where n.user_id = (select auth.uid())
    order by n.created_at desc, n.kind, n.id
    limit 50
  ),
  marked as (
    update public.notifications n
       set read_at = now()
     where n.user_id = (select auth.uid())
       and n.read_at is null
       and n.id in (select s.id from shown s)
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
               'poll_id', s.poll_id)
             order by s.created_at desc, s.kind, s.id)
      from shown s
      left join public.curated_rounds cr on cr.subsession_id = s.subsession_id
      left join public.seasons se on se.id = cr.season_id
      left join public.incident_appeals a on a.id = s.appeal_id
    ), '[]'::jsonb)
  into v_items;

  return jsonb_build_object(
    'items', v_items,
    'unread_left', (
      select count(*)::integer
      from public.notifications n
      where n.user_id = (select auth.uid()) and n.read_at is null
    )
  );
end;
$$;

comment on function public.open_my_notifications() is
  'Lists the caller''s 50 newest notifications and marks those read in one statement, then counts the unread '
  'left (U3, BR2.1). Returns {items, unread_left}; no driver names (BR5.2).';

-- 2. Voting functions -----------------------------------------------------------------------------------------

drop function public.poll_results(uuid, integer, integer);
drop function public.poll_card(text);
drop function public.poll_driver_choices(uuid, text);
drop function public.my_poll_response(uuid, text);
drop function public.cast_poll_vote(uuid, jsonb, uuid, text);

-- 3. Poll functions as 20261115120001_polls.sql and 20261118120000_records_text_polls.sql wrote them ----------

create or replace function private.poll_has_votes(p_poll_id uuid) returns boolean
  language sql stable
  set search_path = ''
  as $$ select false; $$;

comment on function private.poll_has_votes(uuid) is
  'True once a poll has votes, which locks its sections, options and answer types (BR5.3). Always false until '
  'the voting PR replaces this body; casting a vote must take FOR SHARE on the poll row.';

create or replace function private.poll_structure(p_poll_id uuid) returns text
  language sql stable
  set search_path = ''
  as $$
  select coalesce(string_agg(s.id::text || ':' || s.answer_type || '[' || coalesce((
    select string_agg(o.id::text, ',' order by o.position) from public.poll_options o where o.section_id = s.id
  ), '') || ']', ';' order by s.position), '')
  from public.poll_sections s
  where s.poll_id = p_poll_id;
$$;

create or replace function private.poll_payload_structure(p_poll jsonb) returns text
  language sql immutable
  set search_path = ''
  as $$
  select coalesce(string_agg(coalesce(nullif(s.value ->> 'id', ''), 'new') || ':' || (s.value ->> 'answer_type')
    || '[' || coalesce((
      select string_agg(coalesce(nullif(o.value ->> 'id', ''), 'new'), ',' order by o.ordinality)
      from jsonb_array_elements(s.value -> 'options') with ordinality o
    ), '') || ']', ';' order by s.ordinality), '')
  from jsonb_array_elements(p_poll -> 'sections') with ordinality s;
$$;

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
    if coalesce(v_section ->> 'answer_type', '') not in ('single', 'multiple', 'stars', 'text') then
      raise exception 'invalid:%.answer_type:value', v_field using errcode = 'P0001';
    end if;
    v_is_text := v_section ->> 'answer_type' = 'text';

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

    -- A Text question takes no options (missing counts as none); the others keep their counts (BR5.2).
    v_options := v_section -> 'options';
    if v_is_text and v_options is null then
      v_options := '[]'::jsonb;
    end if;
    v_min := case v_section ->> 'answer_type' when 'text' then 0 when 'stars' then 1 else 2 end;
    v_max := case when v_is_text then 0 else 30 end;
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

  -- The row lock serialises saves, posts and (later) votes on this poll.
  select * into v_poll from public.polls p where p.id = p_poll_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_poll.updated_at is distinct from p_expected_updated_at then
    raise exception 'stale' using errcode = 'P0001';
  end if;

  perform private.poll_check_payload(p_poll_id, p_poll, v_poll.closes_at);

  if private.poll_has_votes(p_poll_id)
     and private.poll_structure(p_poll_id) <> private.poll_payload_structure(p_poll) then
    raise exception 'locked_by_votes' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(o.image_path), '{}') into v_old_paths
  from public.poll_options o
  join public.poll_sections s on s.id = o.section_id
  where s.poll_id = p_poll_id and o.image_path is not null;

  v_description := nullif(private.poll_trim(p_poll ->> 'description'), '');
  update public.polls set
    title = private.poll_trim(p_poll ->> 'title'),
    description = v_description,
    closes_at = nullif(p_poll ->> 'closes_at', '')::timestamptz,
    is_schedule_vote = coalesce((p_poll ->> 'is_schedule_vote')::boolean, false),
    updated_at = now()
  where id = p_poll_id;

  -- Positions follow the payload order (BR1.4); the deferred unique constraints allow swaps.
  v_sections := p_poll -> 'sections';
  for i in 0 .. jsonb_array_length(v_sections) - 1 loop
    v_section := v_sections -> i;
    v_section_id := nullif(v_section ->> 'id', '')::uuid;
    -- Stored only for Text, so the table's type check holds whatever else the payload carries.
    v_max_length := case when v_section ->> 'answer_type' = 'text'
                         then (v_section ->> 'text_max_length')::integer end;
    if v_section_id is null then
      insert into public.poll_sections (poll_id, name, answer_type, text_max_length, position)
      values (p_poll_id, private.poll_trim(v_section ->> 'name'), v_section ->> 'answer_type', v_max_length, i)
      returning id into v_section_id;
    else
      update public.poll_sections set
        name = private.poll_trim(v_section ->> 'name'),
        answer_type = v_section ->> 'answer_type',
        text_max_length = v_max_length,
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
  insert into public.polls (title, created_by) values (v_title, (select auth.uid())) returning id into v_id;
  return v_id;
end;
$$;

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
  delete from public.polls where id = p_poll_id;
end;
$$;

comment on function public.delete_poll(uuid) is
  'Full admins: delete a draft poll with its sections and options. The caller then clears its image folder.';

-- 4. Read policies ----------------------------------------------------------------------------------------------

alter policy polls_select on public.polls
  using (status = 'posted' or (select private.is_full_admin()));

alter policy poll_sections_select on public.poll_sections
  using (
    exists (
      select 1 from public.polls p
      where p.id = poll_sections.poll_id and (p.status = 'posted' or (select private.is_full_admin()))
    )
  );

alter policy poll_options_select on public.poll_options
  using (
    exists (
      select 1
      from public.poll_sections s
      join public.polls p on p.id = s.poll_id
      where s.id = poll_options.section_id and (p.status = 'posted' or (select private.is_full_admin()))
    )
  );

-- 5. Tables and helpers -----------------------------------------------------------------------------------------

drop table public.poll_answers;
drop table public.poll_responses;

drop function private.poll_driver_verifiable(uuid);
drop function private.poll_driver_selectable(uuid);
drop function private.driver_name_hidden(uuid);
drop function private.poll_voter_hash(text);
drop function private.poll_is_open(text, timestamptz, timestamptz);

-- 6. Checks and columns ---------------------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_refs_check;
alter table public.notifications add constraint notifications_refs_check check (
  (kind between 1 and 4 and subsession_id is not null and appeal_id is null and poll_id is null)
  or (kind = 5 and subsession_id is not null and appeal_id is not null and poll_id is null)
  or (kind = 6 and subsession_id is null and appeal_id is null and poll_id is not null)
);
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind between 1 and 6);

alter table public.poll_sections drop constraint poll_sections_answer_type_check;
alter table public.poll_sections
  add constraint poll_sections_answer_type_check check (answer_type in ('single', 'multiple', 'stars', 'text'));
alter table public.poll_sections drop column is_required;

alter table public.polls drop constraint polls_closes_after_opens_check;
revoke select (opens_at, driver_verification) on table public.polls from anon, authenticated;
alter table public.polls drop column driver_verification;
alter table public.polls drop column opens_at;
