-- Give four drivers their leading zeroes back (intent 261228-driver-profile-redesign; FR5.2, BR5.3).
--
-- What was wrong: the site stored driver numbers as whole numbers only, so 04 became 4. Since migration
-- 20261231120000_driver_number_text it also keeps the number as typed, but every existing row was given its plain
-- number. These are the drivers and seasons the owner named, with every season number the four of them have:
--   - Logan McKinzie: 4 to 04 now; 1 to 01 in ATC7, ATC10 and ATC12;
--   - John Daniels:   2 to 02 now;
--   - Jielin Kuo:     0 to 00 now;
--   - Jake Achée:     0 to 00 in ATC3, ATC4 and ATC13 (no number now).
--
-- Only the text changes: 4 and 04 are one number, so nobody's number, clash or sort order moves. Spotter Guide
-- pictures of a car whose number changes form are drawn again on the next run. In the SQL editor there is no
-- signed-in user, so the three current drivers' "updated by" becomes empty.
--
-- Safe to re-run: a row changes only while it still shows the plain number expected, so a second run changes
-- nothing and a number changed since is left alone. Run it after the migration is live, with the owner's OK.
-- Apply by hand (README.md); CI never runs it. The last query lists all nine rows: check each shows `wanted`.

begin;

-- 1. The current numbers ---------------------------------------------------------------------------------
update public.drivers d
set car_number_text = f.wanted
from (values
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 4, '04'), -- Logan McKinzie
  ('7d8fb73c-1db0-4ff8-9f17-b0a6d083a6bf'::uuid, 2, '02'), -- John Daniels
  ('e37c3e4c-0665-4200-9892-eaf8354c7f50'::uuid, 0, '00')  -- Jielin Kuo
) as f (driver_id, expected, wanted)
where d.id = f.driver_id
  and d.car_number = f.expected
  and d.car_number_text = f.expected::text;

-- 2. The season numbers ----------------------------------------------------------------------------------
update public.driver_season_car_numbers n
set car_number_text = f.wanted
from (values
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'ATC7', 1, '01'),  -- Logan McKinzie
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'ATC10', 1, '01'),
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'ATC12', 1, '01'),
  ('e1c08427-39db-4da1-9328-ff96f9b78d51'::uuid, 'ATC3', 0, '00'),  -- Jake Achée
  ('e1c08427-39db-4da1-9328-ff96f9b78d51'::uuid, 'ATC4', 0, '00'),
  ('e1c08427-39db-4da1-9328-ff96f9b78d51'::uuid, 'ATC13', 0, '00')
) as f (driver_id, season_name, expected, wanted)
join public.seasons s on s.name = f.season_name
where n.driver_id = f.driver_id
  and n.season_id = s.id
  and n.car_number = f.expected
  and n.car_number_text = f.expected::text;

commit;

-- 3. The result: `shown` equals `wanted` on every row, unless the number was changed since -------------------
select f.driver, f.season, f.wanted,
  case when f.season = 'now' then d.car_number_text else n.car_number_text end as shown
from (values
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'Logan McKinzie', 'now', '04'),
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'Logan McKinzie', 'ATC7', '01'),
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'Logan McKinzie', 'ATC10', '01'),
  ('e9e0cec6-1910-4274-883e-b55e68794a6b'::uuid, 'Logan McKinzie', 'ATC12', '01'),
  ('7d8fb73c-1db0-4ff8-9f17-b0a6d083a6bf'::uuid, 'John Daniels', 'now', '02'),
  ('e37c3e4c-0665-4200-9892-eaf8354c7f50'::uuid, 'Jielin Kuo', 'now', '00'),
  ('e1c08427-39db-4da1-9328-ff96f9b78d51'::uuid, 'Jake Achée', 'ATC3', '00'),
  ('e1c08427-39db-4da1-9328-ff96f9b78d51'::uuid, 'Jake Achée', 'ATC4', '00'),
  ('e1c08427-39db-4da1-9328-ff96f9b78d51'::uuid, 'Jake Achée', 'ATC13', '00')
) as f (driver_id, driver, season, wanted)
left join public.drivers d on d.id = f.driver_id
left join public.seasons s on s.name = f.season
left join public.driver_season_car_numbers n on n.driver_id = f.driver_id and n.season_id = s.id
order by f.driver, f.season;
