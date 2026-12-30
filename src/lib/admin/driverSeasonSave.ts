/**
 * The driver editor's season sections, the parts that read and write (W2, D6): which seasons are listed, and
 * one section save (validate everything first, then write row by row). The decisions are the pure functions
 * in driverSeasonEdit.ts.
 */
import type { SupabaseEnv } from '../db/client';
import {
  deleteDriverSeasonCarNumber,
  deleteDriverSeasonClass,
  getDriverParticipatedSeasonIds,
  getDriverSeasonCarNumbersForDriver,
  getDriverSeasonCarNumbersForSeasons,
  getDriverSeasonClassesForDriver,
  getDriversBasic,
  getSeasonParticipants,
  isUniqueViolation,
  upsertDriverSeasonCarNumber,
  upsertDriverSeasonClass,
} from '../db/drivers';
import { getStandingsExcludedRoundIds } from '../db/rounds';
import { currentSeason } from '../results/shared';
import { carNumberText } from '../carNumber';
import {
  detectConcurrentChanges,
  findNumberClashes,
  numberClash,
  planSectionSave,
  readPostedSection,
  sectionLogLabel,
  seasonsShownInEditor,
  staleOverridesHolding,
  type EditorSeason,
  type PostedSeasonRow,
  type RowError,
  type SectionChange,
  type SectionKind,
} from './driverSeasonEdit';

export interface ListedSeasons<S extends EditorSeason> {
  seasons: S[];
  currentSeasonId: string | null;
}

/** The seasons both sections list for this driver (BR1.2, BR1.4). */
export async function loadListedSeasons<S extends EditorSeason>(
  env: SupabaseEnv,
  driverId: string,
  allSeasons: readonly S[],
): Promise<ListedSeasons<S>> {
  const excluded = await getStandingsExcludedRoundIds(env);
  const participated = await getDriverParticipatedSeasonIds(env, driverId, excluded);
  const currentSeasonId = currentSeason(allSeasons)?.id ?? null;
  return { seasons: seasonsShownInEditor(allSeasons, participated, currentSeasonId), currentSeasonId };
}

export interface SectionSaveInput<S extends EditorSeason> {
  kind: SectionKind;
  driver: {
    id: string;
    name: string;
    class_id: number | null;
    car_number: number | null;
    car_number_text?: string | null;
  };
  listed: ListedSeasons<S>;
  form: { get(name: string): unknown };
  /** Class sections: the class ids each season ran, and a class's name for the log. */
  allowedClassIds?: (seasonId: string) => ReadonlySet<number>;
  className?: (classId: number) => string;
}

export type SectionSaveResult =
  | { status: 'saved'; changes: SectionChange[]; logLabel: string }
  | { status: 'unchanged' }
  /** `keepTyped` false: the page shows the stored values again (another admin's change, BR3.3). */
  | {
      status: 'refused';
      errors: RowError[];
      rows: PostedSeasonRow[];
      keepTyped: boolean;
      /** Set only when the database refused a row after earlier rows were written: log those. */
      partialLogLabel?: string;
    };

/**
 * One section save: plan, re-read and compare (BR3.3), check number clashes (BR3.4), then write the changed
 * rows one at a time (BR3.8). A unique violation from the database is reported as the clash (BR3.5).
 */
