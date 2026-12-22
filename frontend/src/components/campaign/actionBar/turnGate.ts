// ============================================
// Why the bar greys a button: what the turn (when the actor is in a fight),
// the feature's own uses or the item itself forbid. The turn's rules and copy are
// utils/turnEconomy.ts's, the same the server refuses with; undefined means
// the button is free to press. The reason is said in the reader's language.
// ============================================

import type { TFunction } from 'i18next';
import type { ActionCombatTurn, ActionOption, ActionUnavailable } from '@/types/actions';
import { REFUSAL_MESSAGES, canSpend, type EconomyRefusal } from '@/utils/turnEconomy';
import { actionErrorKey } from '@/utils/actionTargeting';

const refusalText = (refusal: EconomyRefusal, t: TFunction) => t(actionErrorKey(REFUSAL_MESSAGES[refusal]));

const UNAVAILABLE: Record<ActionUnavailable, 'noUses' | 'itemNotWorn' | 'itemNotAttuned' | 'itemUsedUp' | 'itemConditions'> = {
  charges: 'noUses', equip: 'itemNotWorn', attune: 'itemNotAttuned', quantity: 'itemUsedUp', conditions: 'itemConditions',
};

export function gateFor(option: ActionOption, combat: ActionCombatTurn | undefined, t: TFunction): string | undefined {
  if (option.uses && option.uses.left <= 0 && !option.active) return t('actionBar.noUses');
  // A granted spell that costs more charges than are left, beside a row that says some are.
  if (option.unavailable === 'charges' && option.chargeCost && option.effects?.some(({ usesLeft }) => usesLeft)) return t('actionBar.needsCharges', { count: option.chargeCost });
  if (option.unavailable) return t(`actionBar.errors.${UNAVAILABLE[option.unavailable]}`);
  if (!combat) return undefined;
  const used = combat.spend.oncePerTurn;
  if (option.effects?.length && option.effects.every(({ key, effect, usesLeft }) => usesLeft === 0 || (effect.limit.kind === 'oncePerTurn' && used.includes(key)))) return t('actionBar.errors.oncePerTurn');
  if (option.combatUnavailable) {
    return option.castingTime ? t('actionBar.turn.takesTime', { time: option.castingTime }) : t('actionBar.errors.tooLongToCast');
  }
  // Ending a running state costs nothing, at any time.
  if (option.active) return undefined;
  const result = canSpend(combat.spend, option.cost, { yourTurn: combat.yourTurn, meleeWeapon: option.meleeWeapon });
  return result.ok ? undefined : refusalText(result.refusal, t);
}

/** Why a rider cannot be added to the hit: nothing left of it, or a once-a-turn one already used. */
export function riderGate(
  rider: { featureId: string; uses?: { left: number; max: number } },
  combat: ActionCombatTurn | undefined,
  t: TFunction,
): string | undefined {
  if (rider.uses && rider.uses.left <= 0) return t('actionBar.noUses');
  if (!combat) return undefined;
  const result = canSpend(combat.spend, 'none', { yourTurn: true, oncePerTurnKey: rider.featureId });
  return result.ok ? undefined : refusalText(result.refusal, t);
}
