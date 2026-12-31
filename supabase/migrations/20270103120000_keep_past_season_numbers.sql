-- A driver's past seasons keep their number when the current number changes.
--
-- What: private.keep_past_season_numbers(), after an update of a driver's number. Every season the driver raced that
-- has no number saved in driver_season_car_numbers gets the number they had until now. The current season is left
-- out: without a saved number it goes on following the current one.
--
-- Why: a season with nothing saved shows the driver's current number, so changing that number also changed every past
-- season they had raced with the old one. In the database because a number changes in several places: the driver
-- editor, an approved sign-up, and the takeover of an Inactive driver's number, which empties theirs.
--
-- Who raced and which season is current are as the site reads them (getDriverParticipatedSeasonIds, currentSeason): a
-- scored result in a round that is not exhibition or test; the championship season marked current, else the newest.
-- A number can be saved once per season. When someone who did not race that season holds it, their row means nothing
-- (the site ignores it) and makes way; when someone who did race holds it, theirs stays and nothing is saved here.
--
-- Expand only: no table or column changes. Undo with supabase/down/20270103120000_keep_past_season_numbers.down.sql.

create function private.keep_past_season_numbers() returns trigger
  language plpgsql security definer
  set search_path = ''
  as $$
declare
  v_current uuid;
  v_seasons uuid[];
begin
  select s.id into v_current
  from public.seasons s
  where s.name ~* '^\s*ATC[0-9]+\s*$'
  order by s.is_current desc, s.number desc
  limit 1;

  select array_agg(distinct r.season_id) into v_seasons
  from public.race_score_results r
  where r.driver_id = new.id
    and r.season_id is distinct from v_current
    and not exists (
      select 1 from public.round_overrides o
      where o.subsession_id = r.subsession_id and (o.is_exhibition or o.is_test)
    )
    and not exists (
      select 1 from public.driver_season_car_numbers n
      where n.driver_id = new.id and n.season_id = r.season_id
    );
  if v_seasons is null then
    return null;
  end if;

  delete from public.driver_season_car_numbers n
  where n.season_id = any (v_seasons)
    and n.car_number = old.car_number
    and not exists (
      select 1 from public.race_score_results r
      where r.driver_id = n.driver_id and r.season_id = n.season_id
        and not exists (
          select 1 from public.round_overrides o
          where o.subsession_id = r.subsession_id and (o.is_exhibition or o.is_test)
        )
    );

  insert into public.driver_season_car_numbers (driver_id, season_id, car_number, car_number_text)
  select new.id, s.id, old.car_number, old.car_number_text
  from public.seasons s
  where s.id = any (v_seasons)
  on conflict do nothing;
  return null;
end;
$$;

comment on function private.keep_past_season_numbers() is
  'Saves a driver''s old number for the past seasons they raced with it, when their current number changes.';

revoke all on function private.keep_past_season_numbers() from public, anon, authenticated, service_role;

create trigger drivers_keep_past_season_numbers
  after update on public.drivers
  for each row when (
    old.car_number is not null
    and (old.car_number is distinct from new.car_number or old.car_number_text is distinct from new.car_number_text)
  )
  execute function private.keep_past_season_numbers();
