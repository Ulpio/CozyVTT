/**
 * What would make the server refuse an effect, by the rules of
 * backend/src/validators/campaignItems.ts, so the editor can say it first:
 * at the field, and beside the Save button.
 */

import type { EffectAction, EffectCondition, EffectLimit, ItemEffect } from '@/utils/itemEffects';

const DICE = /^\d{1,2}d(4|6|8|10|12|20)(\s*[+-]\s*\d{1,2})?$/;
const FIXED_HEAL = /^[1-9]\d{0,2}$/;

export const isDice = (text: string): boolean => DICE.test(text);
/** Healing is a fixed number, 1 to 999, or dice. */
export const isHealAmount = (text: string): boolean => DICE.test(text) || FIXED_HEAL.test(text);

export type EffectProblem = 'dice' | 'heal' | 'note' | 'spell' | 'range';

/** A whole number within the limits; one that is not there, or is the wearer's own, is fine. */
const within = (n: number | 'wearer' | undefined, min: number, max: number): boolean =>
  n === undefined || n === 'wearer' || (Number.isInteger(n) && n >= min && n <= max);

function actionInRange(a: EffectAction): boolean {
  switch (a.do) {
    case 'bonus':
      return within(a.amount, -10, 10);
    case 'ability':
      return within(a.value, 1, 30);
    case 'speed':
      return within(a.amount, -60, 120);
    case 'applyCondition':
      return within(a.rounds, 1, 100) && within(a.save?.dc, 1, 40);
    case 'grantSpell':
      return within(a.dc, 1, 40) && within(a.attackBonus, -10, 30) && within(a.chargeCost, 0, 20);
    default:
      return true;
  }
}

const conditionInRange = (c: EffectCondition): boolean => c.is !== 'targetWithin' || within(c.feet, 0, 1000);
const limitInRange = (l: EffectLimit): boolean => l.kind !== 'charges' || within(l.max, 1, 20);

export function effectProblem(effect: ItemEffect): EffectProblem | null {
  const a = effect.do;
  if (a.do === 'grantSpell' && a.spell.slug === '') return 'spell';
  if (a.do === 'note' && a.text.trim() === '') return 'note';
  if (a.do === 'extraDamage' && !isDice(a.dice)) return 'dice';
  if (a.do === 'heal' && !isHealAmount(a.amount)) return 'heal';
  const minLevel = effect.when.on === 'castSpell' ? effect.when.minLevel : undefined;
  const inRange = actionInRange(a) && within(minLevel, 0, 9) && effect.if.every(conditionInRange) && limitInRange(effect.limit);
  return inRange ? null : 'range';
}
