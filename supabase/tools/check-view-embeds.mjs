#!/usr/bin/env node
// Masked-view embed check (U4 driver privacy, NFR8.6), run by the `migrations-rebuild` job after the
// fixtures, against the throwaway local Supabase that job starts:
//
//   node supabase/tools/check-view-embeds.mjs
//
// Every select string the site's readers send through the masked *_shown views lives in
// src/lib/privacyReads.json (the readers import the same file). For each one this calls the local PostgREST,
// as anon, as a signed-in member with no linked driver ("member") and with an admin token where the entry
// lists them, and fails on any status other than 200, on no rows, or on an embed that comes back empty for
// the seeded rows (an embed emptied by Row Level Security returns 200, so the status alone would not catch
// it).
//
// It also checks the public embed selects in src/lib/embedReads.json (the driver profile's wet-flags read:
// a round with its linked and pinned events, by FK hint; and the Series iRating timeline read: a round with
// its season and its linked and pinned event categories; and the past results read: a round with its linked
// and pinned event categories), with the same calls and an extra check that each
// embed returns the seeded values, so a wrong or ambiguous FK hint fails here instead of emptying a page.
//
// The rows it needs (an admin, a member, a hidden driver with a team, a posted penalty with an offense and an
// involved driver, a news post and a meetup tagging the driver, a kudos, an interview by the other driver,
// a Series iRating summary and one rated race for the hidden driver, a Race 1 lap chart for the seeded round
// holding both drivers' customer ids, a season ('Embed Season') the seeded
// round belongs to, and two events for the seeded round: one linked through curated_rounds.event_id with
// race 1 wet and the category exhibition, one pinned through events.subsession_id with race 1 dry and the
// category test)
// are inserted and committed with psql first, and deleted again at the end, also on failure. The admin and
// member tokens are signed with the local JWT secret that `supabase status` reports. Connection details can be overridden with DB_URL, SUPABASE_API_URL,
// SUPABASE_ANON_KEY and SUPABASE_JWT_SECRET.
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const READS_FILE = join(ROOT, 'src', 'lib', 'privacyReads.json');
const EMBED_READS_FILE = join(ROOT, 'src', 'lib', 'embedReads.json');
const DEFAULT_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

export const SEED = {
  admin: 'eeeeeeee-0000-0000-0000-000000000701',
  owner: 'eeeeeeee-0000-0000-0000-000000000702',
  driver: '99999999-0000-0000-0000-000000000701',
  other: '99999999-0000-0000-0000-000000000702',
  team: 'cccccccc-0000-0000-0000-000000000701',
  round: 9907001,
  penalty: 'cccccccc-0000-0000-0000-000000000711',
  offense: 'cccccccc-0000-0000-0000-000000000712',
  post: 'cccccccc-0000-0000-0000-000000000721',
  meetup: 'cccccccc-0000-0000-0000-000000000731',
  kudos: 'cccccccc-0000-0000-0000-000000000741',
  member: 'eeeeeeee-0000-0000-0000-000000000703',
  interview: 'cccccccc-0000-0000-0000-000000000751',
  // The Embed Season row (number 990701): the seeded round's season and the rating step's season id.
  season: 'cccccccc-0000-0000-0000-000000000761',
  // The round's linked event (curated_rounds.event_id) and its pinned event (events.subsession_id).
  linkedEvent: 'cccccccc-0000-0000-0000-000000000771',
  pinnedEvent: 'cccccccc-0000-0000-0000-000000000772',
};

