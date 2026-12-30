-- Fill in the layout of 31 past rounds that had none, at circuits with more than one layout.
--
-- What was wrong: curated_rounds.layout was empty, so the site could not tell which layout the round used.
-- Its laps counted toward no layout in profile splits, best laps and track records.
--
-- Why these layouts are right (approved by the owner on 2026-12-30):
--   - 26 rounds take the layout on their own calendar event: Road Atlanta (15), Mid-Ohio (10), Mexico City (1).
--   - 5 rounds have no layout on the calendar and take the only listed layout that fits their best lap,
--     compared with other rounds at the circuit: Road Atlanta 2025-12-29 (1:27.6), Monza LCC1 (2:12.0),
--     Tsukuba ATC4 Off-Season (0:42.0), VIR LCC1 (2:07.1) and VIR 2023-09-11 (2:40.4).
--
-- Safe to re-run: it only fills a layout that is still empty. Changing a layout rescores nothing and sends no
-- notification. Apply by hand (README.md); CI never runs it.

update public.curated_rounds r
   set layout = v.layout
  from (values
    -- Road Atlanta
    (37985941, 'Full Course'), -- ATC1
    (39436429, 'Full Course'), -- ATC2
    (43010908, 'Full Course'), -- ATC3
    (45630832, 'Full Course'), -- ATC4
    (51490178, 'Full Course'), -- ATC5
    (59889496, 'Full Course'), -- ATC6
    (61274620, 'Full Course'), -- ATC7, no lap times
    (61274977, 'Full Course'), -- ATC7
    (62673159, 'Full Course'), -- ATC8
    (64195274, 'Full Course'), -- ATC9
    (68772068, 'Full Course'), -- ATC11
    (71900529, 'Full Course'), -- ATC12
    (76756310, 'Full Course'), -- ATC14
    (82293224, 'Full Course'), -- ATC16, 2025-12-29 (from the lap time)
    (82491509, 'Full Course'), -- ATC16, no lap times
    (82494956, 'Full Course'), -- ATC16
    -- Mid-Ohio
    (45258302, 'Full Course'), -- ATC4
    (51252151, 'Full Course'), -- ATC5
    (59738718, 'Full Course'), -- ATC6
    (60875882, 'Full Course'), -- ATC7
    (63184292, 'Full Course'), -- ATC8
    (66435194, 'Full Course'), -- ATC10
    (69272200, 'Full Course'), -- ATC11
    (74271017, 'Full Course'), -- ATC13
    (79848775, 'Full Course'), -- ATC15
    (86192395, 'Full Course'), -- ATC17
    -- Others
    (83608710, 'Grand Prix'), -- Mexico City, ATC16
    (60727174, 'Grand Prix'), -- Monza, LCC1 (from the lap time)
    (46701179, '2000 Short'), -- Tsukuba, ATC4 Off-Season Fun Series (from the lap time)
    (60857383, 'Full Course'), -- VIR, LCC1 (from the lap time)
    (63653651, 'Grand Course') -- VIR, 2023-09-11, not linked to a season (from the lap time)
  ) as v (subsession_id, layout)
 where r.subsession_id = v.subsession_id
   and nullif(btrim(r.layout), '') is null
returning r.subsession_id, r.track_name, r.season_label, r.layout;
