import { createElement, useEffect, useState, useSyncExternalStore } from 'react';
import { itemIconFor } from '../../../../utils/itemIcons';
import { LUCIDE_ICONS } from '../../../campaign/itemLibrary/IconPicker';
import {
  libraryIconUrl,
  loadLocalItemIcons,
  localItemIconUrl,
  localItemIconsVersion,
  subscribeLocalItemIcons,
} from '../../../../utils/localItemIcons';
import type { CompendiumRef } from '../../../../types/game-systems/fifthEdition';

/** One of the picker's glyphs by name; never a property every object has, such as `constructor`. */
const offeredGlyph = (name: string) =>
  Object.prototype.hasOwnProperty.call(LUCIDE_ICONS, name) ? LUCIDE_ICONS[name] : undefined;

interface ItemIconProps {
  item: { name: string; compendiumRef?: CompendiumRef };
  entryType?: string;
  entryData?: unknown;
  /** The library item's own icon (`local:<file>` or `lucide:<Name>`), drawn before any other. */
  icon?: string | null;
  /** Side of the square tile in pixels. */
  size?: number;
}

/**
 * Light icon on a dark rounded tile. Decorative: the item's name is shown next to it.
 * A library item's own icon (`icon`) comes first; then a picture from the table's own
 * icon folder wins over the built-in icon when there is one.
 */
export function ItemIcon({ item, entryType, entryData, icon, size = 32 }: ItemIconProps) {
  useSyncExternalStore(subscribeLocalItemIcons, localItemIconsVersion);
  useEffect(() => { void loadLocalItemIcons(); }, []);
  // Pictures that failed to load; the next one in line is tried, then the built-in icon.
  const [broken, setBroken] = useState<string[]>([]);
  // The library's chosen glyph wins over the table's pictures; a chosen picture wins over everything.
  const chosenGlyph = icon?.startsWith('lucide:') ? offeredGlyph(icon.slice('lucide:'.length)) : undefined;
  const candidates = chosenGlyph ? [] : [libraryIconUrl(icon), localItemIconUrl(item, entryType, entryData)];
  const local = candidates.find((url) => url && !broken.includes(url));
  // A lookup, not a component made here: createElement keeps the lint's static-components rule satisfied.
  const glyph = chosenGlyph ?? itemIconFor(item, entryType, entryData);
  return (
    <span
      aria-hidden="true"
      data-testid="item-icon"
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#5a5040] bg-[#2f2a22] text-[#e8dcc0]"
      style={{ width: size, height: size }}
    >
      {local ? (
        <img src={local} alt="" draggable={false} className="h-full w-full object-contain" onError={() => setBroken((list) => [...list, local])} />
      ) : (
        createElement(glyph, { size: Math.round(size * 0.68) })
      )}
    </span>
  );
}

export default ItemIcon;