/** The filter that narrows each read to the seeded rows. Every entry in privacyReads.json needs one. */
export const FILTERS = {
  driverList: `id=eq.${SEED.driver}`,
  driverProfile: `id=eq.${SEED.driver}`,
  penalties: `id=eq.${SEED.penalty}`,
  penaltiesInvolving: `id=eq.${SEED.penalty}&involved_match.driver_id=eq.${SEED.other}`,
  newsPostDrivers: `post_id=eq.${SEED.post}`,
  meetupDrivers: `meetup_id=eq.${SEED.meetup}`,
  kudos: `id=eq.${SEED.kudos}`,
  kudosInvolving: `id=eq.${SEED.kudos}&involved_match.driver_id=eq.${SEED.driver}`,
  kudosFeed: `id=eq.${SEED.kudos}`,
  interviewsShown: `id=eq.${SEED.interview}`,
  profile: `id=eq.${SEED.owner}`,
  // The seeded summary's race count is unique to it; anon sees the row masked, the admin unmasked.
  seriesRatings: `kind=eq.overall&races=eq.871`,
  // The seeded step is the only one in the seeded round.
  seriesRatingHistory: `kind=eq.overall&subsession_id=eq.${SEED.round}`,
  // Lineup Changes reads names by id; anon sees the seeded hidden driver masked, the admin unmasked.
  lineupDrivers: `id=eq.${SEED.driver}`,
  // The seeded round's one lap chart (Race 1), holding the hidden driver's customer id.
  lapChartIndex: `subsession_id=eq.${SEED.round}`,
  lapChartSession: `subsession_id=eq.${SEED.round}&session=eq.race&race_number=eq.1`,
  lapChartKeys: `subsession_id=eq.${SEED.round}`,
};

/** The same for embedReads.json, kept apart so FILTERS still matches privacyReads.json exactly. */
export const EMBED_FILTERS = {
  raceWetFlags: `subsession_id=eq.${SEED.round}`,
  ratingTimelineRounds: `subsession_id=eq.${SEED.round}`,
  pastResultsRoundEvents: `subsession_id=eq.${SEED.round}`,
};

/** Value checks for embedReads.json entries, after embedProblem passes: a problem string, or null. */
export const EMBED_EXPECT = {
  // The two events carry different race 1 flags, so each embed must resolve through its own FK.
  raceWetFlags: (rows) => {
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row?.linked?.race1_wet_affected !== true)
      return 'linked event race1_wet_affected is not the seeded true';
    if (!Array.isArray(row.pinned) || row.pinned[0]?.race1_wet_affected !== false)
      return 'pinned event race1_wet_affected is not the seeded false';
    return null;
  },
  // The season and the two events carry distinct values, so each embed must resolve through its own FK.
  ratingTimelineRounds: (rows) => {
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row?.season?.name !== 'Embed Season') return 'season name is not the seeded Embed Season';
    if (row.event?.category !== 'exhibition') return 'event category is not the seeded exhibition';
    if (!Array.isArray(row.pinned_events) || row.pinned_events[0]?.category !== 'test')
      return 'pinned_events category is not the seeded test';
    return null;
  },
  // The two events carry distinct categories, so each embed must resolve through its own FK.
  pastResultsRoundEvents: (rows) => {
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row?.event?.category !== 'exhibition') return 'event category is not the seeded exhibition';
    if (!Array.isArray(row.pinned_events) || row.pinned_events[0]?.category !== 'test')
      return 'pinned_events category is not the seeded test';
    return null;
  },
};

