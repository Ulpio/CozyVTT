/**
 * One effect of an item, in four parts: Quando · Se · Faz · Limite, with the
 * sentence the table will read under it. "Quando" has every moment, and one
 * that does not take what the effect does changes "Faz", and says so. The
 * other menus leave out what would never apply; an effect that came with such
 * a pair says so.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { EffectAction, ItemEffect, LibraryItemKind } from '@/utils/itemEffects';
import { actionName, describeEffect } from '@/utils/itemEffectText';
import { cn } from '@/utils/cn';
import { ACTIONS, LIMITS, defaultLimit, limitChoice, type ItemCharges } from './effectShapes';
import { effectProblem, isDice } from './effectProblem';
import { actionAt, neverApplies, offeredActions, offeredLimits } from './neverApplies';
import WhenPart from './WhenPart';
import IfPart from './IfPart';
import DoPart from './DoPart';
import LimitPart from './LimitPart';

interface EffectRowProps {
  effect: ItemEffect;
  /** Counted from 1, for its name. */
  number: number;
  campaignId: string;
  /** The item's kind: one that is never worn has only its use and its spells. */
  kind: LibraryItemKind;
  /** Whether a weapon of the books is chosen for it, whose attack "with this weapon" is. */
  hasBaseWeapon: boolean;
  /** The charges its effects may share. */
  itemCharges: ItemCharges;
  onChange: (effect: ItemEffect) => void;
  onRemove: () => void;
}

/** How far a use reaches with no distance asked, and how far a touch does: the server's own (backend/src/rules/effects/itemActions.ts, services/actionResolver/useItem.ts). */
const USE_FEET = 60;
const TOUCH_FEET = 5;

/** Whom a use can be aimed at, for the line under the effect; null when it is aimed at nobody. */
function reachOfUse({ when, if: conditions, do: action }: ItemEffect): { who: 'creature' | 'creatureAsked' | 'touch'; feet: number } | null {
  if (when.on !== 'use') return null;
  if (action.do === 'heal') return { who: 'touch', feet: TOUCH_FEET };
  if (action.do !== 'extraDamage' && action.do !== 'applyCondition') return null;
  const asked = conditions.flatMap((c) => (c.is === 'targetWithin' ? [c.feet] : []));
  return asked.length > 0 ? { who: 'creatureAsked', feet: Math.min(...asked) } : { who: 'creature', feet: USE_FEET };
}

/** The dice as a critical rolls them: the engine's doubleDice (backend/src/rules/actions/attackRoll.ts). */
const doubled = (dice: string): string => dice.replace(/^(\d+)/, (count) => String(Number(count) * 2));

