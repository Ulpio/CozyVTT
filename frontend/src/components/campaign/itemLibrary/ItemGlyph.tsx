import { createElement } from 'react';
import { Gem } from 'lucide-react';
import { cn } from '@/utils/cn';
import { libraryIconUrl } from '@/utils/localItemIcons';
import { LUCIDE_ICONS, PICTURE_GROUND } from './IconPicker';

/** The item's chosen icon, or the library's own. */
export function ItemGlyph({ icon }: { icon: string | null }) {
  const picture = libraryIconUrl(icon);
  if (picture) {
    return <img src={picture} alt="" className={cn('w-9 h-9 p-0.5 rounded-lg object-contain shrink-0', PICTURE_GROUND)} />;
  }
  // A lookup, not a component made here: createElement keeps the lint's static-components rule satisfied.
  const glyph = (icon?.startsWith('lucide:') && LUCIDE_ICONS[icon.slice('lucide:'.length)]) || Gem;
  return (
    <span className="w-8 h-8 rounded-full bg-moss-green/10 flex items-center justify-center shrink-0">
      {createElement(glyph, { className: 'w-4 h-4 text-brand-ink', 'aria-hidden': true })}
    </span>
  );
}