export const SEED_SQL = `
update public.scoring_settings set triggers_enabled = false;
insert into public.driver_statuses (id, name) values (831, 'Embed Check Status');
insert into public.driver_classes (id, name, sort_order) values (831, 'Embed Check Class', 99);
insert into public.teams (id, name) values ('${SEED.team}', 'Embed Check Team');
insert into public.drivers (id, name, car_number, status_id, class_id, team_id, iracing_cust_id, is_ai) values
  ('${SEED.driver}', 'Embed Hidden Driver', 871, 831, 831, '${SEED.team}', 990000701, false),
  ('${SEED.other}', 'Embed Other Driver', 872, 831, 831, '${SEED.team}', 990000702, false);
insert into auth.users (id, email, raw_user_meta_data) values
  ('${SEED.admin}', 'embed-admin@example.test', '{"display_name":"Embed Admin"}'),
  ('${SEED.owner}', 'embed-owner@example.test', '{"display_name":"Embed Owner"}'),
  ('${SEED.member}', 'embed-member@example.test', '{"display_name":"Embed Member"}');
delete from public.profiles where id in ('${SEED.admin}', '${SEED.owner}', '${SEED.member}');
insert into public.profiles (id, role, display_name) values ('${SEED.admin}', 'admin', 'Embed Admin');
insert into public.profiles (id, role, display_name) values ('${SEED.member}', 'driver', 'Embed Member');
insert into public.profiles (id, role, display_name, driver_id) values ('${SEED.owner}', 'driver', 'Embed Owner', '${SEED.driver}');
insert into public.account_settings (profile_id, hide_name) values ('${SEED.owner}', true);
insert into public.seasons (id, number, name) values ('${SEED.season}', 990701, 'Embed Season');
insert into public.events (id, event_date, race1_wet_affected, category) values ('${SEED.linkedEvent}', '2026-06-01', true, 'exhibition');
insert into public.curated_rounds (subsession_id, start_time, track_name, event_id, season_id) values
  (${SEED.round}, '2026-06-01 18:00+00', 'Embed Park', '${SEED.linkedEvent}', '${SEED.season}');
insert into public.events (id, event_date, subsession_id, race1_wet_affected, category) values
  ('${SEED.pinnedEvent}', '2026-06-01', ${SEED.round}, false, 'test');
insert into public.round_incident_status (subsession_id, posted) values (${SEED.round}, true);
insert into public.session_lap_charts (subsession_id, session, race_number, source_subsession_id, lap_count,
  driver_count, drivers, summaries) values
  (${SEED.round}, 'race', 1, ${SEED.round}, 1, 2,
   '[{"cust_id": 990000701, "car_number": "871", "lap_times": [900000], "flags": [0], "crossings": [0, 900000]},
     {"cust_id": 990000702, "car_number": "872", "lap_times": [910000], "flags": [0], "crossings": [0, 910000]}]',
   '[{"cust_id": 990000701, "pit_stops": 0, "laps": 1}, {"cust_id": 990000702, "pit_stops": 0, "laps": 1}]');
insert into public.penalty_offenses (id, name) values ('${SEED.offense}', 'Embed Check Offense');
insert into public.penalties (id, subsession_id, race_number, driver_id, description) values
  ('${SEED.penalty}', ${SEED.round}, 1, '${SEED.driver}', 'Embed Hidden Driver hit Embed Other Driver');
insert into public.penalty_offense_links (penalty_id, offense_id) values ('${SEED.penalty}', '${SEED.offense}');
insert into public.penalty_involved_drivers (penalty_id, driver_id) values ('${SEED.penalty}', '${SEED.other}');
insert into public.news_posts (id, slug, title, body, author_name) values
  ('${SEED.post}', 'embed-check-post', 'Embed check', 'Body', 'Embed Admin');
insert into public.news_post_drivers (post_id, driver_id) values ('${SEED.post}', '${SEED.driver}');
insert into public.media_meetups (id, title, latitude, longitude) values ('${SEED.meetup}', 'Embed Meetup', 0, 0);
insert into public.media_meetup_drivers (meetup_id, driver_id) values ('${SEED.meetup}', '${SEED.driver}');
insert into public.kudos (id, subsession_id, session, lap, turn, author_id, author_name) values
  ('${SEED.kudos}', ${SEED.round}, 'race', 1, 'Turn 1', '${SEED.owner}', 'Embed Hidden Driver');
insert into public.kudos_drivers (kudos_id, driver_id) values ('${SEED.kudos}', '${SEED.driver}');
insert into public.race_interviews (id, subsession_id, driver_id, audio_path, audio_type, duration_seconds) values
  ('${SEED.interview}', ${SEED.round}, '${SEED.other}', '${SEED.other}/${SEED.round}.webm', 'audio/webm', 30);
insert into private.rating_summary (kind, driver_id, "current", last_change, minimum, maximum, races, trend) values
  ('overall', '${SEED.driver}', 1871, 21, 1350, 1871, 871, '{1850,1871}');
insert into private.rating_steps (kind, driver_id, subsession_id, race_number, season_id, race_started_at,
  field_size, position, rating_before, rating_after) values
  ('overall', '${SEED.driver}', ${SEED.round}, 1, '${SEED.season}', '2026-06-01 18:00+00', 2, 1, 1850, 1871);
update public.scoring_settings set triggers_enabled = true;
`;

