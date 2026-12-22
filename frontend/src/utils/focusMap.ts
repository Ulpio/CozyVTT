// ============================================
// Where the keyboard goes when a notice over the map, or beside it, closes
// and takes its own button away: the map's focus stop (MapCanvas), rather
// than the top of the page.
// ============================================

/** The id of the map's focus stop. */
export const MAP_FOCUS_ID = 'campaign-map';

export function focusMap(): void {
  document.getElementById(MAP_FOCUS_ID)?.focus({ preventScroll: true });
}
