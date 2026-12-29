/** The notification pinned to the top of the bell's popup until the driver uploads this season's livery. */
import { restGetAuthed, type SupabaseEnv } from '../db/client';

export interface PinnedNotification {
  message: string;
  href: string;
}

/** Null once there is a livery for the current season, when no season is current, or when the read fails. */
export async function missingLiveryNotice(
  env: SupabaseEnv,
  owner: { accessToken: string; userId: string; driverId: string },
): Promise<PinnedNotification | null> {
  try {
    const [season] = await restGetAuthed<{ liveries: { id: string }[] }[]>(
      env,
      owner.accessToken,
      'seasons?select=id,liveries(id)&is_current=eq.true&limit=1' +
        `&liveries.profile_id=eq.${encodeURIComponent(owner.userId)}&liveries.limit=1`,
    );
    if (!season || season.liveries.length > 0) return null;
    return {
      message: 'You have not uploaded your livery for the current season.',
      href: `/drivers/${encodeURIComponent(owner.driverId)}?edit=1&tab=liveries`,
    };
  } catch (err) {
    // The status only: an error's text may echo the request.
    const status = err instanceof Error ? (/\b(\d{3})\b/.exec(err.message)?.[1] ?? 'unknown') : 'unknown';
    console.error('Failed to check for a current livery', status);
    return null;
  }
}
