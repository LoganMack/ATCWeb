/**
 * The Lineup Changes render model (U9, BR1.13 to BR1.23): the empty-state message, or the two columns, the
 * lines between them, the phone cards and the team list for the Teams filter. Pure. Driver and team ids stay
 * here: a seat carries a board-local key (d1, d2, ...) and a profile link only for a visible driver, so a hidden
 * driver's id never reaches markup, and teams are keyed t1, t2, ... for the filter.
 */
import { carNumberText } from '../carNumber';
import { normaliseLogoColour } from '../circuitCategory';
import { driverHref, HIDDEN_DRIVER_NAME } from '../privacy';
import { resolveTeamLogo } from '../results/rows';
import type { Classified, LineupSeason, LineupStatus } from './classify';
import { placeRows } from './geometry';

export { GAP_UNITS, linePath, ROW_UNITS } from './geometry';

export interface LineupTeam {
  id: string;
  name: string;
  primary_color_hex: string | null;
  logo_url: string | null;
}

/** A drivers_shown row: a hidden driver's name arrives already masked. */
export interface LineupDriver {
  id: string;
  name: string;
  car_number: number | null;
  car_number_text?: string | null;
  is_hidden: boolean | null;
}

export interface SeasonCarNumber {
  driver_id: string;
  car_number: number;
  car_number_text?: string;
}

/** Each driver's saved number for a season; null for "no number in that season". */
type SeasonNumbers = Map<string, SeasonCarNumber | null>;

export interface Seat {
  /** "d1", "d2", ... for a changed driver; null for a stayer. */
  key: string | null;
  name: string;
  /** null when hidden or unknown. */
  href: string | null;
  hidden: boolean;
  /** For sorting; `numberText` is what shows. */
  number: number | null;
  numberText: string | null;
  status: LineupStatus;
  /** The phone card's tag: "from Redline", "new", "returning", "was Volt GP". */
  tag: string | null;
  /** Read after the visible name, so it starts with a comma: ", moved from Redline to Apex Racing". */
  srText: string;
  /** The visible highlight label, "Ruiz: Redline → Apex Racing". */
  label: string;
  /** Row centre, in row units. */
  y: number;
  /**
   * The team the Teams filter hides this seat with: its group's team, the team joined (New to ATC) or the
   * team left (Left ATC); null when that team is unknown, so the seat is never filtered out.
   */
  teamKey: string | null;
}

export interface Group {
  kind: 'team' | 'joined' | 'left';
  /** The team's filter key for a team group; null for New to ATC and Left ATC. */
  teamKey: string | null;
  name: string;
  /** Validated #rrggbb, else null (the muted token). */
  colour: string | null;
  logoUrl: string | null;
  seats: Seat[];
}

export interface Column {
  groups: Group[];
}

export interface BoardTeam {
  key: string;
  name: string;
}

export interface Line {
  key: string;
  y1: number;
  y2: number;
  colour: string | null;
  dashed: boolean;
}

export type LineupBoard =
  | { kind: 'message'; text: string }
  | {
      kind: 'board';
      previousLabel: string;
      currentLabel: string;
      left: Column;
      right: Column;
      lines: Line[];
      /** "No lineup changes from ATC17." when nothing changed (BR1.14), else null. */
      noChanges: string | null;
      /** Every team on the board, A to Z, for the Teams filter. */
      teams: BoardTeam[];
      cards: Group[];
      leftCard: Seat[];
      height: number;
    };

export interface BoardInput {
  season: LineupSeason | null;
  previous: LineupSeason | null;
  classified: readonly Classified[];
  teams: readonly LineupTeam[];
  drivers: readonly LineupDriver[];
  currentNumbers: readonly SeasonCarNumber[];
  previousNumbers: readonly SeasonCarNumber[];
  /**
   * Drivers who can hold a number in that season (BR2.1): it is current or they took part in it. Anyone else
   * shows no number, whatever override or primary number they have. Omitted means everyone can.
   */
  currentEligible?: ReadonlySet<string> | null;
  previousEligible?: ReadonlySet<string> | null;
  seasonLogos: Map<string, string>;
}

export const JOINED_GROUP_NAME = 'New to ATC';
export const LEFT_GROUP_NAME = 'Left ATC';
const UNKNOWN_DRIVER = 'Unknown driver';
const UNKNOWN_TEAM = 'Unknown team';

