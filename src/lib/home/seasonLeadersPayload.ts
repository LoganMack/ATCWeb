/**
 * The Season Leaders card's data block (D4, BR9.1): every list, plus one lookup of the drivers that appear
 * in any of them, carrying display fields only. Names come from drivers_shown already masked, so no hidden
 * name reaches the page; the browser script builds rows from this with textContent and attributes only.
 */
import { shortDriverName } from '../db/circuits';
import { resizedImageUrl } from '../db/drivers';
import { carNumberText } from '../carNumber';
import { countryName } from '../countries';
import { classTagFull } from '../classColors';
import { driverHref } from '../privacy';
import { teamInitials } from '../teamLogo';
import { displayCarName } from '../versionTags';
import { listKey } from '../awardCategories';
import type { DriverBasic } from '../results/rows';
import type { DriverSeasonExtras } from '../results/seasonCarTeam';
import type { LeaderList } from '../results/seasonLeaders';
import { withSeasonNumbers, type SeasonNumberBook } from '../seasonCarNumbers';

/** One logo slot: an image, or the initials tile TeamLogo draws when there is none. */
export interface LeaderLogo {
  src: string | null;
  initials: string;
  title: string;
  /** Car logos are tinted in the light theme, as CarLogos does. */
  tint: boolean;
  /** The car column's "+" for a driver with more than one car. */
  more: boolean;
}

export interface LeaderDriverCell {
  /** "F. Lastname", or "Hidden Driver". */
  name: string;
  /** As typed, so 04 shows as 04. */
  number: string | null;
  /** Null for a hidden driver: no profile link (BR9.1). */
  href: string | null;
  /** Lower-case ISO codes for the flag tile. */
  flags: string[];
  flagTitle: string;
  car: LeaderLogo | null;
  team: LeaderLogo | null;
}

export interface PayloadRow {
  /** Driver id, a key of `drivers`. */
  d: string;
  p: number;
  v: string;
  /** Class name for the Overall tag. */
  c: string | null;
  /** Round label on margin rows. */
  r: string | null;
}

export interface SeasonLeadersPayload {
  lists: Record<string, PayloadRow[]>;
  drivers: Record<string, LeaderDriverCell>;
  /** Class name -> the class tag's classes, as on the Standings card. */
  classTags: Record<string, string>;
}

const LOGO_WIDTH = 96;

function driverCell(driver: DriverBasic, extras: DriverSeasonExtras | undefined): LeaderDriverCell {
  const flags = [driver.nationality_1, driver.nationality_2]
    .map((c) => c?.toLowerCase() ?? '')
    .filter((c) => /^[a-z]{2}$/.test(c));
  const car = extras?.cars[0];
  const team = extras?.teams[0];
  const carTitle = (extras?.cars ?? [])
    .map((c) => `${displayCarName(c.carName)}: ${c.races} race${c.races === 1 ? '' : 's'}`)
    .join('\n');
  return {
    name: shortDriverName(driver.name),
    number: carNumberText(driver),
    href: driverHref(driver),
    flags,
    flagTitle: flags.map((c) => countryName(c)).join(' / '),
    car: car
      ? {
          src: resizedImageUrl(car.logoUrl, { width: LOGO_WIDTH }),
          initials: teamInitials(displayCarName(car.carName)),
          title: carTitle,
          tint: true,
          more: (extras?.cars.length ?? 0) > 1,
        }
      : null,
    team: team
      ? {
          src: resizedImageUrl(team.logoUrl, { width: LOGO_WIDTH }),
          initials: teamInitials(team.teamName),
          title: team.teamName,
          tint: false,
          more: false,
        }
      : null,
  };
}

/**
 * The driver records Season Leaders shows, each leader with their number for the card's season (FR3.7): a
 * driver in any list took part in it (BR2.1). Everyone else keeps the primary number.
 */
export function leaderDriversForSeason(
  lists: readonly LeaderList[],
  drivers: readonly DriverBasic[],
  seasonId: string,
  book: SeasonNumberBook,
): DriverBasic[] {
  const leaders = new Set(lists.flatMap((list) => list.rows.map((r) => r.driverId)));
  return withSeasonNumbers(drivers, seasonId, book, leaders);
}

export function buildSeasonLeadersPayload(
  lists: readonly LeaderList[],
  drivers: readonly DriverBasic[],
  extras: ReadonlyMap<string, DriverSeasonExtras>,
  classNames: readonly string[],
): SeasonLeadersPayload {
  const driverById = new Map(drivers.map((d) => [d.id, d]));
  const payload: SeasonLeadersPayload = {
    lists: {},
    drivers: {},
    classTags: Object.fromEntries(classNames.map((n) => [n, classTagFull(n)])),
  };
  for (const list of lists) {
    payload.lists[listKey(list.category, list.leaderClass)] = list.rows.map((r) => ({
      d: r.driverId,
      p: r.position,
      v: r.valueText,
      c: r.className,
      r: r.roundLabel,
    }));
    for (const r of list.rows) {
      const driver = driverById.get(r.driverId);
      if (driver && !payload.drivers[r.driverId])
        payload.drivers[r.driverId] = driverCell(driver, extras.get(r.driverId));
    }
  }
  return payload;
}
