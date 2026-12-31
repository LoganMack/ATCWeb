/**
 * Liveries by Season on a driver's admin page: a full Admin sees and changes a driver's liveries as the driver does on
 * My Profile, through the same code (src/lib/liveries.ts). The database decides who may
 * (20270101130000_admin_driver_liveries.sql). Liveries belong to an account, so a driver without one has none.
 */
import { logActivity } from '../activityLog';
import { restGetAuthed, type SupabaseEnv } from '../db/client';
import {
  handleLiveryProfileIntent,
  loadLiveries,
  LIVERY_PROFILE_INTENTS,
  parseLiveryCar,
  parseLiveryName,
  type LiveriesPanelData,
  type LiveryIntentResult,
  type LiveryProfileIntent,
} from '../liveries';
import { displayCarNameOrNull } from '../versionTags';

export type DriverLiveries =
  | { kind: 'no-account' }
  /** `data` is null when the liveries couldn't be loaded. */
  | { kind: 'account'; data: LiveriesPanelData | null };

/** The account linked to a driver, or null when there is none. Throws on a failed read. */
export async function getDriverAccountId(
  env: SupabaseEnv,
  accessToken: string,
  driverId: string,
): Promise<string | null> {
  const rows = await restGetAuthed<{ id: string }[]>(
    env,
    accessToken,
    `profiles?select=id&driver_id=eq.${encodeURIComponent(driverId)}&order=created_at&limit=1`,
  );
  return rows[0]?.id ?? null;
}

export async function loadDriverLiveries(
  env: SupabaseEnv,
  accessToken: string,
  driverId: string,
): Promise<DriverLiveries> {
  try {
    const userId = await getDriverAccountId(env, accessToken, driverId);
    if (!userId) return { kind: 'no-account' };
    return { kind: 'account', data: await loadLiveries(env, { accessToken, userId }) };
  } catch (err) {
    console.error("Failed to load the driver's account:", err);
    return { kind: 'account', data: null };
  }
}

export function adminLiveryIntent(raw: unknown): LiveryProfileIntent | null {
  return LIVERY_PROFILE_INTENTS.find((intent) => intent === raw) ?? null;
}

type Form = { get(name: string): unknown };

/** What the activity log says about a change; null for a read, or a step before the change. */
export function liveryLogDetails(
  intent: LiveryProfileIntent,
  form: Form,
  seasonName: (id: string) => string,
): string | null {
  const season = () => seasonName(String(form.get('season_id') ?? ''));
  const name = parseLiveryName(form.get('livery_name'));
  switch (intent) {
    case 'create-livery':
      return `Uploaded a livery for ${season()}`;
    case 'set-livery-mip':
      return "Saved a livery's spec map";
    case 'set-livery-season':
      return `Moved a livery to ${season()}`;
    case 'set-livery-car':
      return `Changed a livery's car to ${displayCarNameOrNull(parseLiveryCar(form.get('car_name'))) ?? 'none'}`;
    case 'set-livery-name':
      return name ? `Named a livery "${name}"` : "Cleared a livery's name";
    case 'set-livery-active':
      return 'Set the active livery';
    case 'delete-livery':
      return 'Deleted a livery';
    default:
      return null;
  }
}

/** Runs one livery action for the driver, and logs a change. */
export async function handleDriverLiveryIntent(
  env: SupabaseEnv,
  admin: { accessToken: string; actor: { id: string; name: string } },
  driver: { id: string; name: string },
  intent: LiveryProfileIntent,
  form: Form,
  seasonName: (id: string) => string,
): Promise<LiveryIntentResult> {
  const failed = (message: string, status: number): LiveryIntentResult => ({
    ok: false,
    message,
    status,
    code: 'error_UNKNOWN',
  });
  let userId: string | null;
  try {
    userId = await getDriverAccountId(env, admin.accessToken, driver.id);
  } catch (err) {
    console.error("Failed to load the driver's account:", err);
    return failed("Couldn't reach the site. Try again.", 502);
  }
  if (!userId) return failed('This driver has no linked account.', 409);
  const result = await handleLiveryProfileIntent(
    intent,
    env,
    { accessToken: admin.accessToken, userId },
    form,
  );
  const details = result.ok ? liveryLogDetails(intent, form, seasonName) : null;
  if (details) {
    await logActivity(env, admin.accessToken, admin.actor, {
      action: 'edit',
      entity_type: 'driver',
      entity_label: driver.name,
      entity_id: driver.id,
      details,
    });
  }
  return result;
}
