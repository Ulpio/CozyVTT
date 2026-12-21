/**
 * One effect of an item, in four parts: Quando · Se · Faz · Limite, with the
 * sentence the table will read under it.
 */

import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import type { ItemEffect } from '@/utils/itemEffects';
import { describeEffect } from '@/utils/itemEffectText';
import { cn } from '@/utils/cn';
import { effectIncomplete } from './effectShapes';
import WhenPart from './WhenPart';
import IfPart from './IfPart';
import DoPart from './DoPart';
import LimitPart from './LimitPart';

interface EffectRowProps {
  effect: ItemEffect;
  /** Counted from 1, for its name. */
  number: number;
  campaignId: string;
  onChange: (effect: ItemEffect) => void;
  onRemove: () => void;
}

export default function EffectRow({ effect, number, campaignId, onChange, onRemove }: EffectRowProps) {
  const { t } = useTranslation();
  const incomplete = effectIncomplete(effect);
  return (
    <div
      role="group"
      aria-label={t('items.editor.effect', { n: number })}
      className={cn('rounded-cozy border p-2 space-y-2 bg-paper-white/60', incomplete ? 'border-warning/50' : 'border-moss-green/20')}
    >
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-brand-ink">{t('items.editor.effect', { n: number })}</span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={t('items.editor.removeEffect')}
          title={t('items.editor.removeEffect')}
          className="p-1 text-stone-gray hover:text-danger-ink"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
      <WhenPart value={effect.when} onChange={(when) => onChange({ ...effect, when })} />
      <IfPart value={effect.if} onChange={(conditions) => onChange({ ...effect, if: conditions })} />
      <DoPart value={effect.do} campaignId={campaignId} onChange={(action) => onChange({ ...effect, do: action })} />
      <LimitPart value={effect.limit} onChange={(limit) => onChange({ ...effect, limit })} />
      <p className="text-xs italic text-ink">{describeEffect(effect, t)}</p>
    </div>
  );
}
