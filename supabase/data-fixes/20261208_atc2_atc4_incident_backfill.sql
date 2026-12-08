-- Backfill ATC2, ATC3 and ATC4's steward incident reviews (June 2021 to June 2022) from the league's
-- old Discord posts, the same way as 20261208_atc1_incident_backfill.sql.
--
-- Rows: one per penalised driver with the post's own time penalty, or one driverless row for an
-- incident with no penalty; every row lists the drivers involved. Penalty points are the ones the post
-- states; where it states none, Tier 3/4/5 = 1, Tier 2 = 2, Tier 1 = 3 (owner, 2026-12-08). Warnings
-- are stored as warnings; the ATC4 Laguna blue flag infraction is 1 point with no time.
-- Appeals the posts record (ATC3 Hockenheim, ATC4 Daytona Heat 2) are stored as appealed penalties
-- whose appeal removed the penalty. The ATC4 Road America incident happened in qualifying.
-- Names matched by the owner: Slug = Robert Abrams, Bot14 = Logan McKinzie, Bryan V = Bryan Curran,
-- David B. at ATC4 Lime Rock = David Brenner, Steve M. at ATC3 Lime Rock = Steve McLean.
-- Untitled posts: ATC3 10/29 = Brands Hatch, 11/29 = Oulton Park, 12/3 = Silverstone; ATC4 5/10 =
-- Brands Hatch. Heats and features are races 1, 2 and 3.
--
-- The scoring and round stats triggers re-score each round on insert, so time penalties can move
-- finishing positions and standings.
--
-- Safe to re-run: it stops without changes if any ATC2, ATC3 or ATC4 round already has a penalty row,
-- and it stops if a name matches no driver or a driver did not race that round.

begin;

do $$
begin
  if exists (
    select 1 from public.penalties p
    join public.curated_rounds cr on cr.subsession_id = p.subsession_id
    join public.seasons s on s.id = cr.season_id
    where s.name in ('ATC2', 'ATC3', 'ATC4')
  ) then
    raise exception 'ATC2-ATC4 already have penalty rows; this backfill has been applied';
  end if;
end $$;

create temp table _inc (
  ss bigint, race int, sess text, n int, lap int, turn text, descr text, involved text[]
) on commit drop;

create temp table _pen (
  ss bigint, n int, driver text, secs numeric, pp int,
  warn boolean default false, appeal text, a_secs numeric, a_pp int, blue boolean default false
) on commit drop;

