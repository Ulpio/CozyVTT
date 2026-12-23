/**
 * The pairs of an effect that the rules never apply (backend/src/rules/effects),
 * so the editor can leave them out of its menus and warn on an item that has one.
 *
 * What is always in force (armour class, a defence, a fixed ability, speed…)
 * is worked out without anyone choosing to use it: a limit on it is never
 * spent, and the effect does not count. Each number is also read at certain
 * moments only: an attack bonus when attacking, never "on a hit".
 *
 * Only pairs that are certain to do nothing are here. The kind of item counts
 * too: one no slot takes is never worn, so only its use and its spells work.
 */

import { DAMAGE_TYPES } from '@/constants/damageTypes';
import { slotsForKind, takesBaseWeapon, type AttackScope, type BonusTarget, type EffectAction, type EffectCondition, type EffectTrigger, type ItemEffect, type LibraryItemKind } from '@/utils/itemEffects';
import { spellSchool } from '@/utils/spellSchools';
import { ACTIONS, BONUS_TARGETS, LIMITS, TRIGGERS, defaultAction } from './effectShapes';

type Trigger = EffectTrigger['on'];
type RollOn = Extract<EffectAction, { do: 'rollMode' }>['on'];

export const ROLL_ON = ['attack', 'save', 'skill'] as const satisfies readonly RollOn[];

/** The moments of an attack or a cast that lands, where damage is dealt. */
const ON_LANDING: readonly Trigger[] = ['always', 'attack', 'hit', 'crit', 'castSpell'];

/** Any moment but a saving throw, which reads its own bonuses and roll modes and nothing else. */
const BUT_SAVES: readonly Trigger[] = TRIGGERS.filter((on) => on !== 'save');

/** The moments each bonus is read at. */
const BONUS_AT: Record<BonusTarget, readonly Trigger[]> = {
  damage: ON_LANDING,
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

/** The moments the action is read at, or null when none is ruled out (a granted spell, cast at any of them). */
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
    case 'critImmunity':
      return ['always'];
    case 'heal':
    case 'note':
      return BUT_SAVES;
    // They need another creature: the target, or who dealt the damage.
    case 'extraDamage':
    case 'applyCondition':
      return [...ON_LANDING, 'takeDamage', 'use'];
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
    case 'critImmunity':
      return true;
    default:
      return false;
  }
}

/** Whether the moment has nothing to compare the condition with: a creature, an attack roll, a damage type. */
function nothingToCompare(condition: EffectCondition, on: Trigger): boolean {
  switch (condition.is) {
    case 'targetConcentrating':
    case 'targetHasCondition':
    case 'targetCreatureType':
    case 'targetWithin':
      return on === 'turnStart' || on === 'rest';
    case 'rollMode':
      return on === 'castSpell' || on === 'takeDamage' || on === 'kill' || on === 'turnStart' || on === 'rest' || on === 'use';
    case 'damageType':
      return on === 'kill' || on === 'turnStart' || on === 'rest';
    default:
      return false;
  }
}

/** What the engine knows when it reads an action, besides the wearer: the other creature, the roll's mode, the damage. */
interface Known {
  target: boolean;
  mode: boolean;
  damage: boolean;
}

const WEARER_ALONE: Known = { target: false, mode: false, damage: false };
const ALL: Known = { target: true, mode: true, damage: true };

function knownTo(action: EffectAction): Known {
  switch (action.do) {
    case 'conditionImmunity':
    case 'ability':
    case 'speed':
      return WEARER_ALONE;
    case 'damageDefense':
      return { ...ALL, mode: false };
    case 'bonus':
      if (action.to === 'save') return { ...ALL, target: false };
      if (action.to === 'skill' || action.to === 'initiative') return { ...WEARER_ALONE, mode: true };
      // The spell's DC is worked out before anything is rolled.
      return action.to === 'spellDc' ? { ...ALL, mode: false } : ALL;
    case 'rollMode':
      if (action.on === 'save') return { ...ALL, target: false };
      return action.on === 'skill' ? { ...WEARER_ALONE, mode: true } : ALL;
    default:
      return ALL;
  }
}

/** Why what an action does can never meet a condition, whatever the moment. */
function neverMet(condition: EffectCondition, action: EffectAction): 'actionCondition' | 'ownMode' | null {
  const known = knownTo(action);
  switch (condition.is) {
    case 'targetConcentrating':
    case 'targetHasCondition':
    case 'targetCreatureType':
    case 'targetWithin':
      return known.target ? null : 'actionCondition';
    case 'rollMode':
      // The mode is not there yet when what makes it is asked for.
      if (action.do === 'rollMode') return 'ownMode';
      return known.mode ? null : 'actionCondition';
    case 'damageType':
      return known.damage ? null : 'actionCondition';
    default:
      return null;
  }
}