// Scoring triggers are off while seeding, so linking the round to a season scores nothing; a scoring_issues
// row, if one were written, would go with the round (cascade).
export const CLEANUP_SQL = `
update public.scoring_settings set triggers_enabled = false;
delete from private.rating_summary where driver_id in ('${SEED.driver}', '${SEED.other}');
delete from private.rating_steps where driver_id in ('${SEED.driver}', '${SEED.other}');
delete from public.race_interviews where id = '${SEED.interview}';
delete from public.kudos_drivers where kudos_id = '${SEED.kudos}';
delete from public.kudos where id = '${SEED.kudos}';
delete from public.media_meetup_drivers where meetup_id = '${SEED.meetup}';
delete from public.media_meetups where id = '${SEED.meetup}';
delete from public.news_post_drivers where post_id = '${SEED.post}';
delete from public.news_posts where id = '${SEED.post}';
delete from public.penalty_involved_drivers where penalty_id = '${SEED.penalty}';
delete from public.penalty_offense_links where penalty_id = '${SEED.penalty}';
delete from public.penalties where id = '${SEED.penalty}';
delete from public.penalty_offenses where id = '${SEED.offense}';
delete from public.round_incident_status where subsession_id = ${SEED.round};
delete from public.session_lap_charts where subsession_id = ${SEED.round};
-- Before the round: events_subsession_id_fkey has no ON DELETE action.
delete from public.events where id in ('${SEED.linkedEvent}', '${SEED.pinnedEvent}');
delete from public.curated_rounds where subsession_id = ${SEED.round};
-- After the round and the rating steps, which point at the season.
delete from public.seasons where id = '${SEED.season}';
delete from public.account_settings where profile_id in ('${SEED.admin}', '${SEED.owner}', '${SEED.member}');
delete from public.profiles where id in ('${SEED.admin}', '${SEED.owner}', '${SEED.member}');
delete from auth.users where id in ('${SEED.admin}', '${SEED.owner}', '${SEED.member}');
delete from public.drivers where id in ('${SEED.driver}', '${SEED.other}');
delete from public.teams where id = '${SEED.team}';
delete from public.driver_classes where id = 831;
delete from public.driver_statuses where id = 831;
update public.scoring_settings set triggers_enabled = true;
`;

/** KEY="value" lines from `supabase status -o env`. */
export function parseStatusEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z_][A-Z0-9_]*)=(?:"(.*)"|(.*))$/.exec(line.trim());
    if (match) out[match[1]] = match[2] ?? match[3];
  }
  return out;
}

function base64Url(value) {
  return Buffer.from(value).toString('base64url');
}