insert into _inc values
-- ATC2 Tsukuba Circuit, 2021-05-31
(39040535, 1, 'race', 1, 1, '8', $t$Bryan V gets loose on the brakes going into the turn and tags Spencer C's LR wheel, causing him to spin into the tire barrier outside.$t$, array['Bryan Curran','Spencer Cockayne']),
(39040535, 1, 'race', 2, 3, '9', $t$Bryan V catches the grass on the exit of the turn and spins into the track, catching Nathan's LR. Nathan spins and ends up reversing across the finish line. Nathan turns the car around, and tows.$t$, array['Bryan Curran','Nathan Brumby']),
(39040535, 1, 'race', 3, 5, '1', $t$Bot tries to take a sweeping line going into turn one, and Francois gets on his bumper on the inside, right at the last minute. Bot cuts down to the apex and is spun by Francois.$t$, array['Logan McKinzie','Francois Shink']),
(39040535, 1, 'race', 4, 35, '7', $t$Corbin catches the dirt on the exit of the turn and spins. His car ends up backwards and the next 3 cars passing have to avoid him. He then tows.$t$, array['Corbin Gardner']),
(39040535, 1, 'race', 5, 57, '9', $t$Agust has a blue flag headed into the last turn with Jonathan close behind. He attempts to take the outside line letting Jonathan by inside, but takes the car a bit too far inside and squeezes Jonathan down. Jonathan catches Agust's RR wheel and spins him.$t$, array['Agust Blondal','Jonathan Strahl']),

-- ATC2 Oran Park Raceway, 2021-06-07
(39143956, 1, 'race', 1, 7, '1-2', $t$Aaron L goes too deep on the brakes going into the T1-2 complex. He catches the dirt on the outside and his car spins, he ends up on the outside of the turn exit backwards, and Jonathan S has no choice but to hit him. Jonathan tows to the pits.$t$, array['Aaron La','Jonathan Strahl']),
(39143956, 2, 'race', 2, 1, '1-2', $t$Bot gets a great start and is ahead of Slug going into T1-2. Slug tries to turn into the corner and impacts Bot's right rear; Slug's car is forced off track. Further back Jon gets a wide entry two wide coming out of T1 and catches Francois' rear bumper; the two spin. Wiley C, Corey D and Jerome B are headed into T1 3 wide. Wiley's line gets squeezed and he can't back out due to Bryan right behind him. Wiley hits Corey's car and spins him into the runoff, then impacts Jerome and sends him into the grass. Further back JB catches the dirt and spins into Gergo's rear bumper. Everyone continues racing except Wiley, who has to tow.$t$, array['Logan McKinzie','Robert Abrams','Jon Lauzon','Francois Shink','Wiley Cox','Corey A Davis','Jérôme Bajulaz','Bryan Curran','J.B. DeJeu','Gergo Toth']),
(39143956, 2, 'race', 3, 2, '1-2', $t$Mark D takes too much of the entry curb of T1 and has to take a slow line to the outside due to Francois on his inside. As Mark is making the turn to exit turn 2, he is unexpectedly hit by Bryan V. Bryan pushes Mark's car through the grass a bit until Mark pulls off to tow.$t$, array['Mark Darnell','Bryan Curran']),
(39143956, 2, 'race', 4, 10, '1-2', $t$Casey G goes too deep on the brakes into T1 and catches the dirt on the outside. His car slides sideways through the corner and he collects Aaron L.$t$, array['Casey Gallagher','Aaron La']),
(39143956, 2, 'race', 5, 11, '1-2', $t$JB goes too deep on the brakes and hits the tire wall in the runoff. His front wheel is broken and he pulls off the track to tow.$t$, array['J.B. DeJeu']),
(39143956, 3, 'race', 6, 1, 'Start', $t$Gergo gets a great start and drives around Bryan V. Gergo then drives in front of Bryan, and then right into the two cars to his right, Aaron L and Corey D. This causes a chain reaction that collects most of the field. Gergo: Tier 2 penalty, +30 seconds (careless driving), 3 points on his Alpha Touring License.$t$, array['Gergo Toth','Bryan Curran','Aaron La','Corey A Davis']),
(39143956, 3, 'race', 7, 23, '1-2', $t$Alan is behind Joseph going up the straight and tries to make T1 two wide on the inside. Alan is too far back going into the braking zone; he is forced to hop his car over the curb and hits Joseph in the LR. Joseph spins into the tire wall. Alan slows up and allows Joseph back past. Alan: +10 seconds (driver mistake), 1 point on his Alpha Touring License. The stewards note that drivers need not hand a position back immediately: the post-race penalty system sorts these out.$t$, array['Alan Centeno-Valadez','Joseph Oetzell']),

-- ATC2 Suzuka International Racing Course, 2021-06-14
(39208734, 1, 'race', 1, 2, '8-9', $t$JB and Spencer are two wide going into the last corner with JB just ahead. JB leaves just enough room on the outside, and Spencer C understeers off-throttle over the hill, probably due to cold tires. Spencer hits JB's LR, spinning him into the dirt runoff and a tire barrier. JB enters the pits afterward.$t$, array['J.B. DeJeu','Spencer Cockayne']),
(39208734, 1, 'race', 2, 13, '1-2', $t$Wiley and Aiman are both entering turn 2 when Wiley loses his rear under braking and slides across the grass on the inside. He re-enters the track right into Aiman and sends him into the dirt runoff. Aiman's wheel is broken; he tows 3 corners later after hitting a tire barrier.$t$, array['Wiley Cox','Aiman Zubir']),
(39208734, 2, 'race', 3, 7, '9', $t$Coming into the last corner, Casey G loses the rear and tries to save the car. He re-enters the track into Mark D, and Mark has to take evasive action through pit entry. The two touch and Casey's car is forced into the grass. The two continue.$t$, array['Casey Gallagher','Mark Darnell']),
(39208734, 2, 'race', 4, 16, '8-9', $t$Coming out of turn 8, Jerome is two wide with both Brayden and Jon to his inside. Trying not to lose two positions into turn 9, Jerome gets on the gas and understeers into Brayden's LR, spinning both into the barrier on the outside. They both continue with Jerome ahead. Jerome: Tier 3 penalty, +10 seconds (non-malicious contact), 1 point on his Alpha Touring License.$t$, array['Jérôme Bajulaz','Brayden Sagasser']),
(39208734, 3, 'race', 5, 2, '8-9', $t$Simon and Michael are two wide heading into turn 9. Simon understeers off throttle and contacts Michael. Michael goes off into the dirt and tries to re-enter in a safe spot, but goes right into Brayden, breaking his LR. Michael enters the pits.$t$, array['Simon Berube','Michael Polasek','Brayden Sagasser']),
(39208734, 3, 'race', 6, 4, '9', $t$Casey and Jonathan both take the turn wide and save the car. Jonathan is on the inside of Casey. Daniel tries to take advantage and sticks his car to the inside of the track; Jonathan's RR is hit by Daniel. The 3 come together and collect Jerome, who impacts the inside barrier.$t$, array['Casey Gallagher','Jonathan Strahl','Daniel Cedeno','Jérôme Bajulaz']),
(39208734, 3, 'race', 7, 5, '1', $t$Casey and Jonathan are two wide into T1. Casey catches the inside curb and has to slow down; behind him Bot doesn't have room to react and hits Casey's rear bumper, spinning him outside and into Wiley. Casey has to tow.$t$, array['Casey Gallagher','Logan McKinzie','Wiley Cox']),
(39208734, 3, 'race', 8, 5, '2', $t$Directly behind the previous incident Simon catches the dirt on the outside entry into T2 and his car spins inside, collecting Mark and breaking his LF suspension. Simon continues and Mark is forced to tow.$t$, array['Simon Berube','Mark Darnell']),
(39208734, 3, 'race', 9, 13, '9', $t$Slug is just behind Aiman in a battle for P1. Aiman gets a slow entry and Slug keeps up his speed through the inside. Aiman turns in and a massive netcode incident occurs, sending Aiman into the tire barrier. The two continue racing.$t$, array['Robert Abrams','Aiman Zubir']),

-- ATC2 Okayama International Circuit, 2021-06-21
(39325191, 1, 'race', 1, 1, '2', $t$Agust is just behind Jonathan on his left heading into the corner. Jonathan, on the ideal line, brakes and turns in. Agust closes the gap on the inside and rams Jonathan's LR, almost spinning him. Agust spins into the inside barrier and continues. Agust: Tier 4 penalty, +5 seconds (non-malicious contact).$t$, array['Agust Blondal','Jonathan Strahl']),
(39325191, 1, 'race', 2, 25, '12', $t$Mark catches the outside grass on corner entry and spins into the tire barrier left of pit road. He is forced to tow.$t$, array['Mark Darnell']),

-- ATC3 Brands Hatch Circuit, 2021-10-25
(41959567, 1, 'race', 1, 1, '3', $t$Jon and Jacob are two wide into turn 3. Jacob gets a better run on the inside and Jon takes a compromised line, leaving space for Daniel alongside. Daniel moves over to let Jon back on from the runoff; Jerome tries to squeeze in between them, contacts Daniel, who clips Jon's wheel, sending Jon and Daniel into the T4 grass runoff. Jon tows. Jerome: Tier 5 penalty, +5 seconds.$t$, array['Jérôme Bajulaz','Daniel Cedeno','Jon Lauzon','Jacob Whalley']),
(41959567, 1, 'race', 2, 4, '6', $t$Down the back straight Francois is right behind Slug and catches the grass braking for turn 5; his car gets loose and Jacob passes. Into turn 6 Francois tries to cross Jacob over but hits his rear bumper, sending Jacob into the dirt runoff. Francois: Tier 5 penalty, +5 seconds.$t$, array['Francois Shink','Jacob Whalley']),
(41959567, 1, 'race', 3, 16, 'Back straight', $t$Slug and Francois are two wide down the straight; a small gap opens and Jerome tries to force his car in. The gap is not wide enough and Slug is forced off the track, almost into a barrier. No time penalty; warning to Jerome for aggressive driving and avoidable contact.$t$, array['Jérôme Bajulaz','Robert Abrams','Francois Shink']),
(41959567, 1, 'race', 4, 17, '7', $t$Slug and JB are two wide braking into the fast kink of turn 7. Slug is on the inside climbing the curb as JB turns in. They contact and JB is forced off track; Slug continues. Racing incident, no penalty.$t$, array['Robert Abrams','J.B. DeJeu']),
(41959567, 1, 'race', 5, 30, 'Hairpin', $t$Braking for the hairpin, Daniel sends his car up the inside, clips JB's bumper at the apex and spins him. The two continue. Daniel: Tier 5 penalty, +5 seconds. (The replay was broken this week, so not every incident was caught.)$t$, array['Daniel Cedeno','J.B. DeJeu']),

-- ATC3 Tsukuba Circuit, 2021-11-01
(42270814, 1, 'race', 1, 1, '1', $t$Francois leaves room for a car inside. Jon goes deep and pulls up inside as the cars approach the apex, alongside Francois and on top of the curb. Francois moves right after Jon has pulled alongside; Jon impacts Francois' right rear (slight netcode) and spins him. Result: Racing Incident, No Penalty.$t$, array['Jon Lauzon','Francois Shink']),
(42270814, 2, 'race', 2, 1, '4', $t$Francois bumps Jérôme on corner entry, then again approaching the apex, then a third time catching the left rear and pushing Jérôme sideways. Francois does not lift enough and Jérôme is turned completely sideways. Result: Tier 5 penalty for avoidable contact, +5 seconds, 1 point against Alpha Touring License.$t$, array['Francois Shink','Jérôme Bajulaz']),
(42270814, 2, 'race', 3, 8, '4', $t$Through T2-3 Jonathan is on the left, Agust on the right with only his nose alongside. Braking for T4, Jonathan moves right while Agust moves slightly left; Agust impacts Jonathan's right rear, causing major damage on impact with the tire barrier. Result: Racing Incident, No Penalty.$t$, array['Jonathan Strahl','Agust Blondal']),
(42270814, 2, 'race', 4, 9, '6', $t$Mark and Agust are side by side and slow on exit, leaving a one-car gap. Jérôme gets a better exit and tries to squeeze into the gap three wide, impacts Agust's left rear (slight netcode), turning him into Mark and collecting Jacob. Jérôme had a warning for a similar move at Brands Hatch. Result: Tier 5 penalty for avoidable contact, +5 seconds, 1 point against Alpha Touring License.$t$, array['Jérôme Bajulaz','Agust Blondal','Mark Darnell','Jacob Whalley']),

-- ATC3 Charlotte Motor Speedway, 2021-11-09
(42471267, 2, 'race', 1, 11, '1', $t$Bot crosses the line believing he has the checkered flag, but it is the white flag. He rolls to a stop on the exit of T1, and Jerome and Jorge both hit his rear, sending Jerome spinning into the inside wall. Later in the lap (T4) Bot slows again and is narrowly avoided by Jorge and Daniel. Result: Tier 3 penalty, disqualification from qualifying at the next event, 2 points against Alpha Touring License.$t$, array['Logan McKinzie','Jérôme Bajulaz','Jorge Zuñiga','Daniel Cedeno']),

-- ATC3 Oulton Park Circuit, 2021-11-16
(42634443, 1, 'race', 1, 1, '2', $t$Out of turn 1 Slug gets a run on JB and goes side by side into turn 2. JB squeezes Slug onto the curb, unsettling his car; JB keeps moving inside and there is more contact under braking. Slug is forced off track, narrowly avoids the tire barrier, and rejoins last. Result: Racing Incident, No Penalty.$t$, array['Robert Abrams','J.B. DeJeu']),
(42634443, 1, 'race', 2, 2, '5', $t$Lap 1 T11: Jorge spins over the apex and Jonathan nudges his bumper. Lap 2 T2: two wide, Jorge turns in early and is nudged off. Into turn 5 Jorge brakes late to dive inside, catches the grass and spins into Jonathan's rear bumper; both hit the tire barrier and Jonathan tows. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Jorge Zuñiga','Jonathan Strahl']),
(42634443, 1, 'race', 3, 2, '9', $t$Slug dives to the inside of Jacob at turn 9, puts two wheels in the grass under braking and his car jerks back to the middle of the track, striking Jacob's right rear wheel. Jacob's suspension breaks and his race is over. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Robert Abrams','Jacob Whalley']),
(42634443, 2, 'race', 4, 1, '1', $t$Daniel gets a great start and goes 3 wide with JB and Bot to his left into turn 1. Under braking Daniel loses his rear and hits JB, who smashes into Bot's door. Bot is pushed into the grass; JB and Daniel hit the tire wall. All 3 continue. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Daniel Cedeno','J.B. DeJeu','Logan McKinzie']),
(42634443, 2, 'race', 5, 2, null, $t$Netcode contact between Jon and Slug. No penalty.$t$, array['Jon Lauzon','Robert Abrams']),
(42634443, 3, 'race', 6, 7, '10', $t$Daniel and Jacob head into turn 10 with Jacob defending the inside. Daniel is not fully alongside in the braking zone, loses his rear and hits Jacob's LR. Jacob spins into the barrier and continues. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Daniel Cedeno','Jacob Whalley']),
(42634443, 3, 'race', 7, 11, 'Hairpin', $t$JB is just behind Daniel through the high speed kink into the hairpin. Daniel moves inside to defend before braking and JB commits to the inside too late. They collide and both spin; Daniel is beached on a curb and tows. Result: Tier 5 penalty for JB, +5 seconds, 1 point against Alpha Touring License.$t$, array['J.B. DeJeu','Daniel Cedeno']),

-- ATC3 Silverstone Circuit, 2021-11-30
(42891324, 1, 'race', 1, 6, '16', $t$Francois leads Bot and Slug into the turn. He brakes a bit early and Bot makes a late dive, striking Francois' left rear wheel and sending him into a power slide. Slug has nowhere to go and lightly hits Bot's left rear. All three continue. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Logan McKinzie','Francois Shink','Robert Abrams']),
(42891324, 1, 'race', 2, 10, '9', $t$Slug gets a run on Bot into Copse and goes for the inside. On turn in there is minor door banging and Bot goes off into the runoff. Both continue. Result: Racing incident.$t$, array['Robert Abrams','Logan McKinzie']),

-- ATC3 Road Atlanta, 2021-12-07
(43010908, 1, 'race', 1, 1, '10', $t$Netcode contact between Francois and Jerome. Result: No penalty.$t$, array['Francois Shink','Jérôme Bajulaz']),
(43010908, 1, 'race', 2, 2, '5', $t$Wiley runs wide out of turn 5 into the gravel; Peter gets a run on the inside and halfway alongside. Wiley tries to tuck back into the draft but hits Peter, and both slide through the grass into the tire barrier outside T6. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Wiley Cox','Peter Newhook']),
(43010908, 2, 'race', 3, 3, '10', $t$Very close netcode contact between Jorge and Francois. Result: No penalty. Drivers are encouraged to brake with caution into heavy braking zones like T10.$t$, array['Jorge Zuñiga','Francois Shink']),
(43010908, 3, 'race', 4, 1, '1', $t$Jon, Agust and Jerome are 3 wide into T1. Agust momentarily loses control under braking and bumps Jerome on his right, which sends Agust into Jon's bumper; both crash into the outside tire wall. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Agust Blondal','Jon Lauzon','Jérôme Bajulaz']),
(43010908, 3, 'race', 5, 1, '2-3', $t$Over the hill Jon Doble and Mark are two wide into turn 3. Jon brakes too late on the outside, loses the rear and slides into Mark, breaking his LF suspension. Mark tows from T6. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Jon Doble','Mark Darnell']),
(43010908, 3, 'race', 6, 4, 'Pit straight', $t$Down the start-finish straight Bot and Jerome are two wide with Bot just behind. Jerome sticks to the middle of the track and Bot, going for a wide entry to T1, turns into him and sends him into the pit wall. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Logan McKinzie','Jérôme Bajulaz']),

-- ATC3 Lime Rock Park, 2021-12-14
(43271570, 1, 'race', 1, 1, '2', $t$Richard T. is just behind Daniel C. on his inside into T2. Daniel takes a wide line and Richard brakes late up the inside, clips the inside grass and hits Daniel's LR, spinning both. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Richard Tam','Daniel Cedeno']),
(43271570, 1, 'race', 2, 2, '2-4', $t$J.B. D. runs wide out of T2, rejoins at T3, then takes the grass on the straight to let 4 cars by and tucks back in much slower than the pack. Wiley C. doesn't lift and they collide; Wiley is sent onto the grass inside T4, rejoins at the apex and is struck by Eric S., and Russel P. is collected avoiding Eric. Result: Racing incidents. Please watch your relative on rejoin.$t$, array['J.B. DeJeu','Wiley Cox','Eric Statzer','Russell Parde']),
(43271570, 1, 'race', 3, 7, '1', $t$Slug, Bot14 and Jon L. are 3 wide into T1. Slug doesn't realise Jon has dived up the inside of Bot14 and leaves room for only one car; Slug is pushed off track while Jon and Bot continue. Result: Racing incident.$t$, array['Robert Abrams','Logan McKinzie','Jon Lauzon']),
(43271570, 1, 'race', 4, 16, '2-3', $t$Netcode contact between Andrew B. and Jacob W.$t$, array['Andrew Benagh','Jacob Whalley']),
(43271570, 2, 'race', 5, 4, '1', $t$Joseph P. is early on the brakes into T1 and Matthew R. behind doesn't expect it, hitting Joseph's rear bumper and sending him into the runoff. Result: Racing incident.$t$, array['Joseph Penn','Matthew Rzepka']),
(43271570, 2, 'race', 6, 5, '4', $t$Sam D. and Jerome B. are two wide into T4. Sam makes the pass and Jerome turns in behind him, and his RR is hit by Logan M. trying to take the inside. Jerome rejoins and continues. Result: Tier 5 penalty for Bot14, +5 seconds, 1 point against Alpha Touring License.$t$, array['Logan McKinzie','Jérôme Bajulaz','Sam Devantier']),
(43271570, 2, 'race', 7, 11, '1', $t$Jerome B. tries to pass Agust B. into T1. They enter 2 wide and Jerome understeers into Agust, who left enough room. Both spin into the grass runoff and rejoin. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Jérôme Bajulaz','Agust Blondal']),
(43271570, 2, 'race', 8, 11, '5', $t$Spencer C. is late on the brakes into T5, understeers into the grass and spins slightly, rejoining before T6. Jonathan goes around the outside to avoid him, doesn't rejoin soon enough, hits the drain and spins into the runoff inside T6. Result: Racing incident.$t$, array['Spencer Cockayne','Jonathan Strahl']),
(43271570, 2, 'race', 9, 15, '1', $t$J.B. D., Aaron L. and Alex P. are three wide into T1. Richard T. behind doesn't slow enough and hits Alex's rear bumper, slightly spinning him. Both continue. Result: Racing incident.$t$, array['Richard Tam','Alex Penn','J.B. DeJeu','Aaron La']),
(43271570, 3, 'race', 10, 4, '4', $t$Netcode contact between Wiley C. and Aaron L.$t$, array['Wiley Cox','Aaron La']),
(43271570, 3, 'race', 11, 17, '4', $t$Very close netcode contact between Logan M. and Sam D.$t$, array['Logan McKinzie','Sam Devantier']),
(43271570, 3, 'race', 12, 17, '2-3', $t$Spencer C. runs wide out of T2, rejoins at the apex of T3, veers off again to give traffic room, hits the tire wall and bounces back onto the track, where he is struck by Slug and Francois S. Result: Racing incident.$t$, array['Spencer Cockayne','Robert Abrams','Francois Shink']),
(43271570, 3, 'race', 13, 27, 'Pit straight', $t$Aaron L. is defending the inside from Steve M. Steve tries to go further inside and Aaron cuts down into him; Steve hits Aaron's rear bumper, spinning him into the T1 runoff. Result: Racing incident.$t$, array['Aaron La','Steve McLean']),

-- ATC3 Watkins Glen International, 2021-12-21
(43399893, 1, 'race', 1, 2, '5', $t$Agust B. is ahead of Cody H. into turn 5. Agust takes a wide entry, Cody goes up the inside, Agust comes down to the apex and they touch. Result: Racing Incident.$t$, array['Agust Blondal','D Cody Hunley']),
(43399893, 1, 'race', 2, 2, '8', $t$Francois S. is ahead of Jorge Z. into T8. Jorge brakes too late and hits Francois' rear bumper; Francois saves a spin and both continue. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Jorge Zuñiga','Francois Shink']),
(43399893, 1, 'race', 3, 3, '5', $t$Francois S. is passing Jacob W. on the inside. Alex P. behind loses the rear under braking and hits Francois' rear bumper, sending him into the tire wall; Francois tows. Alex is then hit by Jorge Z. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Alex Penn','Francois Shink','Jorge Zuñiga']),

-- ATC3 Laguna Seca, 2022-01-04
(43656090, 1, 'race', 1, 1, '2', $t$Corey F. and Ray B. exit T2 two wide. Corey takes a conservative middle line and Ray understeers wide into him, forced off line and rejoining at the back. Result: Racing Incident.$t$, array['Corey Flook','Ray Bartnikowski']),
(43656090, 1, 'race', 2, 7, '3', $t$Jorge Z. dives inside Jacob W. in T3. They make it through two wide, but Jorge understeers into Jacob's RR, spinning him into the tire barrier; Jacob tows. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Jorge Zuñiga','Jacob Whalley']),
(43656090, 1, 'race', 3, 8, '7-8', $t$Steven M. and Ray B. are two wide into T7. Steven catches the gravel on entry and spins into Ray. Both rejoin. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Steven McLendon','Ray Bartnikowski']),
(43656090, 2, 'race', 4, 1, '7-8', $t$Jonathan S. catches the gravel on entry to T7 and spins across the track, collecting Logan M. Logan spins on the exit of T8 and is hit by Jon L., who can't avoid him. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Jonathan Strahl','Logan McKinzie','Jon Lauzon']),
(43656090, 3, 'race', 5, 12, '3', $t$Logan M. dives inside Jerome B. Jerome turns in and Logan has no room; they collide and Jerome is spun. Jorge Z. behind has nowhere to go and hits Logan. All three continue. Result: Racing Incident.$t$, array['Logan McKinzie','Jérôme Bajulaz','Jorge Zuñiga']),

-- ATC3 Sebring International Raceway, 2022-01-11
(43787153, 1, 'race', 1, 1, '2', $t$D Cody H. is late on the brakes into T1, takes evasive action to avoid Francois S., gets his rear tires on the grass and spins in front of the field. Result: Racing Incident.$t$, array['D Cody Hunley','Francois Shink']),
(43787153, 1, 'race', 2, 1, '8', $t$Jerome B. tries to get inside Logan M. but taps his left rear, sending Logan into the path of Francois S., who punts Logan into the tire barrier. Logan rejoins at the back with aero damage. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Jérôme Bajulaz','Logan McKinzie','Francois Shink']),
(43787153, 1, 'race', 3, 9, '10', $t$Wiley C. pulls alongside Daniel C. but takes evasive action, clips the grass on the inside and spins into Daniel, causing minor damage. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Wiley Cox','Daniel Cedeno']),
(43787153, 1, 'race', 4, 10, '2', $t$Wiley C. and Daniel C. are side by side into T2 and rub doors. Wiley brakes to regain control, JB D. behind can't react and punts Wiley, collecting Daniel. No single driver at fault. Result: Racing Incident.$t$, array['Wiley Cox','Daniel Cedeno','J.B. DeJeu']),
(43787153, 1, 'race', 5, 14, '11', $t$JB D. holds up Ray B. out of the hairpin and tells him over voice chat to take the position. Ray goes right to pass but JB also pulls all the way right, and they collide just before the line. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['J.B. DeJeu','Ray Bartnikowski']),
(43787153, 2, 'race', 6, 1, '2', $t$Jon L. loses it under braking, slides into the grass on the inside and sideswipes Slug, who suffers no significant damage. Result: Racing Incident.$t$, array['Jon Lauzon','Robert Abrams']),
(43787153, 2, 'race', 7, 1, '5', $t$Francois S. passes Slug into T5 and Jerome B. tries to follow, but Slug is still on the outside. They touch and Slug spins just off track into the path of Daniel C., who hits him. Both Slug and Jerome could have left more room. Result: Racing Incident.$t$, array['Robert Abrams','Jérôme Bajulaz','Daniel Cedeno']),
(43787153, 2, 'race', 8, 3, '10', $t$Wiley C. brakes at the normal point but the cars ahead have concertinaed, and he rear-ends JB D. JB has minor damage; Wiley spins and pits for a fast repair. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Wiley Cox','J.B. DeJeu']),
(43787153, 2, 'race', 9, 8, '6', $t$Logan M. runs wide out of T5 without getting his left wheels back on the pavement. Braking for T6 he spins into the path of D Cody H.; both cars are badly damaged and tow. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Logan McKinzie','D Cody Hunley']),
(43787153, 3, 'race', 10, 4, '2', $t$Jon L. brakes late and swerves to avoid rear-ending Jacob W., goes sideways through the corner and bangs into Jacob. No significant damage. Result: Racing Incident.$t$, array['Jon Lauzon','Jacob Whalley']),
(43787153, 3, 'race', 11, 4, '5', $t$Francois S. tries to go around the outside of Jon L. after a slow exit from T2. Jon hits the apex curb and there is minor contact on exit; Francois is slow out and loses several positions. Result: Racing Incident.$t$, array['Francois Shink','Jon Lauzon']),
(43787153, 3, 'race', 12, 5, '3', $t$Slug is battling Randall R. and there is major netcode contact between the two. Result: Racing Incident.$t$, array['Robert Abrams','Randall Ruggles']),
(43787153, 3, 'race', 13, 8, '2', $t$Mark D. brakes and swerves to avoid Matthew R. and spins right onto the grass. Unable to regain control before rejoining, he swerves right just as Wiley C. passes and they touch; both pit for repairs. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Mark Darnell','Wiley Cox']),

-- ATC3 Red Bull Ring, 2022-01-18
(43915388, 1, 'race', 1, 10, '6', $t$Matthew R. goes wide at T5 and Randall R. pulls alongside. Matthew has the inside for T6 but misses his braking point and slides into Randall, spinning himself into the gravel. Randall continues. Result: Racing Incident.$t$, array['Matthew Rzepka','Randall Ruggles']),

-- ATC3 Hockenheimring, 2022-01-25
(44040596, 1, 'race', 1, 6, '11', $t$Eric S. gets a poor exit out of T10 and J.B. D. tries the inside into T11. They touch, both slightly spin, and carry on. Result: Racing Incident.$t$, array['Eric Statzer','J.B. DeJeu']),
(44040596, 2, 'race', 2, 8, '2', $t$JB D. leads Eric S. into T2, braking a bit earlier than normal, and Eric brakes too late and rear-ends him. No major damage. Result: Racing Incident.$t$, array['J.B. DeJeu','Eric Statzer']),
(44040596, 3, 'race', 3, 1, '6', $t$Mark D. moves inside under braking, unsettles his car and swerves into Daniel C. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Mark Darnell','Daniel Cedeno']),
(44040596, 3, 'race', 4, 13, '11', $t$Slug takes a wide line through T10 and moves over for T11. Francois S., very close behind, brakes later and sends Slug hard into the barriers, ending his race. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Francois Shink','Robert Abrams']),

-- ATC3 Nürburgring Grand-Prix-Strecke, 2022-02-01
(44178267, 1, 'race', 1, 2, '1', $t$Jon L. misses his braking point and plows into Slugnificent. Jon tows with major damage; Slug loses one position with minor damage. Result: Tier 5 penalty, +5 seconds, 1 point against Alpha Touring License.$t$, array['Jon Lauzon','Robert Abrams']),
(44178267, 2, 'race', 2, 1, '1', $t$Jerome B. takes the inside into Turn 1 on cold tires; the rear steps out and he moves across into Aaron L., who hits his rear and spins him. Both continue. Result: Racing Incident.$t$, array['Jérôme Bajulaz','Aaron La']),
(44178267, 2, 'race', 3, 1, '3', $t$Francois S. looks inside Slug, who cuts across his nose under braking. Francois taps Slug's rear bumper, sending him sliding; Slug recovers and Francois doesn't take the position. Result: Racing Incident.$t$, array['Francois Shink','Robert Abrams']),
(44178267, 2, 'race', 4, 1, '3', $t$Eric S. goes into T3 a little hot and makes minor contact with Daniel C. Both continue. Result: Racing Incident.$t$, array['Eric Statzer','Daniel Cedeno']),
(44178267, 2, 'race', 5, 8, '1', $t$Slugnificent backs Aaron L. up into T1; Aaron changes line and Francois S., committed to the inside, hits his rear bumper and spins him. Accordion effect, no single driver at fault. Result: Racing Incident.$t$, array['Robert Abrams','Aaron La','Francois Shink']),
(44178267, 2, 'race', 6, 9, '1', $t$Jon L. misses his braking point by about 50 meters and slams into the side of Andrew L. Andrew has no damage; Jon parks and retires. Result: Racing Incident.$t$, array['Jon Lauzon','Andrew Little']),
(44178267, 2, 'race', 7, 10, '11', $t$Eric S. dives inside Daniel C.; contact at the apex and Daniel slides through the corner. Result: Racing Incident.$t$, array['Eric Statzer','Daniel Cedeno']),
(44178267, 3, 'race', 8, 11, '4', $t$Aaron L. and Eric S. are side by side; Aaron gives room on the inside into T4 but Eric carries too much speed and hits Aaron's right rear. Aaron spins and is T-boned by Jon L., whose race ends. Result: Tier 4 penalty, +10 seconds, 1 point against Alpha Touring License.$t$, array['Eric Statzer','Aaron La','Jon Lauzon']),
(44178267, 3, 'race', 9, 17, '9', $t$Andrew L. brakes late and kisses JB D.'s bumper. Both continue. Result: Racing Incident.$t$, array['Andrew Little','J.B. DeJeu']),
(44178267, 3, 'race', 10, 19, '3', $t$Sean C. dives inside Logan M. without room for two and they touch at the apex. Both continue. Result: Racing Incident.$t$, array['Sean D Campbell','Logan McKinzie']),

-- ATC3 Daytona International Speedway, 2022-02-08
(44306050, 1, 'race', 1, 2, '1', $t$Spencer C. spins in the middle of T1 and Melody C. can't avoid him, hitting his LR suspension; Spencer tows. Result: Racing Incident.$t$, array['Spencer Cockayne','Melody Chance']),
(44306050, 1, 'race', 2, 30, '2-3', $t$Slugnificent is slow out of T1 and Jon L. pulls alongside into T2. They bump doors and Slug drifts off track. Both recover. Result: Racing Incident.$t$, array['Robert Abrams','Jon Lauzon']),

-- ATC4 Detroit Grand Prix at Belle Isle, 2022-03-15
(44885568, 1, 'race', 1, 2, '8', $t$Randall R. brakes too late into T7 and damages a wheel on the barrier. Limping back, he drifts into Jake A. at T8, squeezing him into the wall, then stops on track and Jake slams into him. Randall tows. Result: Tier 3, +10 seconds, 1 point against Alpha Touring License.$t$, array['Randall Ruggles','Jake Achée']),
(44885568, 1, 'race', 2, 9, '5', $t$JB D. and Shaun G. go side by side through turns 5 and 6 with light door banging and no damage. Result: Racing Incident.$t$, array['J.B. DeJeu','Shaun Gurd']),
(44885568, 1, 'race', 3, 10, '8', $t$Ray B. hits the wall at T7 and damages his suspension, carries on and can't slow for T8, collecting Eric S., Andrew L. and Adrian F., who all tow. Result: Tier 2, +20 seconds, disqualification from qualifying at the next event, 2 points against Alpha Touring License.$t$, array['Ray Bartnikowski','Eric Statzer','Andrew Little','Adrian Fedorowski']),
(44885568, 1, 'race', 4, 32, '7', $t$James C. goes around the outside of Shaun G. leaving plenty of room, but Shaun carries too much speed and hits James' right rear, sending him into the tire barrier; James tows. Result: Tier 3, +10 seconds, 1 point against Alpha Touring License.$t$, array['Shaun Gurd','James D Carr']),

-- ATC4 Sebring 1.2 hour special event, 2022-03-21
(45010088, 1, 'race', 1, 1, '3', $t$Eric Statzer takes too much grass on the right under braking and spins into Ronald Methot. Result: Tier 3, +10 seconds, 1 point against Alpha Touring License.$t$, array['Eric Statzer','Ronald Methot']),
(45010088, 1, 'race', 2, 1, '7', $t$Andrew Little brakes early to block the inside; Logan McKinzie slightly rear-ends him and David Bauer bumps Logan. Randall Ruggles, distracted, brakes late and taps Cody Hunley. Everyone recovers. Result: Racing Incident.$t$, array['Andrew Little','Logan McKinzie','David Bauer2','Randall Ruggles','D Cody Hunley']),
(45010088, 1, 'race', 3, 3, '17', $t$Adrian Fedorowski tries to pass Melody Chance down the inside of Sunset Bend, loses grip under braking and hits her, sending her into the outside wall. Result: Tier 4, +5 seconds, 1 point against Alpha Touring License.$t$, array['Adrian Fedorowski','Melody Chance']),
(45010088, 1, 'race', 4, 11, '10', $t$Kaleb King, slow with three cars closing, veers off track, can't slow on the grass, hops the apex curb and hits Logan M.'s RR. Cody H. then slams into Kaleb and Daniel C. almost stops to avoid it. Result: Tier 3, +10 seconds, 1 point against Alpha Touring License. Slower or damaged cars should stay predictable on the racing line.$t$, array['Kaleb  King','Logan McKinzie','D Cody Hunley','Daniel Cedeno']),
(45010088, 1, 'race', 5, 23, '11', $t$Daniel and Wiley go 2 wide through T11 with netcode contact; both recover.$t$, array['Daniel Cedeno','Wiley Cox']),
(45010088, 1, 'race', 6, 23, '16', $t$Justin Rhodes runs wide into the grass out of T16; Ray Bartnikowski can't slow enough and spins Justin's rear. Aaron La escapes wide through the grass. Result: Racing Incident.$t$, array['Ray Bartnikowski','Justin T Rhodes','Aaron La']),
(45010088, 1, 'race', 7, 25, '17', $t$Travis Lapainis loses control at Sunset Bend and ends up facing the wrong way on the racing line for over 40 seconds; 10 drivers narrowly avoid him. Result: Racing Incident. Hold your brakes until it is safe, or take a tow.$t$, array['Travis Lapainis']),
(45010088, 1, 'race', 8, 31, '17', $t$Daniel C. is deep on the brakes into T17 and David B. cuts to the inside late. Daniel hits David's bumper, almost spinning him. Both finish. Result: Racing Incident.$t$, array['Daniel Cedeno','David Bauer2']),

-- ATC4 Laguna Seca, 2022-03-28
(45134374, 1, 'race', 1, 1, '2', $t$James Carr and Jacob Whalley come together and Whalley hits Matthew Rzepka, spinning him to the side. Heavy netcode between all three. No penalty.$t$, array['James D Carr','Jacob Whalley','Matthew Rzepka']),
(45134374, 1, 'race', 2, 1, '8a', $t$Jonathan Strahl and Travis Lapainis go side by side. Lapainis cuts across Strahl's nose and gets turned. Racing incident. No penalty.$t$, array['Jonathan Strahl','Travis Lapainis']),
(45134374, 1, 'race', 3, 1, '11', $t$Joshua M Thomas goes deep avoiding a slow Joshua Whalley, making it three wide. Spencer Cockayne cuts down on Thomas and gets shunted sideways. Racing incident. No penalty.$t$, array['Joshua M Thomas','Joshua Whalley','Spencer Cockayne']),
(45134374, 1, 'race', 4, 3, '11', $t$Logan McKinzie brakes at the normal marker; David Bauer goes deep and shunts him into the inside wall. Tier 4 penalty, +5 seconds, +1 point.$t$, array['David Bauer2','Logan McKinzie']),
(45134374, 1, 'race', 5, 10, '3-4', $t$Matthew Rzepka pulls alongside Alexander Carver-Robbins out of T3; Carver-Robbins doors him, then cuts down into T4 and gets spun. Slight netcode. Racing incident. No penalty.$t$, array['Matthew Rzepka','Alex Carver']),
(45134374, 2, 'race', 6, 1, '5', $t$Three wide ahead of Eric Statzer. Statzer goes in deep and slams into J.B. DeJeu, knocking the two outside cars off the track. Tier 3 penalty, +10 seconds, +1 point.$t$, array['Eric Statzer','J.B. DeJeu']),
(45134374, 2, 'race', 7, 1, '11', $t$Kurt Smith cuts in front of Agust Blondal before the corner, clipping his nose. Racing incident. No penalty.$t$, array['Kurt Smith','Agust Blondal']),
(45134374, 2, 'race', 8, 2, '9', $t$Sahaj Padhiar goes off and rejoins at the end of the curb; Spencer Cockayne misjudges it and slams into him. Racing incident. No penalty.$t$, array['Sahaj Padhiar','Spencer Cockayne']),
(45134374, 2, 'race', 9, 4, '3', $t$Francois Shink tries to quickly pass the lapped David Brenner and shoves him off at the apex where there was no room. Heavy damage. Tier 3 penalty, +10 seconds, +1 point.$t$, array['Francois Shink','David Brenner']),
(45134374, 2, 'race', 10, 6, '8', $t$Randall Ruggles clips the dirt on entry and slides into Travis Lapainis. Heavy suspension damage. Tier 3 penalty, +10 seconds, +1 point.$t$, array['Randall Ruggles','Travis Lapainis']),
(45134374, 2, 'race', 11, 8, '8a', $t$Exiting the corkscrew James D Carr slides left of Jerome Bajulaz, who moves left and is sent off track. Racing incident. No penalty.$t$, array['James D Carr','Jérôme Bajulaz']),
(45134374, 2, 'race', 12, 8, '8', $t$Wiley Cox hops the inside curb on entry and hits David Bauer, spinning him. Heavy damage. Tier 3 penalty, +10 seconds, +1 point.$t$, array['Wiley Cox','David Bauer2']),
(45134374, 2, 'race', 13, 9, '5', $t$David Brenner, under blue flags at the end of a long straight, goes too deep and cuts over Francois Shink's nose, getting spun. He could have let Francois by on the straight. Blue Flag Infraction, +1 point.$t$, array['David Brenner','Francois Shink']),
(45134374, 3, 'race', 14, 2, '2', $t$Jerome Bajulaz, serving a slowdown, slows too much at the end of the straight; Slugnificent clips the dirt under braking and crashes into Francois Shink. Tier 2 penalty, +20 seconds, disqualification from qualifying at the next event, +2 points.$t$, array['Jérôme Bajulaz','Robert Abrams','Francois Shink']),
(45134374, 3, 'race', 15, 2, '8', $t$Shaun Gurd puts his nose inside Wiley Cox without enough overlap; Cox cuts down to the normal line and is spun. Tier 4 penalty, +5 seconds, +1 point.$t$, array['Shaun Gurd','Wiley Cox']),
(45134374, 3, 'race', 16, 6, '6', $t$Michael Zepp misses the apex and slows; Randall Ruggles tries to fit into the gap and spins Zepp. Tier 4 penalty, +5 seconds, +1 point.$t$, array['Randall Ruggles','Michael Zepp']),
(45134374, 3, 'race', 17, 15, '9', $t$Joshua Whalley is off line, goes wide and spins into Randall Ruggles. Heavy damage. Tier 3 penalty, +10 seconds, +1 point.$t$, array['Joshua Whalley','Randall Ruggles']),
(45134374, 3, 'race', 18, 19, '6', $t$Francois Shink and Alexander Carver-Robbins go two wide; Carver-Robbins cuts down too far and is spun by Shink. Racing incident. No penalty.$t$, array['Francois Shink','Alex Carver']),

-- ATC4 Mid-Ohio Sports Car Course, 2022-04-04
(45258302, 1, 'race', 1, 2, '12', $t$J.B. DeJeu enters T12 on a normal line. Alexander Carver-Robbins dives right, can't hold it and hits DeJeu's right rear, sending him into a slide; DeJeu loses several positions. Tier 4 penalty, +5 seconds, +1 point.$t$, array['Alex Carver','J.B. DeJeu']),
(45258302, 1, 'race', 2, 37, '3', $t$DeJeu holds the middle of the track out of T2; Eric Statzer pulls alongside on the right and DeJeu moves slightly across. Contact spins DeJeu into the barrier. Slight netcode. Racing incident. No penalty.$t$, array['J.B. DeJeu','Eric Statzer']),

-- ATC4 Lime Rock Park, 2022-04-11
(45381528, 1, 'race', 1, 4, '3-4', $t$Daniel S. and David B. are two wide through turns 3 and 4; Daniel is slower on the outside. Wiley C. gets a good run and hits Daniel's RR, spinning him across his bumper; they tangle, collect Shaun G., and Daniel tows after hitting the wall. Tier 3 penalty for Wiley C., +10 seconds, +1 penalty point.$t$, array['Wiley Cox','Daniel E Smith','David Brenner','Shaun Gurd']),
(45381528, 1, 'race', 2, 6, '7', $t$Wiley C. and Agust B. are two wide through T7. Netcode contact forces Agust off the track. No penalty.$t$, array['Wiley Cox','Agust Blondal']),
(45381528, 1, 'race', 3, 10, '1', $t$Joshua W. is slow down the straight; Dom S. and Jake A. pass. Joshua brakes for T1 with Dom still outside and understeers into him. Both continue. Tier 4 penalty for Joshua W., +5 seconds, +1 penalty point.$t$, array['Joshua Whalley','Dom Savio']),
(45381528, 1, 'race', 4, 14, '5', $t$Joshua W. rejoins from the wall 200 metres before T5, in front of and much slower than Jerome B. Jerome swerves right and cuts T5, and is hit by Jonathan S. as he rejoins. Tier 4 penalty for Joshua W., +5 seconds, +1 penalty point.$t$, array['Joshua Whalley','Jérôme Bajulaz','Jonathan Strahl']),
(45381528, 2, 'race', 5, 1, 'Start', $t$At the green Agust B. is 25 km/h faster than the pack, tries to fit through gaps, spins Jake A. (who collects Spencer C.) and knocks David B. off the track. Tier 2 penalty for Agust B., +20 seconds, +2 penalty points, DSQ from the next qualifying entered.$t$, array['Agust Blondal','Jake Achée','Spencer Cockayne','David Brenner']),
(45381528, 2, 'race', 6, 1, '5', $t$Wiley C. is slow on the outside of T5; Randall R. dives inside, hops the curb and is slow on exit, struck by Wiley C. and Jonathan S. A chain reaction collects 7 cars. No penalty.$t$, array['Wiley Cox','Randall Ruggles','Jonathan Strahl']),
(45381528, 2, 'race', 7, 3, '1', $t$Daniel C. dives up the inside of Wiley C. into T1, catches the curb and hits Wiley's RR, spinning him. Tier 4 penalty for Daniel C., +5 seconds, +1 penalty point.$t$, array['Daniel Cedeno','Wiley Cox']),
(45381528, 2, 'race', 8, 5, '6-7', $t$Joshua W. goes deep into T6, rejoins from a stop via the west bend and is slow mid-track into T7, collecting Chase G. and Wiley C. Tier 3 penalty for Joshua W., +10 seconds, +1 penalty point.$t$, array['Joshua Whalley','Wiley Cox']),
(45381528, 2, 'race', 9, 8, '7', $t$Slugnificent chases Francois through the downhill turn and tries the inside; rolling over the curb unsettles his car into Francois' fender. Francois spins into the wall and tows. Tier 3 penalty for Slugnificent, +10 seconds, +1 penalty point (upgraded to Tier 3 after review).$t$, array['Robert Abrams','Francois Shink']),
(45381528, 3, 'race', 10, 1, '3-4', $t$David Br. is slow out of T3 and Francois S. tries the inside. David shuts the door and Francois hits him, spinning David. No penalty.$t$, array['David Brenner','Francois Shink']),
(45381528, 3, 'race', 11, 1, '7', $t$David Ba. is too deep on the outside of T7, hits the tire wall and is forced across the track, collecting James C. No penalty.$t$, array['David Bauer2','James D Carr']),
(45381528, 3, 'race', 12, 11, 'Pit entry', $t$Slugnificent takes an extremely unsafe pit entry and totals his car. No other drivers involved; please follow pit entry and speed limit rules.$t$, array['Robert Abrams']),

-- ATC4 Circuit Gilles Villeneuve, 2022-04-18
(45504246, 1, 'race', 1, 3, '4', $t$Shaun Gurd and Alex Othon enter side by side; Alex moves left while Shaun holds the apex and Shaun hits Alex's left rear, spinning him into the wall. Minor netcode. Racing incident. No penalty.$t$, array['Shaun Gurd','Alex Othon']),
(45504246, 1, 'race', 2, 17, '8', $t$Alex Othon and Wiley Cox enter side by side; Wiley brakes slightly late, brushes the inside curb and hits Alex's right door, spinning him. Cox: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Wiley Cox','Alex Othon']),
(45504246, 1, 'race', 3, 23, '8', $t$Statzer brakes late and dives right of Dom Savio, hitting his right door and driving both off track. Statzer: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Eric Statzer','Dom Savio']),

-- ATC4 Road Atlanta, 2022-04-25
(45630832, 1, 'race', 1, 1, '3', $t$Aaron La squeezes through the inside at T3 and collects Eric Statzer; Shaun Gurd is pushed off track. La: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Aaron La','Eric Statzer','Shaun Gurd']),
(45630832, 1, 'race', 2, 7, '10a', $t$Wiley Cox uses Gurkan Demir's draft into T10A and squeezes him left before turn in; both go into the grass and lose positions. Racing incident.$t$, array['Wiley Cox','Gurkan Demir']),
(45630832, 1, 'race', 3, 9, '7', $t$Dom Savio struggles on the inside of T7 and uses Eric Statzer's right rear fender to finish the turn. Savio: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Dom Savio','Eric Statzer']),
(45630832, 2, 'race', 4, 1, '2', $t$Brandon Shelton is side by side with JB DeJeu through T1. Jonathan Bear doesn't see Shelton on his left at T2 and pushes him into the barrier; Shelton tows. Bear: Tier 3 penalty, +10 seconds, +1 point.$t$, array['Johnathan Bear','Brandon Shelton2','J.B. DeJeu']),
(45630832, 2, 'race', 5, 1, '7', $t$Dom Savio makes a clean inside dive on JB DeJeu at T7; Eric Statzer follows Savio's line and hits DeJeu's rear fender. Racing incident.$t$, array['Eric Statzer','J.B. DeJeu','Dom Savio']),
(45630832, 2, 'race', 6, 1, '7', $t$Spencer Cockayne passes David Bauer on the inside and pushes him off at the exit into the barrier. Cockayne: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Spencer Cockayne','David Bauer2']),
(45630832, 2, 'race', 7, 2, '2', $t$Cody Hunley briefly overlaps Ronald Methot through T1, tries to stay alongside and hits him; Methot slides into the wall and tows. Hunley: Tier 3 penalty, +10 seconds, +1 point.$t$, array['D Cody Hunley','Ronald Methot']),
(45630832, 2, 'race', 8, 4, '12', $t$Spencer Cockayne rejoins before T11; Chaz Weber catches up and at T12 is pushed off track avoiding Spencer's blocking move. Cockayne: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Spencer Cockayne','Chaz Weber']),
(45630832, 2, 'race', 9, 11, '10a', $t$Francois S. and Jerome B. are two wide into 10A; Jerome squeezes Francois inside, they bump under braking and Jerome is spun. Racing incident.$t$, array['Francois Shink','Jérôme Bajulaz']),
(45630832, 2, 'race', 10, 12, '12', $t$Slugnificent and Jorge Zuniga go side by side through T12 and touch at the finish line. Racing incident.$t$, array['Robert Abrams','Jorge Zuñiga']),
(45630832, 3, 'race', 11, 2, '10a', $t$Nick Beaver and Jerome Bajulaz take T7 side by side; Jerome squeezes the inside of T10A and they collide. Racing incident.$t$, array['Nick Beaver','Jérôme Bajulaz']),
(45630832, 3, 'race', 12, 2, '7', $t$Johnathan Bear takes T7 too wide and spins backwards on track, collecting Joshua Whalley. Bear: Tier 4 penalty, +5 seconds, +1 penalty point.$t$, array['Johnathan Bear','Joshua Whalley']),
(45630832, 3, 'race', 13, 4, '10a', $t$Slugnificent enters T10A very fast and hits Woj Swirydowicz's rear at the apex. Francois avoids Woj but takes Slug out. Slug: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Robert Abrams','Wojciech Swirydowicz','Francois Shink']),
(45630832, 3, 'race', 14, 10, 'Finish line', $t$Cody Hunley holds an overlap with Andrew Little through T12; Little runs slightly wide onto the grass and Cody, staying close, is pushed into the barrier. Racing incident.$t$, array['D Cody Hunley','Andrew Little']),
(45630832, 3, 'race', 15, 13, '7', $t$Justin Rhodes misses his brake marker and slams into Ronald Methot. Rhodes: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Justin T Rhodes','Ronald Methot']),
(45630832, 3, 'race', 16, 17, '1', $t$Justin Rhodes chasing Ronald Methot spins him into the middle of the track, backwards; Methot collects Andrew Little and Joshua Whalley. Rhodes: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Justin T Rhodes','Ronald Methot','Andrew Little','Joshua Whalley']),

-- ATC4 Watkins Glen International, 2022-05-02
(45751712, 1, 'race', 1, 2, '4', $t$Chris Uglietta on the left, side by side with Aaron La. La holds his line by the curb, Uglietta moves right and gets clipped. Minor netcode. Racing Incident.$t$, array['Chris Uglietta','Aaron La']),
(45751712, 1, 'race', 2, 2, '5', $t$Justin T Rhodes is mid-track with Jon Lauzon behind. Lauzon dives right, hops the curb and understeers into Rhodes' right rear; Rhodes saves it but loses a few seconds. Lauzon: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Jon Lauzon','Justin T Rhodes']),
(45751712, 1, 'race', 3, 10, '1', $t$Wiley Cox squeezes as close to David Bauer as possible under braking, clips his right rear and is spun, damaging and slowing Bauer. Cox: Tier 4 penalty, +5 seconds, +1 point.$t$, array['Wiley Cox','David Bauer2']),
(45751712, 1, 'race', 4, 12, 'Bus Stop', $t$Agust Blondal hugs the left of the straight; Chris Uglietta drifts left and pinches him. They crash into the bus stop, collecting Ray Bartnikowski, who fails to hold his brakes and collects Wiley Cox and Daniel Cedeno. Uglietta and Bartnikowski: Tier 3 penalty, +10 seconds, +1 point.$t$, array['Chris Uglietta','Agust Blondal','Ray Bartnikowski','Wiley Cox','Daniel Cedeno']),
(45751712, 1, 'race', 5, 15, '1', $t$Cody Hunley, Jacob Whalley and Justin Rhodes are three wide into T1. Whalley pinches Hunley onto the curb at the apex; Hunley clips Whalley, who is spun. Racing Incident.$t$, array['D Cody Hunley','Jacob Whalley','Justin T Rhodes']),
(45751712, 1, 'race', 6, 46, '6', $t$Slugnificent and Jorge Zuñiga exit side by side. Zuñiga runs a car's width over the exit curb and cuts back just before its end, contacting Slug's right side and spinning him. Both hit the incident limit. Racing Incident.$t$, array['Robert Abrams','Jorge Zuñiga']),

-- ATC4 Brands Hatch Circuit, 2022-05-09
(45873587, 1, 'race', 1, 1, '3-4', $t$Slugnificent and Jerome B. bang doors through T3 and go two wide into T4 with Francois S. right behind. Francois follows Slug inside while Jerome cuts down; Jerome almost spins and is hit by James C. Result: Racing Incident.$t$, array['Robert Abrams','Jérôme Bajulaz','Francois Shink','James D Carr']),
(45873587, 1, 'race', 2, 1, '9', $t$Cody H. tries to pass Aaron L. in the final corner on the curb while Aaron squeezes him; minor contact. Result: Racing Incident.$t$, array['D Cody Hunley','Aaron La']),
(45873587, 2, 'race', 3, 1, '1', $t$Dom S. brakes later than Johnathan B. into T1, gets significant overlap on the right curb; Bear cuts down, is clipped and spins off. Result: Racing Incident.$t$, array['Dom Savio','Johnathan Bear']),
(45873587, 2, 'race', 4, 1, '5', $t$Gurkan D. and Agust B. are two wide down the back straight; Gurkan tries to duck behind as Agust brakes early, and Agust is spun into the runoff. Demir: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Gurkan Demir','Agust Blondal']),
(45873587, 2, 'race', 5, 3, '1', $t$Jonathan B. and Brandon S. are two wide into T1. Jonathan goes too deep on the inside and hits Brandon, sending him into the barrier. Bear: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Johnathan Bear','Brandon Shelton2']),
(45873587, 2, 'race', 6, 3, '2', $t$Justin R. brakes late behind a defending Cody H. into T2 and Cody is spun into the barrier. Result: Racing Incident.$t$, array['Justin T Rhodes','D Cody Hunley']),
(45873587, 2, 'race', 7, 3, '2', $t$Ray B. takes a very wide line into T2 and Dom S. hugs the inside; Ray cuts down to the apex and they touch. Result: Racing Incident.$t$, array['Ray Bartnikowski','Dom Savio']),
(45873587, 2, 'race', 8, 9, '9', $t$Logan M. has overlap on James C. on the outside, tucks in behind for the straight and is struck by Matthew R. Both continue. Rzepka: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Matthew Rzepka','Logan McKinzie','James D Carr']),
(45873587, 3, 'race', 9, 0, 'Pace lap', $t$Wojciech S. is around 25 km/h faster than the leaders as the pack goes and hits Francois S.'s rear bumper. Result: Racing Incident. Please watch your speed on pace laps.$t$, array['Wojciech Swirydowicz','Francois Shink']),
(45873587, 3, 'race', 10, 1, '1', $t$Jake A. is late on the brakes into T1 and hits Ray B. heavily. Ray spins into the wall and back onto the track, collecting Agust B.; Cody H. is blocked. Achee: T2 penalty, +20 seconds, +2 penalty points, disqualified from the next qualifying entered.$t$, array['Jake Achée','Ray Bartnikowski','Agust Blondal','D Cody Hunley']),
(45873587, 3, 'race', 11, 1, '2', $t$The pack is bunched into T2. Slug dives inside and is hit from behind by Jon L., forcing Slug into James C., who has suspension damage for the rest of the race. Lauzon: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Jon Lauzon','Robert Abrams','James D Carr']),
(45873587, 3, 'race', 12, 4, '1', $t$Aaron L. defends the inside with Wiley C. outside; minor contact under braking and Wiley can't stop before the runoff, crashing into the barrier. Result: Racing Incident.$t$, array['Aaron La','Wiley Cox']),
(45873587, 3, 'race', 13, 4, '3', $t$Jon L. goes inside off T3 with James C. just behind. James drives into Jon and sends him into the wall. Carr: T3 penalty, +10 seconds, +1 penalty point.$t$, array['James D Carr','Jon Lauzon']),

-- ATC4 Suzuka International Racing Course, 2022-05-16
(45994378, 1, 'race', 1, 1, 'Start', $t$Jon taps the brakes to keep Woj ahead; accordion effect with Matt, David, Bot and Rhodes. Result: Racing Incident.$t$, array['Jon Lauzon','Wojciech Swirydowicz','Matthew Rzepka','David Bauer2','Logan McKinzie','Justin T Rhodes']),
(45994378, 1, 'race', 2, 1, '15', $t$Ronald Methot catches the green, loses the rear and holds the brakes, collects and continues. Racing incident.$t$, array['Ronald Methot']),
(45994378, 1, 'race', 3, 2, '2', $t$Matt R. is behind Logan M. into T2 with Slug on his right. Slug turns in too hard and bumps Matt; they continue side by side. Result: Racing incident.$t$, array['Robert Abrams','Matthew Rzepka']),
(45994378, 1, 'race', 4, 2, '15', $t$Jon L. loses the rear on the grass, and while trying to save it contacts Alexander Carver-Robbins, which spins Jon into Francois. Lauzon: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Jon Lauzon','Alex Carver','Francois Shink']),
(45994378, 1, 'race', 5, 10, '1', $t$Jon L. gets too close, misjudges the braking point and slams into Shaun Gurd, sending both wide. Jon parks; Shaun continues with a drive-through. Lauzon: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Jon Lauzon','Shaun Gurd']),
(45994378, 1, 'race', 6, 12, '16', $t$Aaron La brakes late and hits Justin Rhodes hard; Daniel E Smith does the same to Aaron. All three continue. Result: Racing Incident.$t$, array['Aaron La','Justin T Rhodes','Daniel E Smith']),
(45994378, 1, 'race', 7, 23, '1', $t$Slug and Jerome B. are two wide into T1; Slug goes around the outside and squeezes Jerome at the second apex, minor contact. Result: Racing Incident.$t$, array['Robert Abrams','Jérôme Bajulaz']),
(45994378, 1, 'race', 8, 24, '15', $t$Francois S. and Dom S. are level into 130R; they bump doors and Francois is forced off track. Result: Racing Incident.$t$, array['Francois Shink','Dom Savio']),
(45994378, 1, 'race', 9, 25, '13', $t$Matt Rzepka goes inside Jerome with significant overlap; Jerome turns in and Matt is a little late turning, they touch and Jerome slides. Both recover. Result: Racing Incident.$t$, array['Matthew Rzepka','Jérôme Bajulaz']),

-- ATC4 Long Beach Street Circuit, 2022-05-23
(46120723, 1, 'race', 1, 1, '2', $t$Justin R. tries to go two wide through the fountain curve with David B., takes a sharp line and spins David, setting off a chain reaction that collects 7 cars. Rhodes: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Justin T Rhodes','David Bauer2']),
(46120723, 1, 'race', 2, 3, '11', $t$Jake A. turns in early for the hairpin and is slow out; Jon L. tries to cross him over without room and they bump. Result: Racing incident.$t$, array['Jake Achée','Jon Lauzon']),
(46120723, 2, 'race', 3, 1, 'Start', $t$Aaron L. comes off the hairpin flat out as Ray B. slows for the pack, and spins Ray into the wall. La: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Aaron La','Ray Bartnikowski']),
(46120723, 2, 'race', 4, 1, '1', $t$The pack bunches into T1 and Daniel S. doesn't slow enough, spinning Justin R. and causing light contact with 3-4 cars. Smith: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Daniel E Smith','Justin T Rhodes']),
(46120723, 2, 'race', 5, 1, '2', $t$Francois S. tries the fountain curve two wide; Gurkan D. squeezes to the apex and is spun. Shink: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Francois Shink','Gurkan Demir']),
(46120723, 2, 'race', 6, 1, '2', $t$David B. tries the fountain curve 3 wide with Jon L. and Ronald M., bumping both and forcing Jon wide and Ronald over the flowers. Bauer: T4 penalty, +5 seconds, +1 penalty point.$t$, array['David Bauer2','Jon Lauzon','Ronald Methot']),
(46120723, 2, 'race', 7, 2, '1', $t$Shawn G. goes too deep on the brakes, hits the tire barrier, collects 2 cars and slows a 3rd. Gurd: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Shaun Gurd']),
(46120723, 2, 'race', 8, 6, '4', $t$Wojciech S. gets a better exit than Jorge Z. through T2-3; Jorge has no overlap into T4, understeers into Woj and spins him. Jorge tows. Zuñiga: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Jorge Zuñiga','Wojciech Swirydowicz']),
(46120723, 3, 'race', 9, 1, 'Start', $t$Ray B., Justin R. and David B. are well ahead of the pack at the green. Ray and Justin slow up; David does not and gains 7 positions by T1. Please mind your gaps on the start.$t$, array['David Bauer2','Ray Bartnikowski','Justin T Rhodes']),
(46120723, 3, 'race', 10, 1, '2', $t$Gurkan D. has overlap on the right of James C. into T2; James cuts down and is spun into the wall. Result: Racing Incident.$t$, array['James D Carr','Gurkan Demir']),
(46120723, 3, 'race', 11, 1, '5', $t$Dom S. and Justin R. are two wide through T5; Justin leaves no room outside and Dom is forced into the wall and tows. Rhodes: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Justin T Rhodes','Dom Savio']),
(46120723, 3, 'race', 12, 1, '5', $t$Spencer C. is too deep on the brakes and slams into Jon L., who hits the tire barrier and tows. Spencer crosses the track and collects two more cars. Cockayne: T2 penalty, +20 seconds, +2 penalty points, disqualification from the next qualifying entered.$t$, array['Spencer Cockayne','Jon Lauzon','Anthony Ferrante']),
(46120723, 3, 'race', 13, 2, '4', $t$Jerome B. pushes Matt R.'s bumper wide at the apex, then hits his RR and spins him, causing a chain reaction behind. Bajulaz: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Jérôme Bajulaz','Matthew Rzepka']),
(46120723, 3, 'race', 14, 3, '7', $t$Slug hits the wall entering T7 and bounces into the tire barrier, collecting 2 cars; Jerome B. tows. Slug: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Robert Abrams','Jérôme Bajulaz']),

-- ATC4 Daytona International Speedway, 2022-05-30
(46244742, 1, 'race', 1, 1, '2', $t$Francois S. is held up outside T1; Slug tries to squeeze around the outside of T2 on the curb without overlap and Francois is spun into the wall. Slugnificent: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Robert Abrams','Francois Shink']),
(46244742, 1, 'race', 2, 1, '13', $t$Shaun G. bumps Wiley C. under braking for T13, can't slow enough and tags Dan S.; Wiley is collected too. Result: Racing Incident.$t$, array['Shaun Gurd','Wiley Cox','Daniel E Smith']),
(46244742, 1, 'race', 3, 2, '1', $t$Jon L. and Chris U. are two wide into T1; Chris tucks behind, slows and turns in, Slug taps his rear and spins him into the pit wall, collecting David B. Result: Racing Incident.$t$, array['Chris Uglietta','Robert Abrams','Jon Lauzon','David Bauer2']),
(46244742, 1, 'race', 4, 4, '1', $t$Dom S. outside Justin R. into T1 takes a wide line as Ronald M. dives inside; Dom is spun into the wall, collecting Matt R. Result: Racing Incident.$t$, array['Dom Savio','Justin T Rhodes','Ronald Methot','Matthew Rzepka']),
(46244742, 1, 'race', 5, 4, '2', $t$James Carr splits Matt Rzepka and Dom Savio and clips Dom into the grass; Dom loses 2 places. Result: Racing Incident.$t$, array['James D Carr','Dom Savio','Matthew Rzepka']),
(46244742, 1, 'race', 6, 4, '13', $t$Matt R. doesn't brake enough into T13 and hits Shaun G., spinning him into the wall. Rzepka: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Matthew Rzepka','Shaun Gurd']),
(46244742, 1, 'race', 7, 8, '13', $t$Chris U. brakes later than Agust B. into T13, bumps him wide, then dives inside and they touch. Result: Racing Incident.$t$, array['Chris Uglietta','Agust Blondal']),
(46244742, 2, 'race', 8, 1, '4', $t$Jake A. is too late on the brakes into T4, spins Spencer C., stops mid-track and collects Francois S. Achée: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Jake Achée','Spencer Cockayne','Francois Shink']),
(46244742, 2, 'race', 9, 2, '5', $t$Slug gets significant overlap on Jerome B. into T5; they bump on exit and Slug's suspension breaks. Result: Racing Incident.$t$, array['Robert Abrams','Jérôme Bajulaz']),
(46244742, 2, 'race', 10, 3, '1', $t$Logan M. brakes too late behind Jerome B. into T1 and tags his rear; Logan spins into the tire barrier and collects 2 cars. McKinzie: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Logan McKinzie','Jérôme Bajulaz']),
(46244742, 2, 'race', 11, 4, '13', $t$Francois S., Matt R., Wiley C. and Dom S. are 2x2 into T13. Wiley goes a bit wide on entry, bumps Dom into the wall, then hits Francois' rear and spins him over the first curb. Tier 4 penalty for Wiley; appeal approved, demoted to Racing Incident.$t$, array['Wiley Cox','Dom Savio','Francois Shink','Matthew Rzepka']),
(46244742, 3, 'race', 12, 1, '4', $t$Logan M. is too late on the brakes into T4, dives inside Spencer C. and spins him. McKinzie: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Logan McKinzie','Spencer Cockayne']),
(46244742, 3, 'race', 13, 1, '13', $t$Shaun G. is too late on the brakes into T13 and spins Aaron L. into the wall. Gurd: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Shaun Gurd','Aaron La']),
(46244742, 3, 'race', 14, 4, '4', $t$Dom S. passes Shaun G. into T4 too late on the brakes, understeers into Shaun and spins into the tire wall. Result: Racing Incident.$t$, array['Dom Savio','Shaun Gurd']),
(46244742, 3, 'race', 15, 4, '13', $t$David B. and Logan M. are two wide into T13; David hops the entry curb and bumps Logan wide, and David's slowdown collects two more cars. Bauer: T3 penalty, +10 seconds, +1 penalty point.$t$, array['David Bauer2','Logan McKinzie']),
(46244742, 3, 'race', 16, 5, '4', $t$Logan M., serving a slowdown off line outside T4, is closed on quickly by Ronald, who spins avoiding him and collects David B. into the wall. Result: Racing Incident.$t$, array['Logan McKinzie','Ronald Methot','David Bauer2']),
(46244742, 3, 'race', 17, 10, '3', $t$Jon Lauzon brakes late on the inside of Justin Rhodes and runs deep; Justin turns in and they touch. All carry on. Result: Racing Incident.$t$, array['Jon Lauzon','Justin T Rhodes']),
(46244742, 3, 'race', 18, 12, '3', $t$Logan M. is ahead of Chris U. on the defensive line; Chris hits him, stays on the gas and pushes him into a spin. Uglietta: T4 penalty, +5 seconds, +1 penalty point.$t$, array['Chris Uglietta','Logan McKinzie']),
(46244742, 3, 'race', 19, 15, '9', $t$Shaun G. and Spencer C. are two wide into the Bus Stop. Spencer goes deep, catches the grass and spins into Shaun. Cockayne: T3 penalty, +10 seconds, +1 penalty point.$t$, array['Spencer Cockayne','Shaun Gurd']),

-- ATC4 Road America, 2022-06-06 (the first incident is in qualifying)
(46371294, 1, 'qualifying', 1, 1, '14', $t$Qualifying: Shaun Gurd gets on the grass at T13a, goes well wide and rejoins in front of Jon; Shaun, Jon and Agust collide and all tow. Gurd: Tier 3 penalty, 10 second penalty, 1 point added to license.$t$, array['Shaun Gurd','Jon Lauzon','Agust Blondal']),
(46371294, 1, 'race', 2, 2, '11', $t$Daniel C brakes late in a congested group and hits Wiley C's bumper, sending him into the grass and wall; Wiley limps to the pits. Cedeno: Tier 3 penalty, 10 second penalty, 1 point added to license.$t$, array['Daniel Cedeno','Wiley Cox']),
(46371294, 1, 'race', 3, 2, '11', $t$James C follows the bunched group and is later on the brakes than Ray B, hitting his bumper and sending him into the grass and wall; Ray continues with damage. Carr: Tier 3 penalty, 10 second penalty, 1 point added to license.$t$, array['James D Carr','Ray Bartnikowski']),
(46371294, 1, 'race', 4, 4, '1', $t$Shaun G pulls inside Daniel C without overlap and brakes hard, tapping Daniel's bumper; Daniel saves it. Racing Incident.$t$, array['Shaun Gurd','Daniel Cedeno']),
(46371294, 1, 'race', 5, 4, '3', $t$Shaun G is slow out of the previous corner and Jon gets alongside; Shaun collides with Jon, who hits the wall with significant damage. Gurd: Tier 3 penalty, 10 second penalty, 1 point added to license.$t$, array['Shaun Gurd','Jon Lauzon']),
(46371294, 1, 'race', 6, 5, '12', $t$Dom S goes late on the brakes and taps Gurkan D's bumper, sending him deep; both carry on. Savio: Tier 4 penalty, 5 second penalty, 1 point added to license.$t$, array['Dom Savio','Gurkan Demir']);

insert into _pen (ss, n, driver, secs, pp, warn, appeal, a_secs, a_pp, blue) values
(39143956, 6, 'Gergo Toth', 30, 3, false, null, null, null, false),
(39143956, 7, 'Alan Centeno-Valadez', 10, 1, false, null, null, null, false),
(39208734, 4, 'Jérôme Bajulaz', 10, 1, false, null, null, null, false),
(39325191, 1, 'Agust Blondal', 5, 1, false, null, null, null, false),
(41959567, 1, 'Jérôme Bajulaz', 5, 1, false, null, null, null, false),
(41959567, 2, 'Francois Shink', 5, 1, false, null, null, null, false),
(41959567, 3, 'Jérôme Bajulaz', null, 0, true, null, null, null, false),
(41959567, 5, 'Daniel Cedeno', 5, 1, false, null, null, null, false),
(42270814, 2, 'Francois Shink', 5, 1, false, null, null, null, false),
(42270814, 4, 'Jérôme Bajulaz', 5, 1, false, null, null, null, false),
(42471267, 1, 'Logan McKinzie', null, 2, false, null, null, null, false),
(42634443, 2, 'Jorge Zuñiga', 5, 1, false, null, null, null, false),
(42634443, 3, 'Robert Abrams', 5, 1, false, null, null, null, false),
(42634443, 4, 'Daniel Cedeno', 10, 1, false, null, null, null, false),
(42634443, 6, 'Daniel Cedeno', 5, 1, false, null, null, null, false),
(42634443, 7, 'J.B. DeJeu', 5, 1, false, null, null, null, false),
(42891324, 1, 'Logan McKinzie', 5, 1, false, null, null, null, false),
(43010908, 2, 'Wiley Cox', 10, 1, false, null, null, null, false),
(43010908, 4, 'Agust Blondal', 10, 1, false, null, null, null, false),
(43010908, 5, 'Jon Doble', 10, 1, false, null, null, null, false),
(43010908, 6, 'Logan McKinzie', 10, 1, false, null, null, null, false),
(43271570, 1, 'Richard Tam', 5, 1, false, null, null, null, false),
(43271570, 6, 'Logan McKinzie', 5, 1, false, null, null, null, false),
(43271570, 7, 'Jérôme Bajulaz', 5, 1, false, null, null, null, false),
(43399893, 2, 'Jorge Zuñiga', 5, 1, false, null, null, null, false),
(43399893, 3, 'Alex Penn', 10, 1, false, null, null, null, false),
(43656090, 2, 'Jorge Zuñiga', 10, 1, false, null, null, null, false),
(43656090, 3, 'Steven McLendon', 5, 1, false, null, null, null, false),
(43656090, 4, 'Jonathan Strahl', 5, 1, false, null, null, null, false),
(43787153, 2, 'Jérôme Bajulaz', 10, 1, false, null, null, null, false),
(43787153, 3, 'Wiley Cox', 5, 1, false, null, null, null, false),
(43787153, 5, 'J.B. DeJeu', 5, 1, false, null, null, null, false),
(43787153, 8, 'Wiley Cox', 5, 1, false, null, null, null, false),
(43787153, 9, 'Logan McKinzie', 10, 1, false, null, null, null, false),
(43787153, 13, 'Mark Darnell', 5, 1, false, null, null, null, false),
(44040596, 3, 'Mark Darnell', 5, 1, false, null, null, null, false),
(44040596, 4, 'Francois Shink', 10, 1, false, 'After an appeal and additional review, this incident was changed from a Tier 4 penalty to a Racing Incident.', null, 0, false),
(44178267, 1, 'Jon Lauzon', 5, 1, false, null, null, null, false),
(44178267, 8, 'Eric Statzer', 10, 1, false, null, null, null, false),
(44885568, 1, 'Randall Ruggles', 10, 1, false, null, null, null, false),
(44885568, 3, 'Ray Bartnikowski', 20, 2, false, null, null, null, false),
(44885568, 4, 'Shaun Gurd', 10, 1, false, null, null, null, false),
(45010088, 1, 'Eric Statzer', 10, 1, false, null, null, null, false),
(45010088, 3, 'Adrian Fedorowski', 5, 1, false, null, null, null, false),
(45010088, 4, 'Kaleb  King', 10, 1, false, null, null, null, false),
(45134374, 4, 'David Bauer2', 5, 1, false, null, null, null, false),
(45134374, 6, 'Eric Statzer', 10, 1, false, null, null, null, false),
(45134374, 9, 'Francois Shink', 10, 1, false, null, null, null, false),
(45134374, 10, 'Randall Ruggles', 10, 1, false, null, null, null, false),
(45134374, 12, 'Wiley Cox', 10, 1, false, null, null, null, false),
(45134374, 13, 'David Brenner', null, 1, false, null, null, null, true),
(45134374, 14, 'Jérôme Bajulaz', 20, 2, false, null, null, null, false),
(45134374, 15, 'Shaun Gurd', 5, 1, false, null, null, null, false),
(45134374, 16, 'Randall Ruggles', 5, 1, false, null, null, null, false),
(45134374, 17, 'Joshua Whalley', 10, 1, false, null, null, null, false),
(45258302, 1, 'Alex Carver', 5, 1, false, null, null, null, false),
(45381528, 1, 'Wiley Cox', 10, 1, false, null, null, null, false),
(45381528, 3, 'Joshua Whalley', 5, 1, false, null, null, null, false),
(45381528, 4, 'Joshua Whalley', 5, 1, false, null, null, null, false),
(45381528, 5, 'Agust Blondal', 20, 2, false, null, null, null, false),
(45381528, 7, 'Daniel Cedeno', 5, 1, false, null, null, null, false),
(45381528, 8, 'Joshua Whalley', 10, 1, false, null, null, null, false),
(45381528, 9, 'Robert Abrams', 10, 1, false, null, null, null, false),
(45504246, 2, 'Wiley Cox', 5, 1, false, null, null, null, false),
(45504246, 3, 'Eric Statzer', 5, 1, false, null, null, null, false),
(45630832, 1, 'Aaron La', 5, 1, false, null, null, null, false),
(45630832, 3, 'Dom Savio', 5, 1, false, null, null, null, false),
(45630832, 4, 'Johnathan Bear', 10, 1, false, null, null, null, false),
(45630832, 6, 'Spencer Cockayne', 5, 1, false, null, null, null, false),
(45630832, 7, 'D Cody Hunley', 10, 1, false, null, null, null, false),
(45630832, 8, 'Spencer Cockayne', 5, 1, false, null, null, null, false),
(45630832, 12, 'Johnathan Bear', 5, 1, false, null, null, null, false),
(45630832, 13, 'Robert Abrams', 5, 1, false, null, null, null, false),
(45630832, 15, 'Justin T Rhodes', 5, 1, false, null, null, null, false),
(45630832, 16, 'Justin T Rhodes', 5, 1, false, null, null, null, false),
(45751712, 2, 'Jon Lauzon', 5, 1, false, null, null, null, false),
(45751712, 3, 'Wiley Cox', 5, 1, false, null, null, null, false),
(45751712, 4, 'Chris Uglietta', 10, 1, false, null, null, null, false),
(45751712, 4, 'Ray Bartnikowski', 10, 1, false, null, null, null, false),
(45873587, 4, 'Gurkan Demir', 5, 1, false, null, null, null, false),
(45873587, 5, 'Johnathan Bear', 10, 1, false, null, null, null, false),
(45873587, 8, 'Matthew Rzepka', 5, 1, false, null, null, null, false),
(45873587, 10, 'Jake Achée', 20, 2, false, null, null, null, false),
(45873587, 11, 'Jon Lauzon', 5, 1, false, null, null, null, false),
(45873587, 13, 'James D Carr', 10, 1, false, null, null, null, false),
(45994378, 4, 'Jon Lauzon', 10, 1, false, null, null, null, false),
(45994378, 5, 'Jon Lauzon', 5, 1, false, null, null, null, false),
(46120723, 1, 'Justin T Rhodes', 10, 1, false, null, null, null, false),
(46120723, 3, 'Aaron La', 10, 1, false, null, null, null, false),
(46120723, 4, 'Daniel E Smith', 5, 1, false, null, null, null, false),
(46120723, 5, 'Francois Shink', 5, 1, false, null, null, null, false),
(46120723, 6, 'David Bauer2', 5, 1, false, null, null, null, false),
(46120723, 7, 'Shaun Gurd', 5, 1, false, null, null, null, false),
(46120723, 8, 'Jorge Zuñiga', 5, 1, false, null, null, null, false),
(46120723, 11, 'Justin T Rhodes', 10, 1, false, null, null, null, false),
(46120723, 12, 'Spencer Cockayne', 20, 2, false, null, null, null, false),
(46120723, 13, 'Jérôme Bajulaz', 5, 1, false, null, null, null, false),
(46120723, 14, 'Robert Abrams', 10, 1, false, null, null, null, false),
(46244742, 1, 'Robert Abrams', 10, 1, false, null, null, null, false),
(46244742, 6, 'Matthew Rzepka', 10, 1, false, null, null, null, false),
(46244742, 8, 'Jake Achée', 10, 1, false, null, null, null, false),
(46244742, 10, 'Logan McKinzie', 10, 1, false, null, null, null, false),
(46244742, 11, 'Wiley Cox', 5, 1, false, 'Appeal approved: demoted from Tier 4 to Racing Incident.', null, 0, false),
(46244742, 12, 'Logan McKinzie', 5, 1, false, null, null, null, false),
(46244742, 13, 'Shaun Gurd', 10, 1, false, null, null, null, false),
(46244742, 15, 'David Bauer2', 10, 1, false, null, null, null, false),
(46244742, 18, 'Chris Uglietta', 5, 1, false, null, null, null, false),
(46244742, 19, 'Spencer Cockayne', 10, 1, false, null, null, null, false),
(46371294, 1, 'Shaun Gurd', 10, 1, false, null, null, null, false),
(46371294, 2, 'Daniel Cedeno', 10, 1, false, null, null, null, false),
(46371294, 3, 'James D Carr', 10, 1, false, null, null, null, false),
(46371294, 5, 'Shaun Gurd', 10, 1, false, null, null, null, false),
(46371294, 6, 'Dom Savio', 5, 1, false, null, null, null, false);

-- Every name must match exactly one driver who raced that round, and every penalty must point at a listed
-- incident.
do $$
declare v_bad text;
begin
  select string_agg(distinct x.name, ', ') into v_bad
  from (select unnest(involved) as name from _inc union select driver from _pen) x
  where (select count(*) from public.drivers d where d.name = x.name) <> 1;
  if v_bad is not null then
    raise exception 'Names that do not match exactly one driver: %', v_bad;
  end if;

  select string_agg(distinct x.ss || ' ' || x.name, ', ') into v_bad
  from (select ss, unnest(involved) as name from _inc union select ss, driver from _pen) x
  join public.drivers d on d.name = x.name
  where not exists (
    select 1 from public.race_score_results r where r.subsession_id = x.ss and r.driver_id = d.id
  );
  if v_bad is not null then
    raise exception 'Drivers not in that round''s results: %', v_bad;
  end if;

  if exists (select 1 from _pen p where not exists (select 1 from _inc i where i.ss = p.ss and i.n = p.n)) then
    raise exception 'A penalty points at an incident that is not listed';
  end if;
end $$;

-- One row per penalised driver, or one driverless row for an incident with no penalty.
create temp table _rows on commit drop as
select gen_random_uuid() as id, i.ss, i.race, i.sess, i.n, i.lap, i.turn, i.descr, i.involved,
       d.id as driver_id, p.secs, coalesce(p.pp, 0) as pp, coalesce(p.warn, false) as warn,
       p.appeal, p.a_secs, p.a_pp, coalesce(p.blue, false) as blue
from _inc i
left join _pen p on p.ss = i.ss and p.n = i.n
left join public.drivers d on d.name = p.driver;

insert into public.penalties
  (id, subsession_id, race_number, session_type, driver_id, incident_number, lap, turn, description,
   time_penalty_seconds, points_penalty, penalty_points, is_warning,
   is_appealed, appeal_result, appeal_time_penalty_seconds, appeal_points_penalty, appeal_penalty_points)
select id, ss, race, sess, driver_id, n::text, lap, turn, descr, secs, 0, pp, warn,
       appeal is not null, appeal, a_secs, 0, coalesce(a_pp, 0)
from _rows;

insert into public.penalty_involved_drivers (penalty_id, driver_id)
select r.id, d.id
from _rows r
cross join lateral unnest(r.involved) as x(name)
join public.drivers d on d.name = x.name;

insert into public.penalty_offense_links (penalty_id, offense_id)
select r.id, o.id
from _rows r
join public.penalty_offenses o
  on o.name = case when r.blue then 'Impeding under blue flags' else 'At fault for incident' end
where r.driver_id is not null;

commit;