export default function EffectRow({ effect, number, campaignId, kind, hasBaseWeapon, itemCharges, onChange, onRemove }: EffectRowProps) {
  const { t } = useTranslation();
  const problem = effectProblem(effect);
  const useless = neverApplies(effect, kind, hasBaseWeapon);
  const reach = reachOfUse(effect);
  const limits = offeredLimits(effect.do);
  // What the GM last chose under "Faz" and "Limite", which another part's change may have replaced.
  const [wanted, setWanted] = useState(effect.do);
  const [wantedLimit, setWantedLimit] = useState(effect.limit);
  const [replaced, setReplaced] = useState<{ action: EffectAction; when: ItemEffect['when'] } | null>(null);
  const [limitDropped, setLimitDropped] = useState(false);
  const someHidden = limits.length < LIMITS.length || offeredActions(effect.when).length < ACTIONS.length;

  // An action that takes no limit goes without the GM's, and the next one that takes it has it back.
  const change = (next: Omit<ItemEffect, 'limit'>) => {
    const dropLimit = useless !== 'limit' && !offeredLimits(next.do).includes(wantedLimit.kind);
    setLimitDropped(dropLimit);
    onChange({ ...next, limit: dropLimit ? defaultLimit('always') : wantedLimit });
  };
  const setLimit = (limit: ItemEffect['limit']) => {
    setWantedLimit(limit);
    setLimitDropped(false);
    onChange({ ...effect, limit });
  };
  const setAction = (action: EffectAction) => {
    setWanted(action);
    setReplaced(null);
    change({ ...effect, do: action });
  };
  const setWhen = (when: ItemEffect['when']) => {
    const action = actionAt(when, wanted);
    setReplaced(action === wanted ? null : { action: wanted, when: effect.when });
    change({ ...effect, when, do: action });
  };
  const nameOf = (action: EffectAction, when: ItemEffect['when']) => {
    const name = actionName(action.do, when, t);
    if (action.do === 'bonus') return `${name}: ${t(`items.editor.bonusToOption.${action.to}`)}`;
    return action.do === 'rollMode' ? `${name}: ${t(`items.editor.rollOnOption.${action.on}`)}` : name;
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
      <WhenPart value={effect.when} onChange={setWhen} />
      <IfPart value={effect.if} when={effect.when} action={effect.do} onChange={(conditions) => onChange({ ...effect, if: conditions })} />
      <DoPart value={effect.do} when={effect.when} campaignId={campaignId} onChange={setAction} />
      {(replaced || limitDropped) && (
        <p role="status" className="text-xs text-ink bg-moss-green/10 rounded-sm px-2 py-1">
          {[
            replaced && t('items.editor.actionChanged', { from: nameOf(replaced.action, replaced.when), to: nameOf(effect.do, effect.when) }),
            limitDropped && t('items.editor.limitDropped', { limit: t(`items.editor.limitKind.${limitChoice(wantedLimit)}`) }),
          ].filter(Boolean).join(' ')}
        </p>
      )}
      <LimitPart value={effect.limit} offered={limits} itemCharges={itemCharges} onChange={setLimit} />
      {effect.when.on === 'always' && effect.do.do === 'heal' && !useless && (
        <p className="text-xs text-warning-ink">{t(effect.limit.kind === 'always' ? 'items.editor.healOnHit' : 'items.editor.healOnChosenHit')}</p>
      )}
      {reach && <p className="text-xs text-stone-gray">{t(`items.editor.useReach.${reach.who}`, { feet: reach.feet })}</p>}
      {kind !== 'consumable' && limitChoice(effect.limit) === 'charges' && <p className="text-xs text-stone-gray">{t('items.editor.ownCharges')}</p>}
      {kind === 'consumable' && effect.limit.kind === 'charges' && <p className="text-xs text-stone-gray">{t('items.editor.consumableCharges')}</p>}
      {effect.when.on === 'crit' && effect.do.do === 'extraDamage' && isDice(effect.do.dice) && (
        <p className="text-xs text-stone-gray">{t('items.editor.critDoubles', { dice: effect.do.dice, doubled: doubled(effect.do.dice) })}</p>
      )}
      {'scope' in effect.when && effect.when.scope === 'unarmed' && <p className="text-xs text-stone-gray">{t('items.editor.unarmedName')}</p>}
      {effect.do.do === 'applyCondition' && effect.do.rounds !== undefined && <p className="text-xs text-stone-gray">{t('items.editor.roundsNotCounted')}</p>}
      {effect.do.do === 'ability' && effect.do.ability === 'con' && <p className="text-xs text-stone-gray">{t('items.editor.maxHpByHand')}</p>}
      {effect.when.on === 'rest' && effect.when.rest === 'short' && <p className="text-xs text-stone-gray">{t('items.editor.shortRestOnly')}</p>}
      {effect.if.some((c) => c.is === 'targetCreatureType') && <p className="text-xs text-stone-gray">{t('items.editor.typeOfCreaturesOnly')}</p>}
      {someHidden && <p className="text-[10px] text-stone-gray">
          {t('items.editor.someHidden')}{effect.when.on !== 'always' && ` ${t('items.editor.moreOnAlways')}`}
        </p>}
      <p className="text-xs italic text-ink">{describeEffect(effect, t)}</p>
    </div>
  );
}
