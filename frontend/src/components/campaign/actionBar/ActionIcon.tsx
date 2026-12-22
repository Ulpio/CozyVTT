import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { IconType } from 'react-icons';
import { actionIconFor, spellEffect, type SpellFacts } from '@/utils/actionIcons';
import { loadLocalItemIcons, localItemIconsVersion, localSpellIconUrls, subscribeLocalItemIcons } from '@/utils/localItemIcons';
import { cn } from '@/utils/cn';
import { PICTURE_GROUND } from '../itemLibrary/IconPicker';

/** A decorative icon for an action-bar button, drawn in the button's text colour. */
export default function ActionIcon({ icon: Icon, size = 24 }: { icon: IconType; size?: number }) {
  return (
    <span aria-hidden="true" data-testid="action-icon" className="inline-flex shrink-0">
      <Icon size={size} color="currentColor" />
    </span>
  );
}

interface SpellIconProps {
  /** What the spell does; absent when the compendium does not have it. */
  spell?: SpellFacts;
  slug?: string;
  size?: number;
  /** Drawn for a spell nothing is known of. */
  fallback?: ReactNode;
}

/**
 * A spell's icon: the table's own picture when its folder has one, else the
 * built-in icon. The pictures are light lines on nothing, so they stand on a
 * dark tile in either theme.
 */
export function SpellIcon({ spell, slug, size = 24, fallback = null }: SpellIconProps) {
  useSyncExternalStore(subscribeLocalItemIcons, localItemIconsVersion);
  useEffect(() => { void loadLocalItemIcons(); }, []);
  // Pictures that failed to load; the next one in line is tried, then the built-in icon.
  const [broken, setBroken] = useState<string[]>([]);
  const local = localSpellIconUrls(slug, spell && spellEffect(spell)).find((url) => !broken.includes(url));
  if (local) {
    return (
      <span aria-hidden="true" data-testid="action-icon" className={cn('inline-flex shrink-0 overflow-hidden rounded-md', PICTURE_GROUND)} style={{ width: size, height: size }}>
        <img src={local} alt="" draggable={false} className="h-full w-full object-contain" onError={() => setBroken((list) => [...list, local])} />
      </span>
    );
  }
  return spell ? <ActionIcon icon={actionIconFor({ id: '', group: 'spell', ...spell })} size={size} /> : fallback;
}
