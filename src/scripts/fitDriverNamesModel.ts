/**
 * The DOM-free half of fitDriverNames: whether a measured driver row wraps, and which fit to try next. Kept
 * apart from the DOM script so it can be unit-tested in Node.
 */

/** A row item's vertical extent, as read from getBoundingClientRect. */
export interface ItemBox {
  top: number;
  bottom: number;
}

/** The visible name span's height and its computed line height, both in pixels. */
export interface NameBox {
  height: number;
  lineHeight: number;
}

/** Fit states, applied as `data-fit` on the row: none (full name), short ("F. Lastname"), clip (badges hidden). */
export type Fit = 'none' | 'short' | 'clip';

// Sub-pixel layout can put a same-line item a fraction below the first item's bottom edge.
const EDGE_TOLERANCE = 0.5;

/**
 * True when the row no longer sits on one line. Items are compared with the first one's bottom edge rather
 * than its top, so a small vertically centred item (the chevron) beside taller badges still counts as one
 * line. The name span is checked on its own because a long name can wrap inside its span without moving any
 * other item. Zero-size items (hidden ones) are skipped.
 */
export function rowWraps(items: readonly ItemBox[], nameBox: NameBox | null): boolean {
  const visible = items.filter((box) => box.bottom - box.top > 0);
  const first = visible[0];
  if (first && visible.slice(1).some((box) => box.top >= first.bottom - EDGE_TOLERANCE)) return true;
  if (nameBox && nameBox.lineHeight > 0 && nameBox.height > nameBox.lineHeight * 1.5) return true;
  return false;
}

/**
 * The next fit for a row that still wraps: the short name first, then hiding the badges. Clip is the last
 * resort, so it stays there; a row that fits keeps its current fit.
 */
export function nextFit(current: Fit, wraps: boolean): Fit {
  if (!wraps) return current;
  return current === 'none' ? 'short' : 'clip';
}
