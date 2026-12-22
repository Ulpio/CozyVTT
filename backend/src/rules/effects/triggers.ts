/**
 * The item effects that fire by themselves: on damage taken, on a kill, at the
 * start of the wearer's turn and at the end of a rest. One with no limit
 * happens at once; one that costs something (a charge, its use this turn or
 * until a rest) is asked about first.
 *
 * Healing and notes answer to any of these moments. Damage and conditions
 * answer to damage taken alone, and go to who dealt it, when that is known.
 */

import type { EffectAction, EffectTrigger } from '../../utils/itemEffects';
import { conditionsHold } from './conditions';
import type { ActiveEffect, MomentContext } from './types';

export type Moment =
  | { on: 'takeDamage'; damageTypes: string[]; amount: number }
  | { on: 'kill' }
  | { on: 'turnStart' }
  | { on: 'rest'; rest: 'short' | 'long' };

/** Whether an action lands on the other creature rather than on the wearer. */
export const strikesBack = (action: EffectAction): boolean => action.do === 'extraDamage' || action.do === 'applyCondition';

/** Whether an effect answers to a moment at all, what it asks of it aside. */
export function answersTo(when: EffectTrigger, action: EffectAction, moment: Moment): boolean {
  if (when.on !== moment.on || (when.on === 'rest' && moment.on === 'rest' && when.rest !== moment.rest)) return false;
  return action.do === 'heal' || action.do === 'note' || (moment.on === 'takeDamage' && strikesBack(action));
}

/**
 * The effects a moment fires, those that happen `now` and those to `ask` about.
 * `ctx.target` is the other creature: who dealt the damage, or who was killed.
 */
export function triggeredBy(active: ActiveEffect[], moment: Moment, ctx: MomentContext): { now: ActiveEffect[]; ask: ActiveEffect[] } {
  if (moment.on === 'takeDamage' && moment.amount <= 0) return { now: [], ask: [] };
  const at: MomentContext = moment.on === 'takeDamage' ? { ...ctx, damageTypes: moment.damageTypes } : ctx;
  const fired = active.filter(({ effect, usesLeft }) =>
    answersTo(effect.when, effect.do, moment) && usesLeft !== 0 && (at.target !== undefined || !strikesBack(effect.do)) && conditionsHold(effect.if, at));
  return {
    now: fired.filter((a) => a.effect.limit.kind === 'always'),
    ask: fired.filter((a) => a.effect.limit.kind !== 'always'),
  };
}
