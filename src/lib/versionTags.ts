/**
 * iRacing prefixes older or superseded content with "[Legacy] " or "[Retired] ". The site stores those names
 * exactly, because matching (rounds to circuits, layouts, records, logos) needs them, so public pages drop the
 * tag only when they show a name, like displayDriverName does for iRacing's duplicate-name number. Admin pages
 * keep the full stored name.
 */
const VERSION_TAG = /^\[(?:legacy|retired)\]\s*/i;

/** The name without one leading [Legacy]/[Retired] tag; any other name, or a tag with nothing after it, as is. */
export function stripVersionTag(name: string): string {
  const stripped = name.replace(VERSION_TAG, '');
  return stripped.trim() === '' ? name : stripped;
}

/** A track, circuit or layout name as public pages show it. */
export function displayTrackName(name: string): string {
  return stripVersionTag(name);
}

/** A car name as public pages show it. */
export function displayCarName(name: string): string {
  return stripVersionTag(name);
}

/** displayTrackName for an optional name (an unset layout, a round with no track on file): null stays null. */
export function displayTrackNameOrNull(name: string | null | undefined): string | null {
  return name ? displayTrackName(name) : null;
}

/** displayCarName for an optional name: null stays null. */
export function displayCarNameOrNull(name: string | null | undefined): string | null {
  return name ? displayCarName(name) : null;
}
