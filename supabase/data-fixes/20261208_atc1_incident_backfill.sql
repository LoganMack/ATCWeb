-- Backfill ATC1's steward incident reviews (Feb to May 2021) from the league's old Discord posts.
--
-- What was wrong: ATC1 was raced before the site had incidents, so none of its 12 reviewed rounds
-- (Laguna Seca had no review) list any incidents or penalties, and its results are iRacing's raw order.
--
-- What this does: adds each reviewed incident as a posted penalty row, the way the ATC11 backfill did:
--   * one row per penalised driver, with the post's own time penalty (Tier 3 = +10 s and 1 penalty point,
--     Tier 2 = +30 s and 2 penalty points), linked to "At fault for incident";
--   * incidents with no penalty (solo spins, racing incidents, no fault) as one row with no driver;
--   * every row lists the drivers involved. Nicknames were matched by the owner (2026-12-08):
--     Slug = Robert Abrams, Bot14 = Logan McKinzie, Volksdragon = Wiley Cox, Crashdor = Andrew Benagh,
--     beanz = Benjamin Forster, ThatGuy = Jon Lauzon.
-- The 4/11 post titled "Tsukuba Review" is Okayama (Corbin and Sam raced only there); the untitled 3/17
-- post is Tsukuba. Summit Point uses the fuller 2/17 repost. General stewards' notes are left out.
--
-- The scoring and round stats triggers re-score each round on insert, so the time penalties can move
-- finishing positions and ATC1 standings.
--
-- Safe to re-run: it stops without changes if any ATC1 round already has a penalty row.

begin;

do $$
begin
  if exists (
    select 1 from public.penalties p
    join public.curated_rounds cr on cr.subsession_id = p.subsession_id
    join public.seasons s on s.id = cr.season_id
    where s.name = 'ATC1'
  ) then
    raise exception 'ATC1 already has penalty rows; this backfill has been applied';
  end if;
end $$;

create temp table _inc (
  ss bigint, race int, n int, lap int, turn text, descr text, involved text[]
) on commit drop;

create temp table _pen (ss bigint, n int, driver text, secs numeric, pp int) on commit drop;

insert into _inc values
-- Charlotte Motor Speedway (Roval), 2021-02-02
(37205013, 1, 1, 2, 'Bus Stop', $t$Coming into the bus stop, Wiley brakes too late and dives to the apex, impacting Slug (Rob). Slug spins and hits the outside wall. Both rejoin the track and continue. For this incident, Wiley will receive a Tier 3 penalty of +10 seconds (Incident as a result of driver mistake, equipment failure, or otherwise non-malicious contact).$t$, array['Wiley Cox','Robert Abrams']),
(37205013, 1, 2, 33, 'Last chicane', $t$Driving into the last corner, Andrew is ahead of Wiley. Andrew takes a wild line into the last corner, seemingly to intentionally knock over as many cones as possible. After performing this maneuver, Andrew then rejoins the track in the apex of the last chicane, impacting Wiley. They both spin and continue. For this incident, Andrew will be assessed a Tier 2 penalty of +30 seconds (Incident as a result of reckless driving). It is reminded that this sort of reckless driving will not be tolerated in this league. While we are here for fun, we are also here for competitive racing. League sessions still fall under the iRacing sporting code.$t$, array['Andrew Benagh','Wiley Cox']),
(37205013, 1, 3, 47, 'Bus Stop', $t$Entering the bus stop, Andrew and Mark are neck and neck. They both brake late, and attempt to go two wide through the chicane. Upon exit of the corner, Andrew expects Mark to take the line on the painted surface of the track, but Mark stays up above the apron and as a result, Andrew impacts his door. This incident has been determined to have no fault, and no penalty will be issued.$t$, array['Andrew Benagh','Mark Darnell']),
(37205013, 1, 4, 60, 'Bus Stop', $t$Coming out of NASCAR turn 2, Wiley has a run on Mark in front of him. Wiley makes his intent clear very early to stick to the middle of the track. Mark makes a late move to the inside and both begin braking. Because of the maneuver made by Mark, Wiley has to take a compromised line through the bus stop chicane. The two nearly collide and continue racing. Because there was no contact during this incident, and because Wiley was a bit too far back to force a two wide corner, the incident will be assessed no penalty.$t$, array['Wiley Cox','Mark Darnell']),

