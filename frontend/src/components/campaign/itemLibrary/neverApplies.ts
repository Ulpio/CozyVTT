/**
 * The pairs of an effect that the rules never apply (backend/src/rules/effects),
 * so the editor can leave them out of its menus and warn on an item that has one.
 *
 * What is always in force (armour class, a defence, a fixed ability, speed…)
 * is worked out without anyone choosing to use it: a limit on it is never
 * spent, and the effect does not count. Each number is also read at certain
 * moments only: an attack bonus when attacking, never "on a hit".
 *
 * Only pairs that are certain to do nothing are here. A moment the table
 * settles by hand for now (on taking damage, at the start of the turn…) is not.
 */

import type { BonusTarget, EffectAction, EffectTrigger, ItemEffect } from '@/utils/itemEffects';
import { ACTIONS, BONUS_TARGETS, LIMITS, TRIGGERS, defaultAction } from './effectShapes';

type Trigger = EffectTrigger['on'];
type RollOn = Extract<EffectAction, { do: 'rollMode' }>['on'];

export const ROLL_ON = ['attack', 'save', 'skill'] as const satisfies readonly RollOn[];

/** Any moment but a saving throw, which reads its own bonuses and roll modes and nothing else. */
const BUT_SAVES: readonly Trigger[] = TRIGGERS.filter((on) => on !== 'save');

/** The moments each bonus is read at. */
const BONUS_AT: Record<BonusTarget, readonly Trigger[]> = {
  damage: BUT_SAVES,
  attack: ['always', 'attack'],
  spellAttack: ['always', 'attack'],
  spellDc: ['always', 'castSpell'],
  ac: ['always'],
  save: ['always', 'save'],
  skill: ['always'],
  initiative: ['always'],
};

const ROLL_AT: Record<RollOn, readonly Trigger[]> = {
  attack: ['always', 'attack'],
  save: ['always', 'save'],
  skill: ['always'],
};

/** The moments the action is read at, or null when none is ruled out (a granted spell, which nothing reads yet). */
function readAt(action: EffectAction): readonly Trigger[] | null {
  switch (action.do) {
    case 'bonus':
      return BONUS_AT[action.to];
    case 'rollMode':
      return ROLL_AT[action.on];
    case 'critRange':
      return ['always', 'attack'];
    case 'damageDefense':
    case 'conditionImmunity':
    case 'ability':
    case 'speed':
      return ['always'];
    case 'extraDamage':
    case 'heal':
    case 'note':
    case 'applyCondition':
      return BUT_SAVES;
    case 'grantSpell':
      return null;
  }
}

/** In force without anyone choosing it, so nothing would ever spend a limit. */
function isPassive(action: EffectAction): boolean {
  switch (action.do) {
    case 'bonus':
      return action.to === 'ac' || action.to === 'save' || action.to === 'skill' || action.to === 'initiative';
    case 'rollMode':
      return action.on !== 'attack';
    case 'damageDefense':
    case 'conditionImmunity':
    case 'ability':
    case 'speed':
      return true;
    default:
      return false;
  }
}

export type NeverApplies = 'limit' | 'trigger' | 'castCondition';

/** Why the effect can never apply, or null when it can. */
export function neverApplies(effect: Pick<ItemEffect, 'when' | 'do' | 'limit'>): NeverApplies | null {
  if (effect.do.do === 'applyCondition' && effect.when.on === 'castSpell') return 'castCondition';
  const moments = readAt(effect.do);
  if (moments && !moments.includes(effect.when.on)) return 'trigger';
  if (effect.limit.kind !== 'always' && isPassive(effect.do)) return 'limit';
  return null;
}

const FREE = { kind: 'always' } as const;
const works = (when: EffectTrigger, action: EffectAction) => neverApplies({ when, do: action, limit: FREE }) === null;

export const offeredLimits = (action: EffectAction): (typeof LIMITS)[number][] =>
  isPassive(action) ? ['always'] : [...LIMITS];

export const offeredTriggers = (action: EffectAction): Trigger[] =>
  TRIGGERS.filter((on) => {
    if (action.do === 'applyCondition' && on === 'castSpell') return false;
    return readAt(action)?.includes(on) ?? true;
  });

export const offeredBonusTargets = (when: EffectTrigger): BonusTarget[] =>
  BONUS_TARGETS.filter((to) => works(when, { do: 'bonus', to, amount: 1 }));

export const offeredRollOn = (when: EffectTrigger): RollOn[] =>
  ROLL_ON.filter((on) => works(when, { do: 'rollMode', mode: 'advantage', on }));

/** The shape an action starts from at this moment: the usual one, or the first that works then. */
export function startingAction(kind: EffectAction['do'], when: EffectTrigger): EffectAction {
  const usual = defaultAction(kind);
  if (works(when, usual)) return usual;
  const to = offeredBonusTargets(when)[0];
  if (usual.do === 'bonus' && to) return { ...usual, to };
  const on = offeredRollOn(when)[0];
  if (usual.do === 'rollMode' && on) return { ...usual, on };
  return usual;
}

export const offeredActions = (when: EffectTrigger): EffectAction['do'][] =>
  ACTIONS.filter((kind) => works(when, startingAction(kind, when)));
