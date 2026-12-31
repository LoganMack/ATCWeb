# Driver profile

How `/drivers/<id>` is put together, and how to add to it.

## The idea

**One driver, one set of filters, one view at a time.**

- **Who** is the banner: name, number, photo and bio, then one line of class, flag, team, kudos, Hall of Fame and status. A slanted block in the class colour holds the big number and the driver's car: every livery of theirs that iRacing has drawn (see [Spotter Guide](spotter-guide.md)), taking turns with a cross-fade, newest season first and the active one first in each; else a plain picture of the car last raced, else none. Under 768 px the block is a band across the top. A hidden driver never shows a car, and none is read for one.
- **How to count** is three filters that apply to everything they can. _Season_ narrows the page to one season. _Class_ switches between positions against the whole field (Overall) and within the class (Class); the address and the code call it `count`. _Show Percentages_ (`percent=1`) turns every figure that can honestly be a percentage into one.
- **What to look at** is a list of views. Each fact has one home: a view never repeats another view's table. With one season picked, the totals card shows its awards and moves as short tags; the full lists are in Awards and Career Moves.
- A chart is there only when it shows something its table doesn't. Splits and Best Laps have none.

The totals card above the views follows all three filters. The owner also gets their own private views (Liveries, Account & Privacy, Email Notifications, Incident Management and Interview Management). Opening one is the same thing as pressing Edit Profile, and unsaved changes are kept between them.

## Where things are

| Piece                                      | File                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| List of views, default view, counts        | `src/lib/driverPage/views.ts`                                              |
| One season's rows, and the totals          | `src/lib/driverPage/season.ts`                                             |
| Chart numbers                              | `src/lib/driverPage/charts.ts`                                             |
| What each percentage divides by            | `src/lib/driverPage/percent.ts`                                            |
| Data loading                               | `src/lib/driverPage/load.ts`                                               |
| The header, and its car                    | `src/components/ProfileHeader.astro`, `src/lib/driverPage/headerCar.ts`    |
| View components and shared pieces          | `src/components/driverProfile/`                                            |
| Switching, filters, loading                | `src/scripts/driverProfile.ts`                                             |
| Editing and saving                         | `src/scripts/profileEditing.ts`                                            |
| Page shell, main fragment, awards fragment | `src/pages/drivers/[id].astro`, `[id]/fragment.astro`, `[id]/awards.astro` |

## Add a view

1. Add one entry to `PROFILE_VIEWS` in `views.ts`. The side list, the phone dropdown and the address (`?view=<key>`) come from it. Set `allSeasonsOnly` if it makes no sense for one season.
2. Add its icon to `ViewIcon.astro`.
3. Write `src/components/driverProfile/<Name>View.astro`, with its content inside `<ProfileView view="<key>">`. That gives it the card, title and count, and lets the script show and hide it.
4. Render it in `[id]/fragment.astro`, passing rows from the season-narrowed data.

Nothing else needs changing. Reuse what is there first: `ProfileFigure` for a chart with a title and key, `ClassKey`, `SeasonTag`, `MoveTags`, and the site's sortable table, badges and empty states.

To add a private view for the owner, add its entry with `ownerOnly` and its icon the same way, then a card with `panel('<key>')` to `ProfileAccountPanel.astro`. Liveries is two cards, Upload Livery and Saved Liveries, so its panel is not one itself.

## Follow the filters

- **Season**: use the rows `forSeason` returns. Picking a season loads the main fragment again with `?season=<number>`; it runs the same queries, so it costs no extra data. Add new per-season data to `ProfileData` and `forSeason`.
- **Class**: render both versions and mark them `count-overall` and `count-class`. CSS shows the right one, so switching needs no request and no script. In a sortable table, give each its own `data-sort-key`.
- **Show Percentages**: works the same way. Mark the number `percent-off` and the percentage `percent-on` (`PercentCell` in a table), with a rule in `percent.ts`. A figure that can't be a percentage gets neither class and stays as it is.

## Percentages

| Figure                | Shown in                | Divided by                                       |
| --------------------- | ----------------------- | ------------------------------------------------ |
| Wins, Podiums, Top 5s | Totals, Seasons, Splits | Starts of the same card or row                   |
| Poles                 | Totals, Seasons         | Rounds entered                                   |
| Laps Led              | Totals and every table  | Laps the driver completed                        |
| Laps                  | Seasons, Races          | The race's laps, added up over the races started |
| Starts                | Splits                  | All starts under the chosen season               |

- Poles never divide by starts: only race 1 of a round has a pole, so its other races are no chance at one. The Compare page follows the same rule.
- A race's laps are the overall winner's, or the driver's own when higher.
- Titles, positions, averages, CPI, margins, incidents and points stay as they are.
- With nothing to divide by, the figure is a dash, which sorts last.

Scripts inside a fragment never run. If a view needs behaviour, listen from `src/scripts/driverProfile.ts`.

Avoid adding queries: Supabase is on the Free plan, and the page is one of the most visited. Driver names come from the masked views, so never read the base tables here.
