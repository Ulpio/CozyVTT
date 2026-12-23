/**
 * What the item editor offers in each part of an effect, and the shape each
 * choice starts from. Choosing something new in a part's menu replaces the
 * part with that choice's starting shape, so nothing from the old choice is
 * left behind for the server to refuse.
 *
 * Words are stored as the keys the i18n `items.*` lists label (`fire`,
 * `poisoned`, `undead`, `stealth`), so the sentence reads them in the GM's language.
 */

import { DAMAGE_TYPES } from '@/constants/damageTypes';
import {
  sharesCharges,
  type AttackScope,
  type EffectAction,
  type EffectCondition,
  type EffectLimit,
  type EffectTrigger,
  type ItemEffect,
} from '@/utils/itemEffects';
import { randomId } from '@/utils/uuid';

export const TRIGGERS = ['always', 'attack', 'hit', 'crit', 'castSpell', 'save', 'takeDamage', 'kill', 'turnStart', 'rest', 'use'] as const;
export const SCOPES: AttackScope[] = ['thisWeapon', 'anyWeapon', 'melee', 'ranged', 'rangedWeapon', 'thrown', 'unarmed', 'spell', 'any'];
export const CONDITION_KINDS = [
  'targetConcentrating', 'targetHasCondition', 'targetCreatureType', 'targetWithin',
  'selfConcentrating', 'selfHasCondition', 'selfHp', 'rollMode', 'damageType',
] as const;
export const ACTIONS = [
  'bonus', 'extraDamage', 'damageDefense', 'conditionImmunity', 'rollMode', 'applyCondition',
  'heal', 'ability', 'grantSpell', 'speed', 'critRange', 'critImmunity', 'note',
] as const;
export const BONUS_TARGETS = ['attack', 'damage', 'ac', 'save', 'spellDc', 'spellAttack', 'skill', 'initiative'] as const;
export const LIMITS = ['always', 'charges', 'oncePerTurn', 'oncePerRest'] as const;
/** What the "Limite" menu offers: the limits, with the charges of the item beside those of the effect alone. */
export const LIMIT_CHOICES = ['always', 'charges', 'itemCharges', 'oncePerTurn', 'oncePerRest'] as const;
export type LimitChoice = (typeof LIMIT_CHOICES)[number];
/** How many charges an item has and when they come back. */
export type ItemCharges = Pick<Extract<EffectLimit, { kind: 'charges' }>, 'max' | 'recharge'>;

export const limitChoice = (limit: EffectLimit): LimitChoice => (sharesCharges(limit) ? 'itemCharges' : limit.kind);
/** The limit of an effect that spends the charges of the item. */
export const fromItemCharges = ({ max, recharge }: ItemCharges): EffectLimit => ({ kind: 'charges', max, recharge, shared: true });
/** The charges the effects of an item share; what a new set starts from when none does. */
export function itemChargesOf(effects: ItemEffect[]): ItemCharges {
  const [shared] = effects.flatMap(({ limit }) => (limit.kind === 'charges' && sharesCharges(limit) ? [limit] : []));
  return { max: shared?.max ?? 10, recharge: shared?.recharge ?? 'long' };
}

export const CONDITIONS = [
  'blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated', 'invisible', 'paralyzed', 'petrified',
  'poisoned', 'prone', 'restrained', 'stunned', 'unconscious', 'exhaustion',
] as const;
export const CREATURE_TYPES = [
  'aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid',
  'monstrosity', 'ooze', 'plant', 'undead',
] as const;
export const SKILLS = [
  'acrobatics', 'animalHandling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation', 'investigation',
  'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion', 'sleightOfHand', 'stealth', 'survival',
] as const;

export function defaultTrigger(on: EffectTrigger['on']): EffectTrigger {
  switch (on) {
    case 'attack':
    case 'hit':
    case 'crit':
      return { on, scope: 'any' };
    case 'castSpell':
      return { on };
    case 'rest':
      return { on, rest: 'long' };
    case 'use':
      return { on, cost: 'action' };
    case 'always':
    case 'save':
    case 'takeDamage':
    case 'kill':
    case 'turnStart':
      return { on };
  }
}

export function defaultCondition(is: EffectCondition['is']): EffectCondition {
  switch (is) {
    case 'targetConcentrating':
    case 'selfConcentrating':
      return { is };
    case 'targetHasCondition':
    case 'selfHasCondition':
      return { is, condition: CONDITIONS[0] };
    case 'targetCreatureType':
      return { is, creatureType: CREATURE_TYPES[0] };
    case 'selfHp':
      return { is, band: 'belowHalf' };
    case 'rollMode':
      return { is, mode: 'advantage' };
    case 'targetWithin':
      return { is, feet: 5 };
    case 'damageType':
      return { is, damageType: DAMAGE_TYPES[0] };
  }
}

export function defaultAction(kind: EffectAction['do']): EffectAction {
  switch (kind) {
    case 'bonus':
      return { do: 'bonus', to: 'damage', amount: 1 };
    case 'extraDamage':
      return { do: 'extraDamage', dice: '1d4', damageType: DAMAGE_TYPES[0] };
    case 'damageDefense':
      return { do: 'damageDefense', defense: 'resistance', damageType: DAMAGE_TYPES[0] };
    case 'conditionImmunity':
      return { do: 'conditionImmunity', condition: CONDITIONS[0] };
    case 'rollMode':
      return { do: 'rollMode', mode: 'advantage', on: 'attack' };
    case 'applyCondition':
      return { do: 'applyCondition', condition: CONDITIONS[0] };
    case 'heal':
      return { do: 'heal', amount: '1d4', temporary: false };
    case 'ability':
      return { do: 'ability', ability: 'str', mode: 'set', value: 19 };
    case 'grantSpell':
      return { do: 'grantSpell', spell: { bookId: '', slug: '', name: '' }, dc: 'wearer', attackBonus: 'wearer', chargeCost: 1 };
    case 'speed':
      return { do: 'speed', amount: 10 };
    case 'critRange':
      return { do: 'critRange', min: 19 };
    case 'critImmunity':
      return { do: 'critImmunity' };
    case 'note':
      return { do: 'note', text: '' };
  }
}

export function defaultLimit(kind: EffectLimit['kind']): EffectLimit {
  switch (kind) {
    case 'always':
      return { kind };
    case 'charges':
      return { kind, max: 3, recharge: 'long' };
    case 'oncePerTurn':
      return { kind };
    case 'oncePerRest':
      return { kind, rest: 'long' };
  }
}

/** An id for a new effect, unique within its item. */
export function newEffectId(): string {
  return randomId().slice(0, 8);
}

/** A new row: always, no conditions, +1 damage, no limit. */
export function newEffect(): ItemEffect {
  return { id: newEffectId(), when: { on: 'always' }, if: [], do: defaultAction('bonus'), limit: defaultLimit('always') };
}
