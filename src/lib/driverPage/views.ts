/**
 * The driver profile's views: the one list the side nav, the phone dropdown and the switching script read.
 * How to add one is in docs/driver-profile.md.
 */
export interface ProfileView {
  key: string;
  label: string;
  /** The title above the panel, when it says more than the nav's label. */
  title?: string;
  /** The same content for every season, so it is hidden while one season is picked. */
  allSeasonsOnly?: boolean;
  /** Rendered only for the driver themselves. */
  ownerOnly?: boolean;
}

export const PROFILE_VIEWS = [
  { key: 'seasons', label: 'Seasons', allSeasonsOnly: true },
  { key: 'races', label: 'Races' },
  { key: 'splits', label: 'Splits' },
  { key: 'laps', label: 'Best Laps' },
  { key: 'incidents', label: 'Incidents' },
  { key: 'awards', label: 'Awards' },
  { key: 'moves', label: 'Career Moves' },
  { key: 'news', label: 'News' },
  { key: 'liveries', label: 'Liveries', ownerOnly: true },
  { key: 'account', label: 'Account & Privacy', ownerOnly: true },
  { key: 'notifications', label: 'Email Notifications', ownerOnly: true },
  { key: 'incident-management', label: 'Incident Management', ownerOnly: true },
  { key: 'interview-management', label: 'Interview Management', ownerOnly: true },
] as const satisfies readonly ProfileView[];

export type ProfileViewKey = (typeof PROFILE_VIEWS)[number]['key'];

/** The view a profile opens on, and the one used when the asked-for view can't be shown. */
export const DEFAULT_PROFILE_VIEW: ProfileViewKey = 'races';

/** The driver's own view that Edit Profile and the header's My Profile link open. */
export const DEFAULT_ACCOUNT_VIEW: ProfileViewKey = 'liveries';

/** True for the driver's own private views, the ones the profile is edited in. */
export function isAccountView(key: ProfileViewKey): boolean {
  const view: ProfileView | undefined = PROFILE_VIEWS.find((v) => v.key === key);
  return view?.ownerOnly === true;
}

/** The two ways positions, wins and the rest are counted: against the whole field, or within the class. */
export const PROFILE_COUNTS = ['overall', 'class'] as const;
export type ProfileCount = (typeof PROFILE_COUNTS)[number];

export function profileViewsFor(isOwner: boolean): ProfileView[] {
  return PROFILE_VIEWS.filter((view: ProfileView) => isOwner || !view.ownerOnly);
}

export function profileViewTitle(key: ProfileViewKey): string {
  const view: ProfileView = PROFILE_VIEWS.find((v) => v.key === key)!;
  return view.title ?? view.label;
}

/** The view to show for a request: an unknown view, or one hidden for the picked season, gives the default. */
export function resolveProfileView(
  requested: string | null | undefined,
  options: { season: number | null; isOwner: boolean },
): ProfileViewKey {
  const view: ProfileView | undefined = PROFILE_VIEWS.find((v) => v.key === requested);
  if (!view || (view.ownerOnly && !options.isOwner)) return DEFAULT_PROFILE_VIEW;
  if (view.allSeasonsOnly && options.season !== null) return DEFAULT_PROFILE_VIEW;
  return view.key as ProfileViewKey;
}

export function resolveProfileCount(requested: string | null | undefined): ProfileCount {
  return requested === 'class' ? 'class' : 'overall';
}
