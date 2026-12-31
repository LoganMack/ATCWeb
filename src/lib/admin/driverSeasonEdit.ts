/**
 * The driver editor's season sections and probation pair, as pure functions (BR1.2 to BR4.3). The page reads
 * and writes through src/lib/db/drivers.ts; everything it decides is here so it can be tested without a
 * request.
 */
import { carNumberText, parseCarNumber } from '../carNumber';

/** `${driverId}:${seasonId}`, the key participation sets and override maps use. */
export function participationKey(driverId: string, seasonId: string): string {
  return `${driverId}:${seasonId}`;
}

export interface EditorSeason {
  id: string;
  name: string;
  number: number;
  is_current: boolean;
}

/** The seasons a section lists: the ones the driver took part in, plus the current one, newest first (BR1.2). */
export function seasonsShownInEditor<S extends Pick<EditorSeason, 'id' | 'number'>>(
  seasons: readonly S[],
  participatedSeasonIds: ReadonlySet<string>,
  currentSeasonId: string | null,
): S[] {
  return seasons
    .filter((s) => s.id === currentSeasonId || participatedSeasonIds.has(s.id))
    .sort((a, b) => b.number - a.number);
}

// --- Per-season car numbers (BR2.1 to BR2.5) --------------------------------

/** What the number resolver needs to know about seasons: which is current, and who took part in which. */
export interface SeasonEligibility {
  currentSeasonId: string | null;
  /** participationKey(driverId, seasonId) for every pair that took part (BR1.1). */
  participants: ReadonlySet<string>;
}

/** A driver can hold a number in a season only if it is current or they took part in it (BR2.1). */
export function isEligibleForSeason(
  driverId: string,
  seasonId: string,
  eligibility: SeasonEligibility,
): boolean {
  return (
    seasonId === eligibility.currentSeasonId ||
    eligibility.participants.has(participationKey(driverId, seasonId))
  );
}

/** A driver's number in a season: the override, else the primary number, else none (BR2.1, BR2.2). */
export function resolveSeasonCarNumber(
  driver: { id: string; car_number: number | null },
  seasonId: string,
  override: number | null | undefined,
  eligibility: SeasonEligibility,
): number | null {
  if (!isEligibleForSeason(driver.id, seasonId, eligibility)) return null;
  return override ?? driver.car_number ?? null;
}

/** A saved override that readers ignore: its season is finished and the driver did not take part (BR2.2). */
export function isStaleOverride(
  row: { driver_id: string; season_id: string },
  eligibility: SeasonEligibility,
): boolean {
  return !isEligibleForSeason(row.driver_id, row.season_id, eligibility);
}

// --- Section save (BR3.1 to BR3.8) ------------------------------------------

export type SectionKind = 'class' | 'number';

/** One season row as posted: the typed value, the stored override it was rendered with, and Reset. */
export interface PostedSeasonRow {
  seasonId: string;
  value: string;
  /** The stored override when the page was rendered; '' when there was none. */
  original: string;
  reset: boolean;
}

/** The form field names of one row (frontend-components.md). */
export function seasonFieldNames(kind: SectionKind, seasonId: string) {
  return {
    value: `${kind}_${seasonId}`,
    original: `original_${kind}_${seasonId}`,
    reset: `reset_${seasonId}`,
  };
}

/** Reads the posted rows of one section for the listed seasons only; anything else in the form is ignored. */
export function readPostedSection(
  form: { get(name: string): unknown },
  kind: SectionKind,
  seasonIds: readonly string[],
): PostedSeasonRow[] {
  return seasonIds.map((seasonId) => {
    const names = seasonFieldNames(kind, seasonId);
    const text = (name: string) => {
      const v = form.get(name);
      return typeof v === 'string' ? v.trim() : '';
    };
    return {
      seasonId,
      value: text(names.value),
      original: text(names.original),
      reset: form.get(names.reset) === 'on',
    };
  });
}