-- Summit Point Raceway, 2021-02-09
(37324062, 1, 1, 0, '1', $t$The pack bunches up. The cars get to the braking zone, at which point Murphdog gets loose and contacts Slug's door, causing him to spin off the track to the right. Murphdog is left sideways on the track after this, blocking any way for Shawn to get through. All cars continue driving. For this incident, Murphdog will receive a Tier 3 penalty of +10 seconds (incident as a result of driver mistake).$t$, array['Murphy Nichols','Robert Abrams','Shawn Fohs']),
(37324062, 1, 2, 1, '10', $t$Approaching the final turn, Slug, beanz and JoeCam are all battling for 6th position. Slug and beanz get a better drive off the previous corner and stick to the inside of the track, passing JoeCam on the inside. As they head into the braking zone, Slug impacts the bumper of beanz, sending him into the outside barrier. Slug and JoeCam continue driving, with beanz rejoining the track shortly after. For this incident, Slug will be given a Tier 3 penalty of +10 seconds (incident as a result of a driver mistake).$t$, array['Robert Abrams','Benjamin Forster','Joe Camilleri']),
(37324062, 1, 3, 3, '3', $t$Joe catches some of the grass on the outside entry and spins.$t$, array['Joe Camilleri']),
(37324062, 1, 4, 4, '1', $t$Shawn loses control under braking and spins.$t$, array['Shawn Fohs']),
(37324062, 1, 5, 5, '5', $t$Crashdor catches some inside curb on the inside of the corner, which causes him to lose control of the braking for T6. He slides through the grass and rejoins the track after turn 9.$t$, array['Andrew Benagh']),
(37324062, 1, 6, 16, '3-4', $t$JoeCam goes off in the sand in turn 3, which causes him to get loose into turn 4. He goes into the grass runoff and rejoins.$t$, array['Joe Camilleri']),
(37324062, 1, 7, 29, '1', $t$Bot and Francois are fighting for P1. They are 2 wide down the straightaway and both brake for T1. As they are braking, Bot moves down to the inside of the track, which forces Francois to take a compromised line over the inside curb. Francois catches the curb and runs into Bot's RF and pushes him off the track. Had Bot given more room to the outside of the track, Francois wouldn't have hit him and they would have been able to continue. This incident has been determined to have equal fault and will not be assessed a penalty.$t$, array['Logan McKinzie','Francois Shink']),
(37324062, 1, 8, 30, '7-8', $t$Slug misjudges Crashdor's entry speed into 8 and gives him a nudge.$t$, array['Robert Abrams','Andrew Benagh']),
(37324062, 1, 9, 31, '1', $t$Slug and Crashdor are 2 wide through T1, with the blue flag waving. They brake at the same time, but Slug's car gets loose in the inside bumps, and impacts Crashdor, sending him off the track. For this incident, Slug will be given a Tier 3 penalty of +10 seconds. While Slug did make a mistake here, he had been trying to pass Crashdor since T1 of the previous lap. Drivers are reminded that the iRacing sporting code on blue flags does apply in our races.$t$, array['Robert Abrams','Andrew Benagh']),
(37324062, 1, 10, 31, '10', $t$Crashdor gets loose on the inside curb with Francois behind. This causes him to lose it on exit and impact the tire wall. He gets stuck and has to tow.$t$, array['Andrew Benagh']),
(37324062, 1, 11, 33, '6', $t$JoeCam spins in the outside sand and impacts the tire wall on the inside of the track.$t$, array['Joe Camilleri']),
(37324062, 1, 12, 37, '1', $t$Shawn gets loose on the inside bumps of the turn, and goes off into the runoff. He rejoins the track on the racing line, and impacts Crashdor, spinning them both. For this incident, Shawn will be given a Tier 3 penalty of +10 seconds.$t$, array['Shawn Fohs','Andrew Benagh']),

-- Watkins Glen International (Boot), 2021-02-16: Heat 1, Heat 2, Feature
(37445019, 1, 1, 1, '9', $t$Spencer goes wide and hits the tire wall on the exit of the corner.$t$, array['Spencer RS Elliott']),
(37445019, 1, 2, 2, 'Bus Stop', $t$Shawn takes an early entry, and cuts the track, scraping the armco on the entry of the chicane.$t$, array['Shawn Fohs']),
(37445019, 1, 3, 4, '7', $t$JoeCam and Mark are two wide through the corner behind Spencer. JoeCam gets on the gas a bit too early and they rub doors.$t$, array['Joe Camilleri','Mark Darnell']),
(37445019, 1, 4, 8, '6', $t$Spencer goes wide and hits the tire wall on the exit of the corner.$t$, array['Spencer RS Elliott']),
(37445019, 2, 5, 2, 'Bus Stop', $t$Shawn gets loose on the entry curb of the bus stop and spins in the right side runoff.$t$, array['Shawn Fohs']),
(37445019, 2, 6, 2, '10-11', $t$Crashdor goes wide on the exit of T10, spinning across the track and hitting the tire wall on the outside of T11, and then the tire wall in the runoff. He attempts to rejoin the track in front of JoeCam and barely gets into the pit entry before they touch.$t$, array['Andrew Benagh','Joe Camilleri']),
(37445019, 2, 7, 3, '5', $t$JoeCam goes wide and hits the tire wall on exit.$t$, array['Joe Camilleri']),
(37445019, 2, 8, 5, '5', $t$JoeCam goes wide and hits the tire wall on exit.$t$, array['Joe Camilleri']),
(37445019, 2, 9, 7, '10', $t$Shawn goes wide on the exit of the corner and spins into the outside tire wall of T11.$t$, array['Shawn Fohs']),
(37445019, 3, 10, 1, 'Bus Stop', $t$Crashdor and Shawn both take the bus stop too fast, and end up in the grass on the outside of the chicane. Crashdor lifts and rejoins the track safely. Meanwhile Shawn continues on the throttle and rejoins the track at an aggressive angle just ahead of Crashdor. He hits Crashdor and sends him into beanz. For this incident, Shawn will be given a Tier 3 penalty of +10 seconds.$t$, array['Shawn Fohs','Andrew Benagh','Benjamin Forster']),
(37445019, 3, 11, 2, '11', $t$JoeCam goes wide and hits the tire wall on the exit of the corner. He spins and ends up in pit road.$t$, array['Joe Camilleri']),
(37445019, 3, 12, 3, '11', $t$Crashdor goes wide and hits the tire wall on the corner exit.$t$, array['Andrew Benagh']),
(37445019, 3, 13, 5, 'Bus Stop', $t$JoeCam gets loose on the entry curb of the bus stop and spins into the grass runoff on the right.$t$, array['Joe Camilleri']),
(37445019, 3, 14, 7, '6', $t$Spencer goes wide and hits the tire wall on corner exit.$t$, array['Spencer RS Elliott']),
(37445019, 3, 15, 12, '9', $t$Crashdor goes wide and hits the tire wall on corner exit.$t$, array['Andrew Benagh']),
(37445019, 3, 16, 14, '7', $t$Spencer misses his braking point into the turn and hits the tire wall in the runoff.$t$, array['Spencer RS Elliott']),

-- Texas Motor Speedway (Legacy 2009 road course), 2021-02-23
(37565626, 1, 1, 5, '4', $t$Slug slides across the track entering the turn just before the braking zone. Jon doesn't have quite enough time to react and gives Slug a bump. They both continue racing.$t$, array['Robert Abrams','Jon Lauzon']),
(37565626, 1, 2, 5, '4', $t$Spencer RS and Agust are two wide and Spencer goes too far into the corner, hitting Agust's door. Agust barely saves a spin and they continue. In the next chicane, Agust and Volksdragon try to go two wide, Agust takes a bit too steep of an angle and forces Volks into the grass. They all continue racing. For this incident, Spencer RS will be given a Tier 3 penalty of +10 seconds.$t$, array['Spencer RS Elliott','Agust Blondal','Wiley Cox']),
(37565626, 1, 3, 6, '3', $t$JoeCam is driving behind Spencer C, JoeCam is late on the brakes and dives inside. The two touch doors and continue racing.$t$, array['Joe Camilleri','Spencer Cockayne']),
(37565626, 1, 4, 6, '7', $t$Spencer RS goes too wide and spins in the dirt on the outside of the corner.$t$, array['Spencer RS Elliott']),
(37565626, 1, 5, 9, '7', $t$Spencer RS gets loose under braking and spins into the inside grass on the entrance of the turn.$t$, array['Spencer RS Elliott']),
(37565626, 1, 6, 12, '7', $t$Spencer C brakes too late and punts JoeCam into the tire wall in the corner runoff. JoeCam tows and retires. For this incident, Spencer C will be given a Tier 3 penalty of +10 seconds.$t$, array['Spencer Cockayne','Joe Camilleri']),
(37565626, 1, 7, 13, '3', $t$Volksdragon is too late on the brakes into the corner, and dives to the outside of Agust. In doing this, he catches a piece of Agust's bumper and they both spin. They both continue driving. For this incident, Volksdragon will be given a Tier 3 penalty of +10 seconds.$t$, array['Wiley Cox','Agust Blondal']),
(37565626, 1, 8, 18, '3', $t$ThatGuy is on the outside of Francois heading into the corner. They touch doors and Francois almost spins but saves, and they all continue.$t$, array['Jon Lauzon','Francois Shink']),
(37565626, 1, 9, 20, 'Tri-Oval', $t$Spencer C hits the outside wall and spins into the infield just outside of pit exit.$t$, array['Spencer Cockayne']),
(37565626, 1, 10, 34, '3', $t$The blue flag is waving for the top 4. While Bot14 is trying to pass on the outside of the turn, he netcodes Agust's front right fender and almost spins. They both continue.$t$, array['Logan McKinzie','Agust Blondal']),
(37565626, 1, 11, 41, '3', $t$Volks goes wide in the corner and spins in the grass on the outside of the exit.$t$, array['Wiley Cox']),

-- Phoenix Raceway (Legacy 2008 road course), 2021-03-02
(37684067, 1, 1, 2, '7', $t$Romain has much more speed than Bot coming off T6. Romain brakes late and dives to the inside, completely hopping over the curb to try to avoid Bot. He hits Bot and almost forces him off the track. The two continue. For this incident, Romain will be given a Tier 3 penalty of +10 seconds.$t$, array['Romain Faux','Logan McKinzie']),
(37684067, 1, 2, 2, '7', $t$Francois is behind Jonathan and doesn't seem to apply enough brake pressure going into T7. He dives to the inside of Jonathan right at the time Jonathan is turning into the apex. Francois catches Jonathan's RR wheel, spinning him. They impact again after the spin and cause a bit of a traffic jam. Everyone continues with Jonathan falling back 2 spots. For this incident, Francois will be given a Tier 3 penalty of +10 seconds.$t$, array['Francois Shink','Jonathan Strahl']),
(37684067, 1, 3, 4, '5', $t$Slug is very close behind JB going into the corner. JB realizes his angle into the apex is a bit too shallow and has to lift to avoid swinging the car too wide on exit. Slug takes the corner correctly and catches JB's right rear bumper. Slug almost spins and the two continue.$t$, array['Robert Abrams','J.B. DeJeu']),
(37684067, 1, 4, 6, '5-7', $t$Spencer RS, Mark, and Agust are all in a close battle through turn 5. Spencer RS and Mark bump doors going three wide through turn 5. They almost go three wide through turns 6 and 7 but Agust lifts before the apex. Spencer RS and Mark bump again in turn 7 and they all continue.$t$, array['Spencer RS Elliott','Mark Darnell','Agust Blondal']),
(37684067, 1, 5, 21, '7', $t$Jonathan brakes too late, hops over the entry curb and hits the wall in the runoff. His engine fails and a tow is required.$t$, array['Jonathan Strahl']),
(37684067, 1, 6, 23, '1', $t$Jonathan loses the rear in the bumps in the middle of the corner. He spins right towards the inside wall, and then snaps left into the dirt runoff. He rejoins safely and continues.$t$, array['Jonathan Strahl']),
(37684067, 1, 7, 30, '1', $t$Agust catches the grass on the outside of turn 1 and spins into the unused oval portion of the track. He turns the car around there and rejoins safely.$t$, array['Agust Blondal']),
(37684067, 1, 8, 33, '7', $t$JB brakes too late and hops over the inside entry curb. He goes across the track and catches the outside wall.$t$, array['J.B. DeJeu']),
(37684067, 1, 9, 48, '1', $t$Austin is behind Bot in a battle for the lead. Austin dives to the inside to attempt a 2 wide corner, making his intentions known very early. Bot cuts down inside and Austin catches his left rear bumper. The two almost spin and they both continue, Bot ahead.$t$, array['Austin Edwards','Logan McKinzie']),
(37684067, 1, 10, 49, '7', $t$JB is behind Volksdragon headed into the turn. Volks appears to be leaving room to the inside but is really just leaving room for the lapped car of Spencer RS in front. JB brakes quite late and dives to the inside, in basically a mirror image of the two Tier 3 incidents above. Volks spins and JB then catches his front and corrects him. They both continue with JB in front. For this incident, JB will be given a Tier 3 penalty of +10 seconds.$t$, array['J.B. DeJeu','Wiley Cox']),

-- Lime Rock Park, 2021-03-09
(37803841, 1, 1, 1, '4', $t$Coming out of the turn, Volksdragon is just ahead of JB, on his left. They go 2 wide through the shallow corner and Volks knocks JB slightly off the course. JB rejoins behind Volks.$t$, array['Wiley Cox','J.B. DeJeu']),
(37803841, 1, 2, 18, '8', $t$Spencer goes too wide and catches the grass on exit. He spins and hits the wall under the spectator bridge. He tows to the pits.$t$, array['Spencer RS Elliott']),
(37803841, 1, 3, 30, '5', $t$Bot is passing a lapped car in Agust. Going into the chicane braking point, Agust gets caught in the grass on the outside entry. This causes his car to get loose under braking. He dives to the grass on the inside of the chicane to try to avoid Bot, but he fails in doing so, giving Bot a slight nudge and sending him into the outside grass. Bot rejoins the track with no time lost, Agust waits for two cars to go by and then rejoins safely.$t$, array['Logan McKinzie','Agust Blondal']),
(37803841, 1, 4, 34, '4', $t$Jonathan catches the grass on the exit of the turn and impacts the tire barrier. He rejoins safely.$t$, array['Jonathan Strahl']),
(37803841, 1, 5, 40, '5', $t$Slug catches the second curb in the chicane, which causes his car to run wide and catch the third curb. Upon impact Slug's car defies physics and does a 360, it lands on its wheels. Slug regains his composure and rejoins safely.$t$, array['Robert Abrams']),
(37803841, 1, 6, 51, '5', $t$Slug is behind a lapped car in Agust entering the chicane. Agust catches the second curb which causes his car to slow suddenly, and Slug gives his rear bumper a nudge. They both continue. Agust lets Slug pass on the next straightaway.$t$, array['Robert Abrams','Agust Blondal']),
(37803841, 1, 7, 62, '5', $t$Bot14 is behind Romain in a battle for 4th. They both enter the chicane and Romain catches the 2nd curb, which causes his car to catch the 3rd curb. Bot doesn't see this and is a bit too far to the inside and gives Romain's bumper a tap. Romain lets Bot by on the next straight.$t$, array['Logan McKinzie','Romain Faux']),

-- Tsukuba Circuit, 2021-03-15
(37875102, 1, 1, 3, '4', $t$Romain loses the car under braking, he dives into the inside grass and as a result, can't stop the car before re-entering the track. Luckily Bot sees this happen in his mirror and slows down slightly, so that Romain can slide through the gap between him and Jonathan. Romain hits the wall on the outside, and rejoins behind Volksdragon.$t$, array['Romain Faux']),
(37875102, 1, 2, 11, '1', $t$Romain is behind Agust in a battle for 10th. Agust is just ahead of Romain, but Romain doesn't quite get into the inside space before the braking zone. They both begin braking and Agust takes his racing line, thinking he was clear. Romain's car catches Agust's bumper and Agust spins. They both continue, but Agust has an issue and has to tow. For this incident, Romain will be given a Tier 3 penalty of +10 seconds.$t$, array['Romain Faux','Agust Blondal']),
(37875102, 1, 3, 19, '5', $t$On the straightaway before the turn, Joseph is ahead of Slug, almost side by side with Slug slightly behind. Joseph stays to the middle of the track to squeeze Slug to the inside. Slug doesn't realize that they are going to stay to the inside of the track and he turns into Joseph's bumper, spinning him into the tire barrier. For this incident, Slug will be given a Tier 3 penalty of +10 seconds.$t$, array['Robert Abrams','Joseph Oetzell']),
(37875102, 1, 4, 28, '8', $t$Entering the turn, Slug catches the grass on the inside, this causes him to lose the rear end and slide across the track, impacting the tire wall on the outside entry. He backs onto the track and safely turns the car around.$t$, array['Robert Abrams']),
(37875102, 1, 5, 34, 'Pit entry', $t$Wiley is trying to enter the pits in front of a few cars and catches the grass on the inside of the beginning of pit entry. This causes his car to jerk onto the track in front of the cars behind. They barely avoid him and continue racing. Wiley enters the pits and serves his penalty.$t$, array['Wiley Cox']),
(37875102, 1, 6, 42, '1', $t$Brayden and Jonathan are side by side in a battle for 3rd. They enter the corner 2 wide and netcode causes them to impact, and Brayden gets knocked off his line, almost spinning.$t$, array['Brayden Sagasser','Jonathan Strahl']),
(37875102, 1, 7, 42, 'Pit entry', $t$Spencer C is entering the pits and catches the grass on the outside. This causes his car to spin onto the track just ahead of the last turn. He enters the pits safely.$t$, array['Spencer Cockayne']),

-- Road Atlanta, 2021-03-22: Heat 1, Heat 2, Feature
(37985941, 1, 1, 1, '5', $t$Jeremy goes too wide on the exit of the corner and brushes the tire wall, losing his side mirror. He waits for Agust to pass before rejoining the track safely.$t$, array['Jeremy Bowman']),
(37985941, 1, 2, 5, '10', $t$Jeremy goes too deep on the brakes and catches the outside grass in the first part of the chicane. This causes his car to spin across the track to the outside. He reverses in the grass and gets the car on track safely again.$t$, array['Jeremy Bowman']),
(37985941, 1, 3, 8, '7', $t$Francois is just ahead of Jon on the outside of the turn. Jon goes a little too late on the brakes and bumps Francois' left side front door, sending him slightly off the track. Francois rejoins behind Joseph.$t$, array['Jon Lauzon','Francois Shink']),
(37985941, 2, 4, 1, '1', $t$JB is slightly ahead of Jonathan on the left side of the track. They enter the braking area for turn one with neither driver giving the other much room. JB starts his turn in a bit early relative to the cars ahead, which causes his car to cut down into Jonathan's bumper. There is a light bump that sends JB's car off the track backwards in the grass runoff.$t$, array['J.B. DeJeu','Jonathan Strahl']),
(37985941, 2, 5, 1, '5', $t$Corbin goes wide on the exit of the turn and spins the car in the dirt portion outside of the curb. He impacts the inside tire wall in the next straightaway and has to tow to the pits.$t$, array['Corbin Gardner']),
(37985941, 2, 6, 6, '3', $t$Slug and Brayden are side by side entering the hump. They both brake and as Slug is turning his car in to aim for the curb, he netcodes Brayden's right rear bumper, spinning him into the unused portion of the track. Brayden uses all of that portion to safely rejoin in traffic.$t$, array['Robert Abrams','Brayden Sagasser']),
(37985941, 2, 7, 6, '3', $t$Spencer C brakes late entering the corner and can't quite make the hump. He brakes too hard on the outside and spins into the unused portion of the track. He waits for one car and rejoins safely.$t$, array['Spencer Cockayne']),
(37985941, 3, 8, 3, '3-5', $t$JB and Jeremy are entering the turn with Jeremy just ahead of JB on the inside. JB gets a better run off the corner and sticks his car to the inside of the track. Jeremy does not expect him to be so close to his inside and begins his turn in for the blind T4. He cuts down on JB's front right door and his car is sent to the outside grass before T4. He tries to slow down on the grass and his car spins across the track, collecting Volksdragon who has just entered the corner. Volks gets his car off the racing line, but as he is hitting the brakes to tow the car, his car is broken and it causes his car to whip around. His car catches the front of Slug's car and Slug loses his front right suspension. All 3 have to tow to the pits afterward.$t$, array['J.B. DeJeu','Jeremy Bowman','Wiley Cox','Robert Abrams']),
(37985941, 3, 9, 6, '10-11', $t$Entering the chicane, JB and Joseph are two wide. They both get through the first part, but entering the second part of the chicane, the two netcode and this sends JB's car off the track to the right. This netcode breaks JB's front suspension and he is forced to tow to the pits.$t$, array['J.B. DeJeu','Joseph Oetzell']),
(37985941, 3, 10, 7, '10', $t$JB goes too wide in the middle of the chicane and spins his car in the grass on the outside. He reverses and re-enters the track safely.$t$, array['J.B. DeJeu']),
(37985941, 3, 11, 10, '5', $t$JoeCam goes too wide on the exit of the turn and catches the dirt outside of the exit curb. He spins and hits the tire wall on the inside of the next straightaway. He is forced to tow to the pits.$t$, array['Joe Camilleri']),
(37985941, 3, 12, 17, '1', $t$Francois and Jon are racing closely entering the corner. Jon is holding the inside line to the corner as well as he can. Just before braking, Francois tries to get his car into the small amount of space still available on the inside of the track. During braking he catches Jon's right rear bumper and sends Jon's car off the track to the outside. Jon rejoins the track ahead of turn 3, behind Bot. For this incident, Francois will be given a Tier 3 penalty of +10 seconds.$t$, array['Francois Shink','Jon Lauzon']),

-- Indianapolis Motor Speedway (road course), 2021-03-29
(38091739, 1, 1, 0, '10', $t$Pace lap. Coming out of the turn on the pace lap, Volksdragon spins his car on the inside grass. He comes across the track and is hit in his rear wheel by Corbin. Volks pulls into the pits before the race starts to get his fast repair. We're not quite sure what happened here, but whether it was hardware failure or user error, we ask all participants to please be extra careful on the pace lap.$t$, array['Wiley Cox','Corbin Gardner']),
(38091739, 1, 2, 2, '3', $t$Going into the turn Slug is just ahead of JB and Bot, who are two wide. Slug brakes for Turn 4, and as he brakes, JB gives Bot a bumper tap. At the same moment, Bot taps Slug's bumper. This forces Slug off the track into the dirt runoff. They all continue with JB in first, Bot in 2nd and Slug in 3rd. Since both stewards were involved in this incident, and we are unable to determine who was at fault, if anyone was, we are leaving this one alone.$t$, array['Robert Abrams','J.B. DeJeu','Logan McKinzie']),
(38091739, 1, 3, 7, '1', $t$Entering the turn, Slug and JB are two wide with Slug on the inside. They both brake at the same time and prepare to enter the turn wheel to wheel, but JB has a netcode issue and almost spins on the outside of the turn. They both continue racing. (The replay file was broken this week, so incidents were found by hand.)$t$, array['Robert Abrams','J.B. DeJeu']),

-- Okayama International Circuit, 2021-04-05 (posted as "Tsukuba Review")
(38201570, 1, 1, 0, '9', $t$Pace lap. Slug has a hardware issue and goes off the track and into the outside tire wall. The field continues pacing behind him as he fixes the issue. He gets back onto the track and continues.$t$, array['Robert Abrams']),
(38201570, 1, 2, 1, '4', $t$Agust catches the grass on the outside under braking, he spins and ends up in the gravel trap runoff. He continues racing.$t$, array['Agust Blondal']),
(38201570, 1, 3, 1, '6', $t$JB and Brayden are 2 wide entering the corner. JB is on the inside while Brayden makes his turn in, and they touch doors with a bit of netcode.$t$, array['J.B. DeJeu','Brayden Sagasser']),
(38201570, 1, 4, 2, '5', $t$Corbin spins under braking in the entrance of the hairpin. While rejoining the racing line, he hits Sam's right rear wheel. This breaks Sam's suspension and he is forced to tow to the pits. Corbin pulls around the track and into the pits and the two both park their cars. Because both cars parked, the penalty for this incident is a post-race position swap for the two cars, and a Tier 3 penalty of +10 seconds for Corbin: Corbin finishes P12 and Sam P11.$t$, array['Corbin Gardner','Sam Yau2']),
(38201570, 1, 5, 14, '6', $t$Mark takes the corner with a bit too much speed and ends up in the gravel on the outside of the exit. The car spins into the tire barrier on the inside and Mark tows to the pits and retires.$t$, array['Mark Darnell']),
(38201570, 1, 6, 22, '11', $t$JB catches the gravel on the outside of the corner and spins into the inside tire barrier on the start finish straight.$t$, array['J.B. DeJeu']),
(38201570, 1, 7, 24, '1', $t$Brayden is in the grass in the braking zone for the turn and almost spins the car under braking. He brushes the inside wall, pulls across the track and regains the car in the gravel on the outside of the exit. He rejoins safely and continues racing.$t$, array['Brayden Sagasser']),
(38201570, 1, 8, 28, '5', $t$Bot goes a little deep on the brakes and has to take a slow line for the exit of the hairpin. Behind Bot, Francois is taking his normal line through the corner and Francois catches Bot's rear bumper. This turns Bot's car slightly sideways and the two continue racing.$t$, array['Logan McKinzie','Francois Shink']),

-- Oran Park Raceway, 2021-04-12
(38309881, 1, 1, 10, '4', $t$Entering the corner, Sam is just barely clear of Gergo, who is on his left side. On corner exit Sam tries to get his car onto the racing line for the next corner, and Gergo catches his left rear fender, spinning him. They both impact the tire wall in the runoff. Sam tows to the pits and Gergo continues racing.$t$, array['Sam Yau2','Gergo Toth']),

-- Daytona International Speedway (road course), 2021-04-26
(38520737, 1, 1, 1, '8', $t$Slug and Joseph are side by side coming onto the back stretch. Slug is just ahead of Joseph and tries to squeeze him to the inside, the two cars collide and Slug's front suspension snaps. The pack all avoids Joseph. Slug tows back to the pits.$t$, array['Robert Abrams','Joseph Oetzell']),
(38520737, 1, 2, 1, '8', $t$Spencer is just ahead of Agust coming onto the back stretch when they both see the spun car of Joseph sideways on the track. Spencer tries to get to the right to avoid the spun car, but clips the front bumper of Agust. Spencer spins off into the grass, and Agust hits the wall and barely misses Joseph. Spencer tows back to the pits.$t$, array['Spencer Cockayne','Agust Blondal']),
(38520737, 1, 3, 1, '9', $t$Coming into the bus stop, Francois is slowed up from the first incident. Behind him Gergo also has to slow up. Bot is behind those two and decides to take the opportunity to pass Gergo in the bus stop. The two try to go 2 wide and Gergo clips Bot's right rear tire. The two spin and crash into each other, Gergo collects JoeCam. All 3 limp their cars back to the pits.$t$, array['Logan McKinzie','Gergo Toth','Joe Camilleri']),
(38520737, 1, 4, 17, 'Pit exit', $t$Francois is exiting the pits and catches the grass with his rear tire. He spins into the inside wall and bounces off of it. Right behind him is Volksdragon and he is unable to avoid Francois's car. The two lightly collide and continue racing.$t$, array['Francois Shink','Wiley Cox']);

insert into _pen values
(37205013, 1, 'Wiley Cox', 10, 1),
(37205013, 2, 'Andrew Benagh', 30, 2),
(37324062, 1, 'Murphy Nichols', 10, 1),
(37324062, 2, 'Robert Abrams', 10, 1),
(37324062, 9, 'Robert Abrams', 10, 1),
(37324062, 12, 'Shawn Fohs', 10, 1),
(37445019, 10, 'Shawn Fohs', 10, 1),
(37565626, 2, 'Spencer RS Elliott', 10, 1),
(37565626, 6, 'Spencer Cockayne', 10, 1),
(37565626, 7, 'Wiley Cox', 10, 1),
(37684067, 1, 'Romain Faux', 10, 1),
(37684067, 2, 'Francois Shink', 10, 1),
(37684067, 10, 'J.B. DeJeu', 10, 1),
(37875102, 2, 'Romain Faux', 10, 1),
(37875102, 3, 'Robert Abrams', 10, 1),
(37985941, 12, 'Francois Shink', 10, 1),
(38201570, 4, 'Corbin Gardner', 10, 1);

-- Every name must match exactly one driver, and every penalty must point at a listed incident.
do $$
declare v_bad text;
begin
  select string_agg(distinct x.name, ', ') into v_bad
  from (select unnest(involved) as name from _inc union select driver from _pen) x
  where (select count(*) from public.drivers d where d.name = x.name) <> 1;
  if v_bad is not null then
    raise exception 'Names that do not match exactly one driver: %', v_bad;
  end if;
  if exists (select 1 from _pen p where not exists (select 1 from _inc i where i.ss = p.ss and i.n = p.n)) then
    raise exception 'A penalty points at an incident that is not listed';
  end if;
end $$;

-- One row per penalised driver, or one driverless row for an incident with no penalty.
create temp table _rows on commit drop as
select gen_random_uuid() as id, i.ss, i.race, i.n, i.lap, i.turn, i.descr, i.involved,
       d.id as driver_id, p.secs, coalesce(p.pp, 0) as pp
from _inc i
left join _pen p on p.ss = i.ss and p.n = i.n
left join public.drivers d on d.name = p.driver;

insert into public.penalties
  (id, subsession_id, race_number, session_type, driver_id, incident_number, lap, turn, description,
   time_penalty_seconds, points_penalty, penalty_points, is_warning)
select id, ss, race, 'race', driver_id, n::text, lap, turn, descr, secs, 0, pp, false
from _rows;

insert into public.penalty_involved_drivers (penalty_id, driver_id)
select r.id, d.id
from _rows r
cross join lateral unnest(r.involved) as x(name)
join public.drivers d on d.name = x.name;

insert into public.penalty_offense_links (penalty_id, offense_id)
select r.id, o.id
from _rows r
join public.penalty_offenses o on o.name = 'At fault for incident'
where r.driver_id is not null;

select count(*) as incidents, count(driver_id) as penalties from _rows;

commit;