export async function saveSeasonSection<S extends EditorSeason>(
  env: SupabaseEnv,
  accessToken: string,
  input: SectionSaveInput<S>,
): Promise<SectionSaveResult> {
  const { kind, driver, listed } = input;
  const nameById = new Map(listed.seasons.map((s) => [s.id, s.name]));
  const seasonName = (id: string) => nameById.get(id) ?? id;
  const rows = readPostedSection(
    input.form,
    kind,
    listed.seasons.map((s) => s.id),
  );
  const plan = planSectionSave(kind, rows, {
    primary: kind === 'class' ? driver.class_id : driver.car_number,
    primaryText: driver.car_number_text,
    seasonName,
    allowedClassIds: input.allowedClassIds,
  });
  if (!plan.ok) return { status: 'refused', errors: plan.errors, rows, keepTyped: true };
  if (plan.changes.length === 0) return { status: 'unchanged' };

  const stored: (readonly [string, number | string])[] =
    kind === 'class'
      ? (await getDriverSeasonClassesForDriver(env, driver.id)).map((r) => [r.season_id, r.class_id] as const)
      : (await getDriverSeasonCarNumbersForDriver(env, driver.id)).map(
          (r) => [r.season_id, carNumberText(r) ?? r.car_number] as const,
        );
  const concurrent = detectConcurrentChanges(plan.changes, new Map(stored), seasonName);
  if (concurrent.length > 0) return { status: 'refused', errors: concurrent, rows, keepTyped: false };

  if (kind === 'class') {
    const label = (id: number) => input.className?.(id) ?? String(id);
    const classLog = (changes: SectionChange[]) => sectionLogLabel(kind, driver.name, changes, seasonName, label);
    const writtenClasses: SectionChange[] = [];
    for (const change of plan.changes) {
      try {
        if (change.target === null) await deleteDriverSeasonClass(env, accessToken, driver.id, change.seasonId);
        else
          await upsertDriverSeasonClass(env, accessToken, {
            driver_id: driver.id,
            season_id: change.seasonId,
            class_id: change.target,
          });
        writtenClasses.push(change);
      } catch (err) {
        if (writtenClasses.length === 0) throw err;
        // Earlier rows are already written: log them, and show the stored values with the failed season.
        console.error('Driver class save stopped part way', err);
        return {
          status: 'refused',
          errors: [
            {
              seasonId: change.seasonId,
              message: `Not saved for ${seasonName(change.seasonId)}. The other changed seasons were saved. Try again.`,
            },
          ],
          rows,
          keepTyped: false,
          partialLogLabel: classLog(writtenClasses),
        };
      }
    }
    return { status: 'saved', changes: plan.changes, logLabel: classLog(plan.changes) };
  }

  // Numbers: who holds what in the seasons being saved, under the same resolver readers use (BR2.1).
  const seasonIds = plan.changes.map((c) => c.seasonId);
  const finished = seasonIds.filter((id) => id !== listed.currentSeasonId);
  const excluded = await getStandingsExcludedRoundIds(env);
  const [drivers, overrides, participants] = await Promise.all([
    getDriversBasic(env),
    getDriverSeasonCarNumbersForSeasons(env, seasonIds),
    getSeasonParticipants(env, finished, excluded),
  ]);
  const ctx = {
    editedDriverId: driver.id,
    drivers,
    overrides,
    eligibility: { currentSeasonId: listed.currentSeasonId, participants },
    seasonName,
  };
  const clashes = findNumberClashes(plan.changes, ctx);
  if (clashes.length > 0) return { status: 'refused', errors: clashes, rows, keepTyped: true };

  const holderName = (seasonId: string, number: number) => {
    const holderId = overrides.find(
      (o) => o.season_id === seasonId && o.car_number === number && o.driver_id !== driver.id,
    )?.driver_id;
    return drivers.find((d) => d.id === holderId)?.name ?? 'another driver';
  };
  const written: SectionChange[] = [];
  for (const change of plan.changes) {
    try {
      if (change.target === null) {
        await deleteDriverSeasonCarNumber(env, accessToken, driver.id, change.seasonId);
      } else {
        // A stale override on the number belongs to nobody (BR2.5): clear it so the write can take it.
        for (const staleId of staleOverridesHolding(change.seasonId, change.target, ctx))
          await deleteDriverSeasonCarNumber(env, accessToken, staleId, change.seasonId);
        await upsertDriverSeasonCarNumber(env, accessToken, {
          driver_id: driver.id,
          season_id: change.seasonId,
          car_number: change.target,
          car_number_text: change.targetText ?? String(change.target),
        });
      }
      written.push(change);
    } catch (err) {
      if (!isUniqueViolation(err) || change.target === null) throw err;
      const clash = numberClash(
        change,
        change.target,
        holderName(change.seasonId, change.target),
        seasonName,
      );
      // Rows already written stay written and are logged; the page shows the stored values again.
      return {
        status: 'refused',
        errors: [clash],
        rows,
        keepTyped: written.length === 0,
        partialLogLabel: written.length > 0 ? numberLog(written) : undefined,
      };
    }
  }
  return { status: 'saved', changes: plan.changes, logLabel: numberLog(plan.changes) };

  function numberLog(changes: SectionChange[]) {
    return sectionLogLabel(kind, driver.name, changes, seasonName);
  }
}
