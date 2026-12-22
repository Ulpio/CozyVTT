/**
 * One effect of an item, in four parts: Quando · Se · Faz · Limite, with the
 * sentence the table will read under it. A part's menu leaves out what would
 * never apply with the others; an effect that came with such a pair says so.
 */

import { useTranslation } from 'react-i18next';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { ItemEffect } from '@/utils/itemEffects';
import { describeEffect } from '@/utils/itemEffectText';
import { cn } from '@/utils/cn';
import { ACTIONS, LIMITS, TRIGGERS, defaultLimit } from './effectShapes';
import { effectProblem } from './effectProblem';
import { neverApplies, offeredActions, offeredLimits, offeredTriggers } from './neverApplies';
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
  const problem = effectProblem(effect);
  const useless = neverApplies(effect);
  const limits = offeredLimits(effect.do);
  const triggers = offeredTriggers(effect.do);
  const someHidden = limits.length < LIMITS.length || triggers.length < TRIGGERS.length || offeredActions(effect.when).length < ACTIONS.length;

  // An action that takes no limit drops the one the last action had.
  const setAction = (action: ItemEffect['do']) => {
    const next = { ...effect, do: action };
    const dropLimit = neverApplies(next) === 'limit' && useless !== 'limit';
    onChange(dropLimit ? { ...next, limit: defaultLimit('always') } : next);
  };

  return (
    <div
      role="group"
      aria-label={t('items.editor.effect', { n: number })}
      className={cn('rounded-cozy border p-2 space-y-2 bg-paper-white/60', problem || useless ? 'border-warning/50' : 'border-moss-green/20')}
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
      {useless && (
        <p role="note" className="flex items-start gap-1 text-xs text-warning-ink bg-warning/10 rounded-sm px-2 py-1">
          <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
          {t(`items.editor.neverApplies.${useless}`)}
        </p>
      )}
      <WhenPart value={effect.when} offered={triggers} onChange={(when) => onChange({ ...effect, when })} />
      <IfPart value={effect.if} onChange={(conditions) => onChange({ ...effect, if: conditions })} />
      <DoPart value={effect.do} when={effect.when} campaignId={campaignId} onChange={setAction} />
      <LimitPart value={effect.limit} offered={limits} onChange={(limit) => onChange({ ...effect, limit })} />
      {someHidden && <p className="text-[10px] text-stone-gray">
          {t('items.editor.someHidden')}{effect.when.on !== 'always' && ` ${t('items.editor.moreOnAlways')}`}
        </p>}
      <p className="text-xs italic text-ink">{describeEffect(effect, t)}</p>
    </div>
  );
}
