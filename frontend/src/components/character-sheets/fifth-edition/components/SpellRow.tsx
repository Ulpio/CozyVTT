/**
 * One spell or cantrip of the sheet. When the compendium has it, its casting
 * time and range are under the name, and a press opens what it does.
 */

import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import type { CompendiumEntry } from '@/types';
import type { SpellData } from '@/utils/guidedCreation/compendiumData';
import { cn } from '@/utils/cn';

interface SpellRowProps {
  name: string;
  icon: ReactNode;
  /** The marks after the name (prepared, ritual, concentration). */
  marks?: ReactNode;
  /** Not prepared: the name is dimmed. */
  dim?: boolean;
  entry?: CompendiumEntry;
}

function componentsText(components: SpellData['components'] | undefined): string {
  if (!components) return '';
  const letters = [components.v && 'V', components.s && 'S', components.m && 'M'].filter(Boolean).join(', ');
  return components.m && components.material ? `${letters} (${components.material})` : letters;
}

export function SpellRow({ name, icon, marks, dim, entry }: SpellRowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const textId = useId();
  const data = entry?.data as Partial<SpellData> | undefined;
  const brief = [data?.castingTime, data?.range].filter(Boolean).join(' · ');
  const components = componentsText(data?.components);

  const label = (
    <span className="flex min-w-0 flex-1 flex-col pt-0.5">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className={cn('text-sm', dim ? 'text-ink-muted' : 'font-medium text-ink')}>{name}</span>
        {marks}
      </span>
      {brief && <span className="text-xs text-ink-secondary">{brief}</span>}
    </span>
  );

  // One width for every icon, so the names stay in line.
  const picture = <span aria-hidden="true" data-spell-icon className="flex h-6 w-6 shrink-0 items-center justify-center">{icon}</span>;

  if (!entry) {
    return <div data-spell-row className="flex items-start gap-2 rounded-sm px-2 py-1">{picture}{label}</div>;
  }
  return (
    <div data-spell-row className="rounded-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? textId : undefined}
        onClick={() => setOpen((now) => !now)}
        className="flex w-full items-start gap-2 rounded-sm px-2 py-1 text-left hover:bg-ink/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
      >
        {picture}
        {label}
        <ChevronDown className={cn('mt-1 h-4 w-4 shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <div id={textId} className="space-y-1 px-2 pb-2 pl-10 text-sm text-ink-secondary">
          {data?.duration && <p>{t('sheet5e.spellDuration', { duration: data.duration })}</p>}
          {components && <p>{t('sheet5e.spellComponents', { components })}</p>}
          <p className="whitespace-pre-line text-ink">{entry.text}</p>
          {data?.higherLevels && !entry.text.includes(data.higherLevels) && <p className="whitespace-pre-line text-ink">{data.higherLevels}</p>}
        </div>
      )}
    </div>
  );
}
