# Alpha Touring Challenge — Website

The official website for the **Alpha Touring Challenge (ATC)**, an iRacing league. It publishes the roster, calendar, race results, standings, incident reports and league history, and includes an admin portal for running the league.

Built with [Astro](https://astro.build), [Tailwind CSS](https://tailwindcss.com) and [Supabase](https://supabase.com), and deployed to [Cloudflare Workers](https://workers.cloudflare.com).

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Project structure](#project-structure)
- [Database](#database)
- [Authentication and admin access](#authentication-and-admin-access)
- [Results, scoring and penalties](#results-scoring-and-penalties)
- [Series iRating](#series-irating)
- [Deployment](#deployment)
- [Maintenance tasks](#maintenance-tasks)
- [Conventions](#conventions)
- [Further reading](#further-reading)

## Features

### Public site

| Area                            | What it provides                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Home                            | Next event, latest news and league links                                                                            |
| News                            | Articles, including auto-generated race recaps                                                                      |
| Roster and driver profiles      | Teams, drivers, per-driver career pages                                                                             |
| Calendar                        | Upcoming and past events with local-time display and add-to-calendar                                                |
| Race results                    | Race, qualifying and practice results with penalties, best laps and expandable rows                                 |
| Incident reports                | Per-race incident list with a detail view and appeal submission                                                     |
| Standings                       | List, Matrix and Graph views; Season, Championship and Class filters; a "Standings by Round" slider; team standings |
| Champions, Awards, Hall of Fame | League history and honours                                                                                          |
| Driver and team stats           | Career and season statistics                                                                                        |
| Advanced Stats                  | Compare; Points Contenders (who can still win, with a Scenario Editor for what-if results); Series iRating          |
| Circuits and media              | Circuit records and layouts, photo galleries                                                                        |
| Rulebook                        | The league rulebook at `/rulebook`, with a contents panel of its sections and a list of its tables                  |

### Admin portal

Everything is managed in the browser under `/admin`: seasons, events, rulesets, results imports, penalties and penalty offenses, incident reporting and appeals, drivers, teams, organizations, circuits, car logos, news, awards, champions, page banners, site properties, users, the rulebook, and an activity log. Admin pages are only available to signed-in users with the `admin` or `staff` role; see [Authentication and admin access](#authentication-and-admin-access) for what Staff can't change.

**Rulebook.** Admin > Rulebook (`/admin/rulebook`) edits the rulebook as markdown with a live preview. Each save becomes the new public version, and the 10 most recent versions are kept, each viewable and restorable. The table `rulebook_versions` is public to read; writes go only through `save_rulebook_version()`, which refuses non-admins, empty input and a save from an editor opened before someone else's save (`supabase/checks/rulebook-fixtures.sql` checks this in CI). Raw HTML in the markdown is shown as text and only web, email and in-page links stay links (`src/lib/rulebookMarkdown.ts`, shared by the page and the preview).

**Lap charts.** Admins and Staff upload iRacing lap-chart JSON exports, one file per session, from a round's results page ("Upload lap chart") or from Admin > Lap Charts (`/admin/lap-charts`), which lists a season's rounds with a dot per session and takes many files at once. Each file is read in the browser, matched to Practice, Qualifying or Race N by its drivers, and saved as a compact record through `save_session_lap_chart()`, which re-checks every limit; the gzipped original goes to the private `lap-charts` bucket. Visitors see the chart (Gaps, Positions and Lap times) on the results page's Lap Chart tab and a lap strip in each expanded row, read through the masked view `session_lap_charts_shown` via `/results/<id>/laps.json`. Only full Admins can delete a chart (`supabase/checks/lap-charts-fixtures.sql` checks this in CI).

## Architecture

- **Hybrid rendering.** Astro runs with `output: 'hybrid'` on the Cloudflare adapter. Most data-driven pages set `export const prerender = false` and render at the edge on each request.
- **Edge caching.** Public pages send `Cache-Control: public, s-maxage=…` and are cached at Cloudflare, so data edited in Supabase appears within about a minute without a redeploy. `src/middleware.ts` never caches responses for signed-in users, admins or broadcasters.
  A copy is served fresh for 60 s, then for up to 5 minutes more as stale (`X-ATC-Cache: STALE`) while the page renders again in the background, so a quiet page shows a change at most about 6 minutes late. Cloudflare's Browser Cache TTL must stay on "Respect Existing Headers", or it overrides the `max-age=0` that keeps browsers from holding page HTML.
- **Shell then fragment.** Data-heavy pages (home, news, calendar, teams, media, results, standings, roster, incident reports and more) are split in two: `page.astro` is a fast shell that paints the heading and a pulsing skeleton, and `page/fragment.astro` does the data work and is fetched client-side into the shell. Scripts that act on fragment content must live in the shell, because `<script>` tags inside fetched HTML never run; forms inside a fragment POST to the fragment and redirect back to the shell.
- **No Supabase SDK.** `src/lib/supabase.ts` talks to PostgREST, GoTrue and Storage with plain `fetch`, which keeps the Worker bundle small and CPU time low.
- **Security lives in the database.** Row Level Security policies and `SECURITY DEFINER` functions are the access boundary. The anon key shipped to the browser is public by design and grants nothing the policies do not allow.
- **Small client scripts.** Interactivity (sortable tables, expandable rows, lightbox, CSV export, theme toggle) is plain TypeScript in `src/scripts`, with no UI framework.

## Getting started

### Prerequisites

- Node.js 22 or newer (`engines` in `package.json`)
- A Supabase project (the free tier is enough)
- Python 3 (only for regenerating roster seed data)
- A Cloudflare account (only for deploying)

### Setup

```bash
git clone <repository-url>
cd ATCWeb
npm install
cp .env.example .env
npm run dev
```

The dev server runs at `http://localhost:4321`.

Before the site shows data, set up the database:

1. Apply the migrations in `supabase/migrations/`, in file-name order: the two baseline files first, then any newer timestamped ones. With the Supabase CLI and Docker, `npx supabase start` and then `npx supabase db reset` does this for a local database.
2. Run the seed files in `supabase/seed/` (`seed_teams.sql`, `seed_drivers.sql`, `seed_news.sql`).

See [Database](#database) for how migrations work.

### Scripts

| Command                 | Purpose                                                |
| ----------------------- | ------------------------------------------------------ |
| `npm run dev`           | Start the local development server                     |
| `npm run build`         | Production build into `dist/`                          |
| `npm run preview`       | Preview the production build locally                   |
| `npm run deploy`        | Build and deploy with Wrangler                         |
| `npm run generate-seed` | Regenerate roster seed SQL from the roster spreadsheet |
| `npm run spotter`       | Make the Spotter Guide car pictures (needs iRacing)    |
| `npx astro check`       | Type-check `.astro` and `.ts` files                    |

## Configuration

The site reads four runtime variables. All are public values and are safe to commit.

| Variable                   | Purpose                               |
| -------------------------- | ------------------------------------- |
| `PUBLIC_SUPABASE_URL`      | Supabase project URL                  |
| `PUBLIC_SUPABASE_ANON_KEY` | Supabase anon (public) key            |
| `PUBLIC_DISCORD_URL`       | Discord invite link shown in the menu |
| `PUBLIC_REDBUBBLE_URL`     | Merchandise link shown in the menu    |

Locally they come from `.env`. In production they come from the `vars` block in `wrangler.jsonc`.

**Bot check (optional).** `PUBLIC_TURNSTILE_SITE_KEY` holds a Cloudflare Turnstile site key (public). When it is set, the sign-up, sign-in, forgot-password and profile password reset forms show a Turnstile check, and the page CSP allows `https://challenges.cloudflare.com` on those pages only. When it is empty (the default), the forms work without it and Turnstile is never loaded. To turn it on:

1. In Cloudflare, create a Turnstile widget for the site's hostname and copy its site key and secret key.
2. In Supabase, open Authentication → Attack Protection, enable CAPTCHA protection with provider Turnstile and paste the **secret** key there. It is never committed and never set on the Worker.
3. Put the **site** key in `PUBLIC_TURNSTILE_SITE_KEY` in `wrangler.jsonc` (and `.env` for local runs) and deploy.

Do steps 2 and 3 together: once Supabase requires CAPTCHA, a form without the widget can no longer sign in or sign up.

Sign-ups and password resets are also limited per hour in the database (3 sign-ups and 5 resets per IP, 20 sign-ups site-wide; `src/lib/authAttempts.ts`). The Worker hashes the IP with a key derived from `SUPABASE_SERVICE_ROLE_KEY` (a Cloudflare secret) before it reaches the database, and the 15-minute cron deletes accounts left unconfirmed for 7 days.

**Spotter Guide pictures (optional).** `SPOTTER_TOKEN` is a Cloudflare secret that lets `npm run spotter` fetch each season's liveries and send back car pictures drawn by iRacing. See [docs/spotter-guide.md](docs/spotter-guide.md).

**Never commit a Supabase service role key.** The site does not need one.

Operational settings, such as the incident reporting window and the incident appeal window, are edited by admins in the browser under **Admin → Site Properties**, not in code.

## Project structure

```
src/
  components/     Reusable Astro components (results tables, cards, dialogs)
  layouts/        Public and admin page layouts
  lib/            Data access and business logic (see below)
  pages/          Routes; pages/admin holds the admin portal
  scripts/        Small client-side scripts
  styles/         Global styles, fonts and theme tokens
  middleware.ts   Edge caching and request handling
supabase/
  migrations/     Baseline + timestamped migrations (applied by CI on merge); archive/ holds the old ones
  down/           Undo script for each migration
  data-fixes/     One-off data corrections, applied by hand and logged
  tools/          Migration checks, schema dump/compare and one-off scripts
  seed/           Seed data and the roster seed generator
docs/             Project documentation and history
public/           Static assets and CSV import templates
wrangler.jsonc    Cloudflare Workers configuration
```

Key modules in `src/lib`:

| Module                                                          | Responsibility                                         |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| `supabase.ts`                                                   | Fetch-based Supabase client and environment resolution |
| `auth.ts`                                                       | Sessions, roles and display names                      |
| `results.ts`                                                    | Results, standings and season context                  |
| `penalties.ts`, `penaltyActions.ts`                             | Penalty engine and admin actions                       |
| `incidents.ts`, `incidentReports.ts`, `incidentAppeals.ts`      | Incident reporting, posting and appeals                |
| `raceResultsImport.ts`, `importTemplates.ts`, `orphanRounds.ts` | Results import and orphaned-round handling             |
| `newsRecap.ts`                                                  | Automatic race recap articles                          |
| `siteSettings.ts`, `pageBanners.ts`, `activityLog.ts`           | Site configuration and auditing                        |

## Database

**Migrations.**

- `supabase/migrations/` starts from a two-part baseline: production's full schema as of 2026-10-20.
- New changes are timestamped files, `YYYYMMDDHHMMSS_description.sql`, each with a header comment saying what it does and why.
- Every migration ships with an undo script, `supabase/down/<same name>.down.sql`, in the same pull request.
- Never edit or delete a migration once it has been applied. Undo it with a new migration whose body is its down script.
- **Expand, then contract.** A migration applies while the old code is still serving traffic, so it must keep the code currently on `main` working. Add columns, tables or functions first, switch the code over in a later PR, and only then remove what the old code needed.
- **If a deploy stops at the apply step,** the run's log names the failing migration, and production keeps its previous schema and code. Fix it in a new PR. A migration that never applied may be corrected in place: `migrations-static` reads production's history (read-only) and allows the edit only when that version never ran. Pull your branch up to date with `main` before merging a migration; out-of-order timestamps still apply (`--include-all`), but merging in order keeps the history easy to read.
- The pre-baseline files live in `supabase/migrations/archive/`; they are never run again.

**How migrations reach production.** The `deploy.yml` workflow runs on every merge to `main`, in this order, and stops at the first failure:

1. The build and test gates.
2. A drift check that production still matches the migrations.
3. `supabase db push`, which applies anything pending.
4. `wrangler deploy`.
5. A smoke check of the live site.

**Pull-request checks.** `migrations-pr.yml` runs on every pull request:

- `migrations-static` checks names, down scripts and the archive.
- `migrations-rebuild` rebuilds a throwaway database from the migrations and exercises each new down script.
- `migrations-dry-run` lists what would be applied to production.

Pull requests from forks never see production credentials.

**Data fixes.** Corrections to specific rounds' data go in `supabase/data-fixes/`, never in `migrations/`. They are applied by hand (or by Claude with the owner's OK) and logged in `supabase/data-fixes/README.md`. CI never runs them.

**Credentials.** These live only in GitHub, never in the repo:

- `CI_READONLY_DB_URL`, a repository secret: role `ci_reader`, which can read only the migration history.
- `PRODUCTION_DB_URL`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, in the `production` environment, limited to `main`.

Database URLs use Supabase's session-pooler form, because GitHub runners are IPv4-only: `postgresql://<role>.<project-ref>:<password>@aws-1-us-west-2.pooler.supabase.com:5432/postgres`.

**Results pipeline.** An external pipeline loads race results into `curated_rounds`, `curated_race_results` and `curated_qualifying`. The baseline creates these tables, so a fresh database is complete without the pipeline.

**Scoring** is calculated in Postgres by `score_round(subsession_id)`, which writes `race_score_results`. Triggers on the scoring inputs (results, penalties, drivers, seasons, rulesets and so on) rescore the rounds a change touches. Pages read `race_score_results_public`, which hides an unposted round's penalties from non-admins. Rounds that cannot be scored are listed in `scoring_issues`. The legacy `race_scores` rows are kept, read-only, in `race_scores_archive`.

**Round stats.** The database also keeps each round's standings building blocks: `round_driver_stats` (one row per driver per round: points for each view and every counting stat), `round_team_stats` (each team's top-2 points per round for the overall, Alpha and Delta competitions) and `round_penalty_points` (penalty points of posted rounds). Triggers on their inputs queue the rounds a transaction touches, and one refresh per round runs at commit, from the set a signed-out visitor sees. A failed refresh is listed in `round_stats_issues` (admins only) and keeps a posted round's previous rows; an unposted round's rows are removed instead, so it shows as missing rather than penalised. `scoring_settings.triggers_enabled = false` (the scoring kill switch) stops the refresh too, except after an unposting, which is always refreshed; `rebuild_season_stats(season_id)` (admins or `service_role`) rebuilds every round of a season, also with the switch off, and fills the tables after the migration. `round_stats_status(season_ids)` says, per season, whether the stored stats are current (anyone may call it; it returns only a flag and a short reason). Drop weeks, tiebreaks and ranking stay in `src/lib/results`. `supabase/checks/round-stats-fixtures.sql` checks all of this in CI.

**How pages read the round stats.** Standings (the drivers views), the home widget, the driver profile, Driver Stats, Hall of Fame, Team Stats and Champions read these tables through `src/lib/results/roundStatsAdapter.ts`, which hands them to the same ranking code (`finalizeStandings`, drop weeks, tiebreaks, `resolveLayout` for km and corners). The Teams view and the results pages keep reading `race_score_results_public` per race. Before using a season's stored rows, a page asks `round_stats_status` (one call for every season it shows); a season that is not current (before the backfill, after a failed refresh, with the kill switch off, or with stats older than the scores or the posting) is computed from the score rows for that render and `round stats incomplete: season <name> (<reason>)` is logged, so a page never shows stale numbers. If the call itself fails, every season is computed that way. The driver profile reads only the seasons that driver raced, plus any season that is not current, so a profile is never empty before the backfill. Its Awards card is a separate fragment, `/drivers/<id>/awards`, edge-cached for 10 minutes and then served stale for up to 60 more while it refreshes, because its season awards cover every season: after an import the awards can lag by up to about 70 minutes. An id that isn't a known driver gets a 404 from both driver fragments, uncached, before any heavy read. Each request keeps a memo of reference reads (`src/lib/requestMemo.ts`); under `wrangler dev` the response carries `X-ATC-Subrequests`, the number of REST reads the render made.

**Driver profile.** `/drivers/<id>` is a list of views under two filters, Season and Count. [docs/driver-profile.md](docs/driver-profile.md) explains the design and how to add a view.

**Storage buckets:** `logos`, `photos` and `banners` are public; `imports`, `incident-appeals` and `race-interviews` are private.

**`SECURITY DEFINER` functions** back the operations that need elevated access, such as admin user management. They are the only route to that data; client code never holds elevated credentials.

## Authentication and admin access

Users sign in with email and password through Supabase Auth. Each user has a row in `profiles` with a `role` (`admin`, `staff` or `driver`) and an optional link to a driver in the roster. A linked user is shown by their driver name throughout the site. Sign-in through iRacing is planned.

- **Admin** can do everything in the admin portal.
- **Staff** have the same admin portal, except that Admin → Users is read-only for them and they can't open Site Properties (including the champion and Hall of Fame photo pages), Seasons, Rulesets, Media or Circuits. The database enforces this: `private.is_admin()` means Admin or Staff, `private.is_full_admin()` means Admin only, and the restricted areas' policies, the banners, logos and photos storage policies, the profiles guard and `admin_delete_user` use the full-Admin check (`supabase/migrations/20261109120000_staff_role_and_broadcaster.sql`, `20261109120001_staff_restricted_areas.sql`).
- **Broadcaster** is not a role but a marker on one account (`profiles.is_broadcaster`, unique, never together with a driver link). The account sees hidden drivers' names like a linked driver, is the only one with **View as Broadcaster** in the footer (the spoiler-free mode that hides the latest round), and has its own page, `/broadcaster`, for its email and password. A signed-in account with no driver can claim it once from the Link Driver page; an Admin can assign, move or remove it from Admin → Users.

To create the first admin, sign up on the site, then run this in the SQL editor with that user's id:

```sql
update profiles set role = 'admin' where id = '<auth-user-uuid>';
```

After that, admins manage other users from **Admin → Users**: linking drivers, changing roles (Driver, Staff, Admin), assigning the Broadcaster and removing accounts.

## Results, scoring and penalties

1. Race data arrives from the results pipeline, or is uploaded under **Admin → Import**.
2. A round appears on the site once it has a season and an event. Rounds missing either show up in the **Orphaned Rounds** table on **Admin → Events**, where an admin picks the season and event to link.
3. Scoring needs the round's season to have a scoring ruleset, the event to have a race format, the season to be unlocked, and drivers to be matched by iRacing customer id.
4. Scores update automatically: the scoring triggers rescore a round whenever its results, penalties, drivers, season or ruleset change. **Admin → Seasons → Recalculate** (`rescore_season`) rescores a whole season.
5. Penalties (time, points and DSQ, with appeal values once appealed) are applied by `score_round` in the database; the results page only formats the margins and race times.
6. Incident reporting follows three admin-configurable windows. Drivers may report incidents for a set number of hours after the race. Admins then post the report, which is when penalties and adjustments become visible on the public results page. Drivers may submit appeals, with up to three files, for a set number of hours after posting.

## Series iRating

Advanced Stats → Series iRating rates every driver on ATC series races only. It is not iRacing's iRating. There are four ratings: Overall, plus one each for Alpha, Gamma and Delta. Each driver starts every rating at 1350.

**Formula.** The ratings use iRacing's classic method:

- The scale is `1600 / ln 2`.
- Each driver's expected score is their summed chance of beating every driver in the field, themselves included, minus 0.5.
- A fudge term is added: `(N/2 − position) / 100`.
- The change is `(N − position − expected − fudge) × 200 / N`.

Everyone in a race moves at once from their before-race rating. Decimals are kept, and only the display rounds. `private.rating_race()` in `20261121120000_series_irating.sql` is the code that runs; `src/lib/rating/iRating.ts` is its tested reference. A field of one, whether the whole race or one class within it, changes nobody. A disqualified driver is placed last. Until a round's incident report is posted, raw finishing positions are used; after posting, final positions are used, matching what the results page shows.

**When ratings update.** Ratings update automatically:

1. Any change to a round's scored rows (`race_score_results`), its start time, its deletion, or its posting queues a recompute.
2. The recompute runs from the earliest affected race, in time order.
3. A small change is recomputed when the transaction commits. Above 40 races, or when the recompute fails, the work stays queued, and the Worker's existing 15-minute cron finishes it through `rating_process_pending()`, using the service role.

Pages only read the stored summaries, through the masked view `series_ratings_shown`. Hidden drivers appear as "Hidden Driver" with no link.

**Admin rebuild.** A full admin can recompute every rating from scratch with `select public.rating_rebuild();` in the SQL editor. It returns the number of races rated.

**Kill switch.** The scoring kill switch (`private.scoring_triggers_enabled()`) pauses the ratings too. Changes keep queueing, and the next cron run after the switch is turned back on catches up. `private.rating_state` records the last run and the last error.

## Deployment

The site deploys as a Cloudflare Worker with static assets. Production deploys run from GitHub Actions (`.github/workflows/deploy.yml`) on every merge to `main`, after any pending migrations apply, so code never goes live ahead of its schema. Cloudflare's own Git auto-deploy is off. The repository variable `DEPLOY_FROM_ACTIONS=true` switches the workflow on.

- **Emergency deploy without migrations:** the repo owner can run the workflow by hand with `skip_apply`.
- **Manual deploy:** `npm run deploy` still works, but skips the migration and smoke checks.

Points to know:

- `wrangler.jsonc` is the source of truth for configuration. The Worker name must match the project name in Cloudflare.
- The `vars` block must list every runtime variable. When it exists, Wrangler drops any variable set only in the dashboard.
- The Workers Free plan caps CPU at 10 ms per request and limits subrequests. Pages share data-loading work to stay within this; upgrading to Workers Paid raises the limits.
- In Supabase, add the site's URLs under **Authentication → URL Configuration** so sign-in and password-reset links redirect correctly.

A GitHub Actions workflow (`.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests.

## Maintenance tasks

**Refresh the roster.** Run `npm run generate-seed -- /path/to/roster.xlsx`, then apply the regenerated `seed_teams.sql` and `seed_drivers.sql` in the SQL editor.

**Rescore a season.** Press **Recalculate** for the season on **Admin → Seasons**, or call `rescore_season(season_id)`.

**Fix a round that is missing from the site.** Open **Admin → Events → Orphaned Rounds** and link it to a season and event.

**Measure page performance.** Run `node scripts/perf-check.mjs` to measure the five model pages (home, a posted round's results and incidents, standings, a driver profile) on the live site. It times two plain GETs of each page and its fragment, with the `X-ATC-Cache` header, and runs Lighthouse three times with the mobile preset and three with the desktop preset. Then it writes `report.md` and `report.json` to `perf-reports/<UTC timestamp>/`, which git ignores. The script only sends GET requests, with no cookies. It needs Chrome or Edge; set `CHROME_PATH` if neither is found. `--pages home --runs 1` makes a quick partial run, and `--base` points it at another https site or at `http://localhost`. To compare two runs, use `node scripts/perf-check.mjs --compare perf-reports/<before> perf-reports/<after>`.

## Conventions

- **Brand colors:** blue `#4369F5`, red `#F5426E`, gold `#F5C642`.
- **Fonts:** Teko and Roboto, self-hosted as `woff2` files under `public/fonts/` (latin and latin-ext, plus Roboto's Greek subset for symbols such as Δ), with the `@font-face` rules and licence notes in `src/styles/global.css`. No page requests Google Fonts. To add a weight, add `@font-face` rules for it in both subsets, copying the `unicode-range` values Google Fonts serves; Google's files are variable fonts, so the existing files usually already cover the weight. A new or changed file gets a new version suffix (`-v2`), because `public/_headers` caches `/fonts/*` as immutable for a year.
- **Page scripts:** `src/layouts/Layout.astro` loads only the site-wide scripts. A script for one feature (local times, add to calendar, lightbox, CSV export, driver picker search, logo select, Hall of Fame filter, circuit layout detail) is imported by each page that renders its hook, or by the shell of the fragment that renders it; `tests/structure/frontEnd.test.ts` checks the list.
- **Buttons:** use the shared `.btn` classes (`btn btn-primary|danger|gold|neutral`, optional `btn-sm`/`btn-lg`) defined in `src/styles/global.css`, not one-off styling.
- **Corners:** the whole site uses a "slightly rounded" radius scale set in `tailwind.config.mjs`; change it there, not per element.
- **Themes:** light and dark are both supported.
- **Data access** goes through `src/lib`, not directly from pages.
- **Security belongs in the database** (RLS and `SECURITY DEFINER` functions), never only in the UI.
- **Schema changes** are new timestamped migrations with a down script. Do not edit applied ones.
- **Comments explain why**, not what.
- **Lint and format:** `npm run lint` (ESLint, warnings only, never blocks) and `npm run format` (Prettier). `.astro` files are excluded from Prettier because its Astro plugin changes rendered whitespace. The one-time formatting commit is listed in `.git-blame-ignore-revs`; run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so `git blame` skips it.

## Further reading

- [`docs/development-log.md`](docs/development-log.md): the original long-form README, kept as a chronological record of how each feature was built (v0.1–v0.43). It is an archive, not maintained documentation.
- Migration file headers in `supabase/migrations/` (and `supabase/migrations/archive/` for the old ones) document the reasoning behind each schema change.
