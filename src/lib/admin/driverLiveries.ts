/**
 * Liveries by Season on a driver's admin page: a full Admin sees and changes a driver's liveries as the driver does on
 * My Profile, through the same code (src/lib/liveries.ts). The database decides who may
 * (20270101130000_admin_driver_liveries.sql). A driver without an account can have liveries too: the database hands
 * them over when one is linked (20270102120000_driver_only_liveries.sql).
 */
import { logActivity } from '../activityLog';
import { restGetAuthed, type SupabaseEnv } from '../db/client';
import {
  handleLiveryProfileIntent,
  liveryActionMessage,
  loadLiveries,
  LIVERY_PROFILE_INTENTS,
  parseLiveryCar,
  parseLiveryName,
  type LiveriesPanelData,
  type LiveryIntentResult,
  type LiveryProfileIntent,
} from '../liveries';
import { displayCarNameOrNull } from '../versionTags';

export interface DriverLiveries {
  hasAccount: boolean;
  /** Null when the liveries couldn't be loaded. */
  data: LiveriesPanelData | null;
}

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
    const owner = userId ? { accessToken, userId } : { accessToken, userId: null, driverId };
    return { hasAccount: userId !== null, data: await loadLiveries(env, owner) };
  } catch (err) {
    console.error("Failed to load the driver's account:", err);
    return { hasAccount: true, data: null };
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
  let userId: string | null;
  try {
    userId = await getDriverAccountId(env, admin.accessToken, driver.id);
  } catch (err) {
    console.error("Failed to load the driver's account:", err);
    return { ok: false, message: liveryActionMessage('UNKNOWN'), status: 502, code: 'error_UNKNOWN' };
  }
  const { accessToken } = admin;
  const owner = userId ? { accessToken, userId } : { accessToken, userId: null, driverId: driver.id };
  const result = await handleLiveryProfileIntent(intent, env, owner, form);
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
