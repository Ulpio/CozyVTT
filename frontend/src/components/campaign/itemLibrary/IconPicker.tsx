/**
 * The item's icon: one of the table's own pictures (public/icons/local, when
 * the folder exists; see utils/localItemIcons.ts), stored as `local:<file>`,
 * or one of a few generic icons, stored as `lucide:<Name>`. The list scrolls
 * inside a fixed height and is searched by name.
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Crown, FlaskConical, Footprints, Gem, Key, Package, Scroll, Shield, Shirt, Sparkles, Sword, Wand, type LucideIcon } from 'lucide-react';
import { libraryIconUrl, loadLocalItemIcons, localItemIconsVersion, subscribeLocalItemIcons } from '@/utils/localItemIcons';
import { cn } from '@/utils/cn';
import { localIconChoices, matchesSearch } from './iconNames';

export const LUCIDE_ICONS: Record<string, LucideIcon> = {
  Sword, Shield, Gem, FlaskConical, Scroll, Crown, Key, Package, Sparkles, Wand, Shirt, Footprints,
};

/** The pictures are drawn for a dark ground, in either theme: the sheet's item tile (ItemIcon). */
export const PICTURE_GROUND = 'bg-[#2f2a22]';

interface IconPickerProps {
  value: string;
  onChange: (icon: string) => void;
}

interface Choice {
  icon: string;
  label: string;
  search: string;
  picture: ReactNode;
  isPicture?: boolean;
}

export default function IconPicker({ value, onChange }: IconPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const files = useSyncExternalStore(subscribeLocalItemIcons, localItemIconsVersion);
  useEffect(() => {
    void loadLocalItemIcons();
  }, []);
  const pictures = useMemo(() => localIconChoices(files), [files]);

  const choices: Choice[] = [
    { icon: '', label: t('items.editor.noIcon'), search: t('items.editor.noIcon'), picture: '—' },
    ...Object.entries(LUCIDE_ICONS).map(([name, Icon]) => {
      const label = t(`items.editor.iconName.${name}` as never) as string;
      return { icon: `lucide:${name}`, label, search: label, picture: <Icon className="w-5 h-5 text-brand-ink" aria-hidden="true" /> };
    }),
    ...pictures.map(({ file, label, search }) => ({
      icon: `local:${file}`,
      label,
      search,
      picture: <img src={libraryIconUrl(`local:${file}`)} alt="" loading="lazy" className="w-8 h-8 object-contain" />,
      isPicture: true,
    })),
  ];
  const shown = choices.filter((c) => matchesSearch(c.search, query));
  const chosen = choices.find((c) => c.icon === value);

  return (
    <fieldset className="space-y-1">
      <legend className="text-[10px] text-stone-gray mb-0.5">{t('items.editor.icon')}</legend>
      <input
        type="search"
        aria-label={t('items.editor.searchIcon')}
        placeholder={t('items.editor.searchIcon')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        // Enter in a search looks for something; it does not save the item.
        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
        className="input-cozy w-full text-xs"
      />
      {value !== '' && <p className="text-xs font-medium text-brand-ink">{t('items.editor.chosenIcon', { name: chosen?.label ?? value.slice(value.indexOf(':') + 1) })}</p>}
      {shown.length === 0 ? (
        <p className="text-[10px] text-stone-gray">{t('items.editor.noIconFound')}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto rounded-lg border border-moss-green/20 p-1.5">
          {shown.map(({ icon, label, picture, isPicture }) => {
            const pressed = value === icon;
            return (
              <button
                key={icon || 'none'}
                type="button"
                aria-pressed={pressed}
                aria-label={label}
                title={label}
                onClick={() => onChange(icon)}
                className={cn(
                  'relative w-10 h-10 flex items-center justify-center rounded-lg border text-xs transition-colors',
                  isPicture ? cn(PICTURE_GROUND, 'hover:brightness-125') : 'hover:bg-moss-green/10',
                  pressed ? 'border-brand ring-2 ring-brand' : 'border-moss-green/30'
                )}
              >
                {picture}
                {pressed && (
                  <span className="absolute bottom-0 right-0 rounded-tl-md rounded-br-md bg-brand text-brand-text" aria-hidden="true">
                    <Check className="w-3 h-3" strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