/** The one message shown instead of the board, checked in this order (BR1.13). */
export function lineupMessage(
  season: LineupSeason | null,
  previous: LineupSeason | null,
  hasCurrent: boolean,
  hasPrevious: boolean,
): string | null {
  if (!season) return 'No lineups have been set yet.';
  if (!previous) return `${season.name} is the first season, so there's no earlier lineup to compare with.`;
  if (!hasCurrent) return `No lineups have been set for ${season.name} yet.`;
  if (!hasPrevious)
    return `No lineups were set for ${previous.name}, so there's nothing to compare ${season.name} with.`;
  return null;
}

/** The one line kept from the old counts (BR1.14): it says an empty board is empty on purpose. */
export function lineupNoChanges(classified: readonly Classified[], previousName: string): string | null {
  return classified.some((c) => c.status !== 'stayed') ? null : `No lineup changes from ${previousName}.`;
}

const prevTeamOf = (c: Classified) => (c.status === 'stayed' ? c.toTeamId : c.fromTeamId);

function byNumberThenName(a: Seat, b: Seat): number {
  if (a.number !== b.number) {
    if (a.number === null) return 1;
    if (b.number === null) return -1;
    return a.number - b.number;
  }
  return a.name.localeCompare(b.name);
}

export function buildLineupBoard(input: BoardInput): LineupBoard {
  const { season, previous, classified } = input;
  const message = lineupMessage(
    season,
    previous,
    classified.some((c) => c.toTeamId !== null),
    classified.some((c) => prevTeamOf(c) !== null),
  );
  if (message || !season || !previous) return { kind: 'message', text: message ?? '' };

  const teams = new Map(input.teams.map((t) => [t.id, t]));
  const drivers = new Map(input.drivers.map((d) => [d.id, d]));
  // A null entry means "no number in that season" and stops the fall-back to today's number.
  const numbersFor = (rows: readonly SeasonCarNumber[], eligible: ReadonlySet<string> | null | undefined) => {
    const map: SeasonNumbers = new Map(rows.map((n) => [n.driver_id, n]));
    if (eligible) for (const c of classified) if (!eligible.has(c.driverId)) map.set(c.driverId, null);
    return map;
  };
  const currentNumbers = numbersFor(input.currentNumbers, input.currentEligible);
  const previousNumbers = numbersFor(input.previousNumbers, input.previousEligible);
  const teamName = (id: string | null) => (id ? (teams.get(id)?.name ?? UNKNOWN_TEAM) : UNKNOWN_TEAM);
  const colourOf = (id: string | null) => (id ? normaliseLogoColour(teams.get(id)?.primary_color_hex) : null);
  const logoOf = (id: string, seasonId: string) => {
    const team = teams.get(id);
    return team ? resolveTeamLogo(team, seasonId, input.seasonLogos) : null;
  };

  // One shared team order for both columns: A to Z by name (BR1.17, Q2 A).
  const teamIds = new Set<string>();
  for (const c of classified) {
    const before = prevTeamOf(c);
    if (before) teamIds.add(before);
    if (c.toTeamId) teamIds.add(c.toTeamId);
  }
  const order = [...teamIds].sort(
    (a, b) => teamName(a).toLowerCase().localeCompare(teamName(b).toLowerCase()) || a.localeCompare(b),
  );
  const position = new Map(order.map((id, i) => [id, i]));
  const teamKeys = new Map(order.map((id, i) => [id, `t${i + 1}`]));
  const teamKeyOf = (id: string | null) => (id ? (teamKeys.get(id) ?? null) : null);

  const keys = new Map<string, string>();
  for (const c of classified) if (c.status !== 'stayed') keys.set(c.driverId, `d${keys.size + 1}`);

  function seat(c: Classified, numbers: SeasonNumbers, teamId: string | null): Seat {
    const shown = drivers.get(c.driverId);
    const hidden = shown?.is_hidden === true;
    const name = !shown ? UNKNOWN_DRIVER : hidden ? HIDDEN_DRIVER_NAME : shown.name;
    // A hidden driver's number still shows, as on standings and results (BR1.16, Q1 A); an unknown one has none.
    const seasonNumber = numbers.get(c.driverId);
    const car = !shown ? null : seasonNumber !== undefined ? seasonNumber : shown;
    const from = teamName(c.fromTeamId);
    const to = teamName(c.toTeamId);
    const text = {
      stayed: { tag: null, srText: '', label: '' },
      moved: {
        tag: `from ${from}`,
        srText: `, moved from ${from} to ${to}`,
        label: `${name}: ${from} → ${to}`,
      },
      joined: c.returning
        ? {
            tag: 'returning',
            srText: `, returning to ATC, joined ${to}`,
            label: `${name}: Returning → ${to}`,
          }
        : { tag: 'new', srText: `, new to ATC, joined ${to}`, label: `${name}: New to ATC → ${to}` },
      left: { tag: `was ${from}`, srText: `, left ATC, was ${from}`, label: `${name}: ${from} → Left ATC` },
    }[c.status];
    return {
      key: keys.get(c.driverId) ?? null,
      name,
      href: shown ? driverHref({ id: shown.id, is_hidden: hidden }) : null,
      hidden,
      number: car?.car_number ?? null,
      numberText: carNumberText(car),
      status: c.status,
      ...text,
      y: 0,
      teamKey: teamKeyOf(teamId),
    };
  }

  function teamGroups(member: (c: Classified) => string | null, numbers: SeasonNumbers, seasonId: string) {
    return order
      .map((id): Group => ({
        kind: 'team',
        teamKey: teamKeyOf(id),
        name: teamName(id),
        colour: colourOf(id),
        logoUrl: logoOf(id, seasonId),
        seats: classified
          .filter((c) => member(c) === id)
          .map((c) => seat(c, numbers, id))
          .sort(byNumberThenName),
      }))
      .filter((g) => g.seats.length > 0);
  }

  function changeGroup(
    kind: 'joined' | 'left',
    teamOf: (c: Classified) => string | null,
    numbers: SeasonNumbers,
  ) {
    const seats = classified
      .filter((c) => c.status === kind)
      .map((c) => ({ pos: position.get(teamOf(c) ?? '') ?? order.length, seat: seat(c, numbers, teamOf(c)) }))
      .sort((a, b) => a.pos - b.pos || byNumberThenName(a.seat, b.seat))
      .map((s) => s.seat);
    const name = kind === 'joined' ? JOINED_GROUP_NAME : LEFT_GROUP_NAME;
    return seats.length > 0
      ? [{ kind, teamKey: null, name, colour: null, logoUrl: null, seats } satisfies Group]
      : [];
  }

  // Left: S-1's teams, then the joiners (with S numbers). Right: S's teams, then the leavers (with S-1 numbers).
  const leftGroups = [
    ...teamGroups(prevTeamOf, previousNumbers, previous.id),
    ...changeGroup('joined', (c) => c.toTeamId, currentNumbers),
  ];
  const rightGroups = [
    ...teamGroups((c) => c.toTeamId, currentNumbers, season.id),
    ...changeGroup('left', (c) => c.fromTeamId, previousNumbers),
  ];
  const leftHeight = place(leftGroups);
  const rightHeight = place(rightGroups);

  const leftY = seatYByKey(leftGroups);
  const rightY = seatYByKey(rightGroups);
  const lines: Line[] = [];
  for (const c of classified) {
    const key = keys.get(c.driverId);
    if (!key) continue;
    lines.push({
      key,
      y1: leftY.get(key) ?? 0,
      y2: rightY.get(key) ?? 0,
      colour: c.status === 'left' ? null : colourOf(c.toTeamId),
      dashed: c.status === 'left',
    });
  }

  return {
    kind: 'board',
    previousLabel: previous.name,
    currentLabel: season.name,
    left: { groups: leftGroups },
    right: { groups: rightGroups },
    lines,
    noChanges: lineupNoChanges(classified, previous.name),
    teams: order.map((id) => ({ key: teamKeys.get(id) ?? '', name: teamName(id) })),
    cards: rightGroups.filter((g) => g.kind === 'team'),
    leftCard: rightGroups.find((g) => g.kind === 'left')?.seats ?? [],
    height: Math.max(leftHeight, rightHeight),
  };
}

/** Sets each seat's row centre and returns the column height (placeRows, the rule the filter's relayout uses). */
function place(groups: Group[]): number {
  const { centres, height } = placeRows(
    groups.map((g) => ({ heading: g.kind !== 'team', rows: g.seats.length })),
  );
  groups.forEach((g, i) => g.seats.forEach((s, j) => (s.y = centres[i][j])));
  return height;
}

function seatYByKey(groups: Group[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of groups) for (const s of g.seats) if (s.key) out.set(s.key, s.y);
  return out;
}