/** An HS256 JWT, as Supabase's own auth server signs them. */
export function signJwt(payload, secret) {
  const head = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64Url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${signature}`;
}

/** What is wrong with one response, or null when it passes: 200, at least one row, every embed non-empty. */
export function embedProblem(status, rows, embeds) {
  if (status !== 200) return `status ${status}`;
  if (!Array.isArray(rows) || rows.length === 0) return 'no rows';
  for (const key of embeds) {
    const value = rows[0][key];
    if (value === undefined) return `embed ${key} missing from the response`;
    if (value === null || (Array.isArray(value) && value.length === 0)) return `embed ${key} is empty`;
  }
  return null;
}

/**
 * Every read and caller to call, with the URL path; throws when an entry has no seed filter. `source` names
 * the reads file in errors and on each call.
 */
export function plannedCalls(reads, filters, source = 'privacyReads.json') {
  const calls = [];
  for (const [name, read] of Object.entries(reads)) {
    const filter = filters[name];
    if (!filter) throw new Error(`${source} entry "${name}" has no filter in check-view-embeds.mjs`);
    for (const caller of read.callers) {
      calls.push({
        name,
        caller,
        source,
        embeds: read.embeds,
        url: `${read.path}?select=${encodeURIComponent(read.select)}&${filter}`,
      });
    }
  }
  return calls;
}

function psql(dbUrl, sql) {
  execFileSync('psql', [dbUrl, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-c', sql], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

function localStatus() {
  try {
    return parseStatusEnv(
      execFileSync('npx', ['supabase', 'status', '-o', 'env'], { encoding: 'utf8', shell: true }),
    );
  } catch (error) {
    throw new Error(`could not read \`supabase status\`: ${error.message}`);
  }
}

async function main() {
  const status =
    process.env.SUPABASE_API_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_JWT_SECRET
      ? {}
      : localStatus();
  const apiUrl = process.env.SUPABASE_API_URL ?? status.API_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? status.ANON_KEY;
  const jwtSecret = process.env.SUPABASE_JWT_SECRET ?? status.JWT_SECRET;
  const dbUrl = process.env.DB_URL ?? DEFAULT_DB_URL;
  if (!apiUrl || !anonKey || !jwtSecret) throw new Error('API_URL, ANON_KEY or JWT_SECRET not found');

  const reads = JSON.parse(readFileSync(READS_FILE, 'utf8'));
  const embedReads = JSON.parse(readFileSync(EMBED_READS_FILE, 'utf8'));
  const calls = [
    ...plannedCalls(reads, FILTERS),
    ...plannedCalls(embedReads, EMBED_FILTERS, 'embedReads.json'),
  ];
  const now = Math.floor(Date.now() / 1000);
  const tokenFor = (sub) =>
    signJwt({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 600 }, jwtSecret);
  const tokens = { anon: anonKey, admin: tokenFor(SEED.admin), member: tokenFor(SEED.member) };

  psql(dbUrl, CLEANUP_SQL);
  psql(dbUrl, SEED_SQL);
  const failures = [];
  try {
    for (const call of calls) {
      const token = tokens[call.caller];
      if (!token) throw new Error(`unknown caller "${call.caller}" for ${call.name}`);
      const res = await fetch(`${apiUrl}/rest/v1/${call.url}`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
      });
      const text = await res.text();
      let rows = null;
      try {
        rows = JSON.parse(text);
      } catch {
        rows = null;
      }
      const expect = call.source === 'embedReads.json' ? EMBED_EXPECT[call.name] : undefined;
      const problem = embedProblem(res.status, rows, call.embeds) ?? (expect ? expect(rows) : null);
      if (problem) {
        failures.push({
          source: call.source,
          text: `${call.name} as ${call.caller}: ${problem}${res.status === 200 ? '' : ` (${text.slice(0, 300)})`}`,
        });
      } else {
        console.log(`ok ${call.name} as ${call.caller}`);
      }
    }
  } finally {
    psql(dbUrl, CLEANUP_SQL);
  }

  const inActions = process.env.GITHUB_ACTIONS === 'true';
  for (const failure of failures)
    console.error(inActions ? `::error file=src/lib/${failure.source}::${failure.text}` : failure.text);
  if (failures.length > 0) {
    console.error(`${failures.length} embed read(s) failed.`);
    process.exit(1);
  }
  console.log(`Masked view and public embeds: all ${calls.length} calls passed.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`check-view-embeds: ${error.message}`);
    process.exit(2);
  });
}