/** The attacks of weapons, where no spell is ever made. */
const WEAPONS_ALONE: readonly AttackScope[] = ['anyWeapon', 'rangedWeapon', 'thrown', 'unarmed'];

/** Whether two conditions can never hold together; two damage types can, on one attack. */
function opposed(a: EffectCondition, b: EffectCondition): boolean {
  // No points is below half too.
  if (a.is === 'selfHp' && b.is === 'selfHp') return a.band !== b.band && (a.band === 'full' || b.band === 'full');
  return a.is === 'rollMode' && b.is === 'rollMode' && a.mode !== b.mode;
}

/** Whether a defence, read for one damage at a time, asks for a type that is not its own; a word that is not of the menu is left to the engine. */
function otherDamage(action: EffectAction, condition: EffectCondition): boolean {
  if (action.do !== 'damageDefense' || condition.is !== 'damageType') return false;
  const known = (type: string) => (DAMAGE_TYPES as readonly string[]).includes(type);
  return known(action.damageType) && known(condition.damageType) && action.damageType !== condition.damageType;
}

export type NeverApplies = 'spellScope' | 'opposed' | 'otherDamage' | 'limit' | 'trigger' | 'castCondition' | 'notWorn' | 'chargeCost' | 'school' | 'thisWeapon' | 'noBaseWeapon' | 'condition' | 'actionCondition' | 'ownMode';

/** Why the effect can never apply, or null when it can; `kind` is the item's, when known, and `hasBase` whether a weapon of the books is chosen for it. */
export function neverApplies(effect: Pick<ItemEffect, 'when' | 'do' | 'limit'> & Partial<Pick<ItemEffect, 'if'>>, kind?: LibraryItemKind, hasBase = true): NeverApplies | null {
  const { when, limit } = effect;
  if (effect.do.do === 'applyCondition' && when.on === 'castSpell') return 'castCondition';
  const moments = readAt(effect.do);
  if (moments && !moments.includes(when.on)) return 'trigger';
  if (limit.kind !== 'always' && isPassive(effect.do)) return 'limit';
  const asked = effect.if ?? [];
  const excluded = asked.some((a, i) => asked.slice(i + 1).some((b) => opposed(a, b)));
  if (effect.do.do === 'grantSpell') {
    if (limit.kind === 'charges' && effect.do.chargeCost > limit.max && kind !== 'consumable') return 'chargeCost';
    return excluded ? 'opposed' : null;
  }
  if (when.on === 'castSpell' && when.school !== undefined && spellSchool(when.school) === null) return 'school';
  if (kind && when.on !== 'use' && slotsForKind(kind).length === 0) return 'notWorn';
  if (kind && 'scope' in when && when.scope === 'thisWeapon') {
    if (!takesBaseWeapon(kind)) return 'thisWeapon';
    if (!hasBase) return 'noBaseWeapon';
  }
  if (effect.do.do === 'bonus' && effect.do.to === 'spellAttack' && 'scope' in when && WEAPONS_ALONE.includes(when.scope)) return 'spellScope';
  if (asked.some((c) => nothingToCompare(c, when.on))) return 'condition';
  const unmet = asked.map((c) => neverMet(c, effect.do)).find((why) => why !== null);
  if (unmet) return unmet;
  if (excluded) return 'opposed';
  return asked.some((c) => otherDamage(effect.do, c)) ? 'otherDamage' : null;
}

const FREE = { kind: 'always' } as const;
const works = (when: EffectTrigger, action: EffectAction) => neverApplies({ when, do: action, limit: FREE }) === null;

export const offeredLimits = (action: EffectAction): (typeof LIMITS)[number][] =>
  isPassive(action) ? ['always'] : [...LIMITS];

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

/**
 * What an effect does at this moment: `wanted` when it happens then, else the
 * same kind of action on what is read then, else the first that works.
 */
export function actionAt(when: EffectTrigger, wanted: EffectAction): EffectAction {
  if (works(when, wanted)) return wanted;
  const same = startingAction(wanted.do, when);
  if (!works(when, same)) return startingAction(offeredActions(when)[0], when);
  if (same.do === 'bonus' && wanted.do === 'bonus') return { ...same, amount: wanted.amount };
  if (same.do === 'rollMode' && wanted.do === 'rollMode') return { ...same, mode: wanted.mode };
  return same;
}
