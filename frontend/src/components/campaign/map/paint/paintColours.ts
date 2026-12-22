// ============================================
// The colours offered for a drawn map, by name: earth tones for floors,
// walls, grass and water, then the draw tool's eight. Any #rrggbb may be
// picked besides.
// ============================================

import i18n from '@/i18n';
import { DRAWING_LIMITS } from '@/constants/drawingLimits';
import { namedColourLabel } from '../../DrawControls';
import { DRAWN_MAP_BACKGROUND } from './drawnMapSize';

export interface PaintColour {
  name: string;
  value: string;
}

export const PAINT_COLOURS: readonly PaintColour[] = [
  { get name() { return i18n.t('paint.colours.parchment'); }, value: DRAWN_MAP_BACKGROUND },
  { get name() { return i18n.t('paint.colours.sand'); }, value: '#d9c08f' },
  { get name() { return i18n.t('paint.colours.stone'); }, value: '#9b958a' },
  { get name() { return i18n.t('paint.colours.slate'); }, value: '#55595f' },
  { get name() { return i18n.t('paint.colours.earth'); }, value: '#8a6440' },
  { get name() { return i18n.t('paint.colours.darkWood'); }, value: '#4a3423' },
  { get name() { return i18n.t('paint.colours.grass'); }, value: '#79a050' },
  { get name() { return i18n.t('paint.colours.forest'); }, value: '#355c37' },
  { get name() { return i18n.t('paint.colours.water'); }, value: '#4f8bbd' },
  ...DRAWING_LIMITS.namedColors.map((value, i) => ({ get name() { return namedColourLabel(i); }, value })),
];

/** A colour as a colour input gives it, lower case, or null for anything else. */
export function pickedColour(value: string): string | null {
  const colour = value.toLowerCase();
  return /^#[0-9a-f]{6}$/.test(colour) ? colour : null;
}