/** A row whose stored state changes. `target` null deletes the override (BR3.2). */
export interface SectionChange {
  seasonId: string;
  /** The override the page was rendered with; null for none. */
  original: number | null;
  /** The override to store; null means delete it (Reset, an emptied number, or the primary class). */
  target: number | null;
  /** The value the admin typed, when they typed one (not Reset or emptied): what the clash check tests. */
  typed: number | null;
  /** Numbers only: `original` and `target` as typed. Two forms of one number are different overrides (BR2.4). */
  originalText?: string | null;
  targetText?: string | null;
}

export interface RowError {
  seasonId: string;
  message: string;
}

export type SectionPlan = { ok: true; changes: SectionChange[] } | { ok: false; errors: RowError[] };

export interface SectionPlanContext {
  /** The driver's primary class id, or primary (current) car number. */
  primary: number | null;
  /** The primary car number as typed; left out, its plain form. */
  primaryText?: string | null;
  seasonName: (seasonId: string) => string;
  /** Class sections: the class ids that season ran. */
  allowedClassIds?: (seasonId: string) => ReadonlySet<number>;
}

function parseStored(raw: string): number | null {
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

/**
 * Posted rows to the change set (BR3.1, BR3.2): Reset, an emptied number, or the primary value all mean "no
 * override", except that a saved number typed as the current one is kept; a row whose result equals the state it was rendered with is left out. An empty change set is
 * the "Nothing changed." case (BR3.6). Numbers compare as typed, so 04 is an override for a driver who shows 4.
 */
export function planSectionSave(
  kind: SectionKind,
  rows: readonly PostedSeasonRow[],
  ctx: SectionPlanContext,
): SectionPlan {
  const changes: SectionChange[] = [];
  const errors: RowError[] = [];
  const primaryText = carNumberText({ car_number: ctx.primary, car_number_text: ctx.primaryText });
  for (const row of rows) {
    const original = parseStored(row.original);
    const season = ctx.seasonName(row.seasonId);
    const typedValue = !row.reset && row.value !== '';
    if (kind === 'number') {
      const car = typedValue ? parseCarNumber(row.value) : null;
      if (typedValue && !car) {
        const message = `Not saved. ${season}: enter a car number from 0 to 999.`;
        errors.push({ seasonId: row.seasonId, message });
        continue;
      }
      const originalText = original === null ? null : row.original;
      // A saved number stays saved when it matches the current one, or the next change of that would reach it.
      const target = car && (originalText !== null || car.text !== primaryText) ? car : null;
      const targetText = target?.text ?? null;
      if (targetText !== originalText)
        changes.push({
          seasonId: row.seasonId,
          original,
          target: target?.number ?? null,
          typed: car?.number ?? null,
          originalText,
          targetText,
        });
      continue;
    }
    let typed: number | null = null;
    if (typedValue) {
      const n = Number(row.value);
      if (!(Number.isInteger(n) && (ctx.allowedClassIds?.(row.seasonId).has(n) ?? true))) {
        errors.push({
          seasonId: row.seasonId,
          message: `Not saved. ${season}: that class didn't run that season.`,
        });
        continue;
      }
      typed = n;
    }
    const target = typed === null || typed === ctx.primary ? null : typed;
    if (target !== original) changes.push({ seasonId: row.seasonId, original, target, typed });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, changes };
}

/**
 * Rows another admin changed since the page was rendered (BR3.3): the stored override no longer equals the
 * original the page posted. Any hit refuses the whole section. Stored numbers are given as typed.
 */
export function detectConcurrentChanges(
  changes: readonly SectionChange[],
  storedBySeasonId: ReadonlyMap<string, number | string>,
  seasonName: (seasonId: string) => string,
): RowError[] {
  const text = (value: number | string | null | undefined) => (value == null ? null : String(value));
  return changes
    .filter((c) => text(storedBySeasonId.get(c.seasonId)) !== text(c.originalText ?? c.original))
    .map((c) => ({
      seasonId: c.seasonId,
      message: `${seasonName(c.seasonId)} was changed by someone else since you opened this page; it now shows their value.`,
    }));
}

export interface NumberHolder {
  id: string;
  name: string;
  car_number: number | null;
}

export interface NumberClashContext {
  editedDriverId: string;
  drivers: readonly NumberHolder[];
  /** Number overrides for (at least) the seasons being saved. */
  overrides: readonly { driver_id: string; season_id: string; car_number: number }[];
  eligibility: SeasonEligibility;
  seasonName: (seasonId: string) => string;
}

export interface NumberClash extends RowError {
  number: number;
  holderName: string;
}

/**
 * Typed numbers another driver already holds in that season, counting only holders whose number resolves
 * under BR2.1, so a stale override or a finished season's primary number never blocks (BR2.3, BR3.4).
 */
export function findNumberClashes(changes: readonly SectionChange[], ctx: NumberClashContext): NumberClash[] {
  const overrideByKey = new Map(
    ctx.overrides.map((o) => [participationKey(o.driver_id, o.season_id), o.car_number]),
  );
  const clashes: NumberClash[] = [];
  for (const change of changes) {
    if (change.typed === null) continue;
    const holder = ctx.drivers.find(
      (d) =>
        d.id !== ctx.editedDriverId &&
        resolveSeasonCarNumber(
          d,
          change.seasonId,
          overrideByKey.get(participationKey(d.id, change.seasonId)),
          ctx.eligibility,
        ) === change.typed,
    );
    if (holder) clashes.push(numberClash(change, change.typed, holder.name, ctx.seasonName));
  }
  return clashes;
}

/** The BR3.4 message, also used when the database's unique constraint refuses a write (BR3.5). */
export function numberClash(
  change: Pick<SectionChange, 'seasonId' | 'targetText'>,
  number: number,
  holderName: string,
  seasonName: (seasonId: string) => string,
): NumberClash {
  const { seasonId } = change;
  const shown = change.targetText ?? String(number);
  return {
    seasonId,
    number,
    holderName,
    message: `Not saved. ${seasonName(seasonId)}: #${shown} is already used by ${holderName} in that season.`,
  };
}

/** Other drivers' stale overrides holding `number` in a season: the save deletes them first (BR2.5 b). */
export function staleOverridesHolding(
  seasonId: string,
  number: number,
  ctx: Pick<NumberClashContext, 'editedDriverId' | 'overrides' | 'eligibility'>,
): string[] {
  return ctx.overrides
    .filter(
      (o) =>
        o.season_id === seasonId &&
        o.car_number === number &&
        o.driver_id !== ctx.editedDriverId &&
        isStaleOverride(o, ctx.eligibility),
    )
    .map((o) => o.driver_id);
}

/** "ATC12", "ATC12 and ATC9", "ATC12, ATC10 and ATC9". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The confirmation line after a section save, e.g. "Saved classes for ATC12 and ATC9." */
export function savedSectionMessage(
  kind: SectionKind,
  changes: readonly SectionChange[],
  seasonName: (id: string) => string,
): string {
  return `Saved ${kind === 'class' ? 'classes' : 'numbers'} for ${joinNames(changes.map((c) => seasonName(c.seasonId)))}.`;
}

/** The one activity-log label for a section save (BR3.7): each changed season with its new value or "reset". */
export function sectionLogLabel(
  kind: SectionKind,
  driverName: string,
  changes: readonly SectionChange[],
  seasonName: (id: string) => string,
  className: (classId: number) => string = String,
): string {
  const valueText = (c: SectionChange, target: number) =>
    kind === 'class' ? className(target) : `#${c.targetText ?? target}`;
  const parts = changes.map(
    (c) => `${seasonName(c.seasonId)} ${c.target === null ? 'reset' : valueText(c, c.target)}`,
  );
  return `${driverName}: season ${kind === 'class' ? 'classes' : 'numbers'} (${parts.join(', ')})`;
}

// --- Probation pair (BR4.3, BR4.5) ------------------------------------------

/** Null when On Probation and Probation Started agree; otherwise the refusal message (BR4.3). */
export function validateProbationPair(onProbation: boolean, startedAt: string | null): string | null {
  const hasDate = !!startedAt && startedAt.trim() !== '';
  if (onProbation && !hasDate) return 'Not saved. Set the Probation Started date, or untick On Probation.';
  if (!onProbation && hasDate) return 'Not saved. Tick On Probation, or clear the Probation Started date.';
  return null;
}
