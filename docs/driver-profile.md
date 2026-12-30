# Driver profile

How `/drivers/<id>` is put together, and how to add to it.

## The idea

**One driver, one set of filters, one view at a time.**

- **Who** is the banner: name, number, photo and bio, then one line of class, flag, team, kudos, Hall of Fame and status.
- **How to count** is two filters that apply to everything they can. _Season_ narrows the page to one season. _Count_ switches between positions against the whole field (Overall) and within the class (Class).
- **What to look at** is a list of views. Each fact has one home: a view never repeats another view's table. With one season picked, the totals card shows its awards and moves as short tags; the full lists are in Awards and Career Moves.
- A chart is there only when it shows something its table doesn't. Splits and Best Laps have none.

The totals card above the views follows both filters. The owner also gets their own private views (Liveries, Account & Privacy, Email Notifications, Incident Management and Interview Management). Opening one is the same thing as pressing Edit Profile, and unsaved changes are kept between them.

## Where things are

| Piece                                      | File                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| List of views, default view, counts        | `src/lib/driverPage/views.ts`                                              |
| One season's rows, and the totals          | `src/lib/driverPage/season.ts`                                             |
| Chart numbers                              | `src/lib/driverPage/charts.ts`                                             |
| Data loading                               | `src/lib/driverPage/load.ts`                                               |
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

To add a private view for the owner, add its entry with `ownerOnly` and its icon the same way, then a card with `panel('<key>')` to `ProfileAccountPanel.astro`.

## Follow the filters

- **Season**: use the rows `forSeason` returns. Picking a season loads the main fragment again with `?season=<number>`; it runs the same queries, so it costs no extra data. Add new per-season data to `ProfileData` and `forSeason`.
- **Count**: render both versions and mark them `count-overall` and `count-class`. CSS shows the right one, so switching needs no request and no script. In a sortable table, give each its own `data-sort-key`.

Scripts inside a fragment never run. If a view needs behaviour, listen from `src/scripts/driverProfile.ts`.

Avoid adding queries: Supabase is on the Free plan, and the page is one of the most visited. Driver names come from the masked views, so never read the base tables here.
