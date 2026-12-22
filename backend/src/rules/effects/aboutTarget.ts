/**
 * The effects that ask something of the target (its kind, a condition,
 * concentration), and what of an attack or a cast they could change. Beside a
 * masked target the card keeps those parts from players whether such an effect
 * applied or not: a line more or less would tell the answer.
 */

import type { EffectCondition, ItemEffect } from '../../utils/itemEffects';
import { inEffectiveSheet, scopeMatches, spellMatches } from './conditions';
import type { ActiveEffect, MomentContext } from './types';

/** The parts of a target's line an effect could change: the attack roll, the damage, the save DC. */
export type TellingPart = 'roll' | 'damage' | 'dc';

/** The conditions that tell something of the target. */
const ABOUT_TARGET = ['targetConcentrating', 'targetHasCondition', 'targetCreatureType'];

export const tellsOfTarget = (effect: ItemEffect | undefined): boolean => effect?.if.some((c) => ABOUT_TARGET.includes(c.is)) ?? false;

/** Whether a condition is about the target, where it stands included. */
export const asksOfTarget = (condition: EffectCondition): boolean => condition.is === 'targetWithin' || ABOUT_TARGET.includes(condition.is);

/** What this effect could change, its conditions, uses and choice aside; empty when it cannot act here. */
function couldChange({ source, effect }: ActiveEffect, { attack, spell }: Pick<MomentContext, 'attack' | 'spell'>): TellingPart[] {
  const { when, do: action } = effect;
  const onAttack = attack !== undefined && (when.on === 'always' || ((when.on === 'attack' || when.on === 'hit' || when.on === 'crit') && scopeMatches(when.scope, source, attack)));
  const onCast = when.on === 'castSpell' && spellMatches(when, spell);
  switch (action.do) {
    case 'bonus':
      if (action.to === 'spellDc') return spell && (onCast || when.on === 'always') && !inEffectiveSheet(effect) ? ['dc'] : [];
      if (action.to === 'attack' || (action.to === 'spellAttack' && attack?.spell)) return onAttack ? ['roll'] : [];
      return action.to === 'damage' && (onAttack || onCast) ? ['damage'] : [];
    case 'rollMode':
      return action.on === 'attack' && onAttack ? ['roll'] : [];
    case 'critRange':
      return onAttack ? ['roll'] : [];
    case 'extraDamage':
    case 'heal':
    case 'note':
    case 'applyCondition':
      return onAttack || onCast ? ['damage'] : [];
    default:
      return [];
  }
}

/** The parts of this attack or cast that could tell something of its target; the damage is one of them whenever there is any. */
export function tellingParts(active: ActiveEffect[], at: Pick<MomentContext, 'attack' | 'spell'>): TellingPart[] {
  const parts = new Set(active.filter((a) => tellsOfTarget(a.effect)).flatMap((a) => couldChange(a, at)));
  if (parts.size > 0) parts.add('damage');
  return [...parts];
}
