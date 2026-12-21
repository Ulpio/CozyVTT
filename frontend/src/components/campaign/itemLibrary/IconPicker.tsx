/**
 * The item's icon: one of the table's own pictures (public/icons/local, when
 * the folder exists; see utils/localItemIcons.ts), stored as `local:<file>`,
 * or one of a few generic icons, stored as `lucide:<Name>`.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Crown, FlaskConical, Footprints, Gem, Key, Package, Scroll, Shield, Shirt, Sparkles, Sword, Wand, type LucideIcon } from 'lucide-react';
import { loadLocalItemIcons, localItemIconsVersion, subscribeLocalItemIcons } from '@/utils/localItemIcons';
import { cn } from '@/utils/cn';

export const LUCIDE_ICONS: Record<string, LucideIcon> = {
  Sword, Shield, Gem, FlaskConical, Scroll, Crown, Key, Package, Sparkles, Wand, Shirt, Footprints,
};

const LOCAL_FOLDER = '/icons/local/';

interface IconPickerProps {
  value: string;
  onChange: (icon: string) => void;
}

export default function IconPicker({ value, onChange }: IconPickerProps) {
  const { t } = useTranslation();
  const files = useSyncExternalStore(subscribeLocalItemIcons, localItemIconsVersion);
  useEffect(() => {
    void loadLocalItemIcons();
  }, []);
  const localFiles = [...new Set(Object.values(files))].sort();

  const choice = (icon: string, label: string, picture: React.ReactNode) => (
    <button
      key={icon || 'none'}
      type="button"
      aria-pressed={value === icon}
      aria-label={label}
      title={label}
      onClick={() => onChange(icon)}
      className={cn(
        'w-8 h-8 flex items-center justify-center rounded-lg border text-[9px] transition-colors',
        value === icon ? 'border-brand/60 bg-brand/15' : 'border-moss-green/20 hover:bg-moss-green/10'
      )}
    >
      {picture}
    </button>
  );

  return (
    <fieldset>
      <legend className="text-[10px] text-stone-gray mb-0.5">{t('items.editor.icon')}</legend>
      <div className="flex flex-wrap gap-1">
        {choice('', t('items.editor.noIcon'), '—')}
        {Object.entries(LUCIDE_ICONS).map(([name, Icon]) =>
          choice(`lucide:${name}`, t(`items.editor.iconName.${name}` as never), <Icon className="w-4 h-4 text-brand-ink" aria-hidden="true" />)
        )}
        {localFiles.map((file) =>
          choice(`local:${file}`, t('items.editor.localIcon', { name: file }), <img src={`${LOCAL_FOLDER}${file}`} alt="" className="w-6 h-6 object-contain" />)
        )}
      </div>
    </fieldset>
  );
}
