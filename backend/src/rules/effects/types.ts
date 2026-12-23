/**
 * The shapes the item effects engine works with: an effect in force and the
 * item it comes from, what is known of a creature, and the moment (an attack, a
 * save, damage taken) the engine is asked about.
 */

import type { AbilityKey, ItemEffect } from '../../utils/itemEffects';
import type { ItemFacts } from '../inventory/equip';

/** Where an effect comes from; `itemId` is the id of the inventory entry. */
export interface EffectSource {
  itemId: string;
  itemName: string;
  effectId: string;
}

/**
 * What an attack roll is to the effects. `form`: made with a ranged weapon,
 * with one that is thrown, or unarmed; absent when it is none of these.
 */
export interface AttackFacts {
  itemId?: string;
  kind: 'melee' | 'ranged';
  spell: boolean;
  form?: ('ranged' | 'thrown' | 'unarmed')[];
}

/** An effect of an item worn now; `usesLeft` is null when nothing counts its uses. */
export interface ActiveEffect {
  source: EffectSource;
  effect: ItemEffect;
  usesLeft: number | null;
}

/** What the engine needs of a campaign library item. */
export interface LibraryEffects {
  name: string;
  requiresAttunement: boolean;
  effects: ItemEffect[];
}

export interface CreatureFacts {
  concentrating: boolean;
  conditions: string[];
  /** As the stat block writes it ("Morto-vivo Médio (metamorfo)"). */
  creatureType?: string;
  hp?: { current: number; max: number };
}

export interface MomentContext {
  /** Who wears the items. */
  self: CreatureFacts;
  target?: CreatureFacts;
  distanceFeet?: number;
  attack?: AttackFacts;
  rollMode?: 'normal' | 'advantage' | 'disadvantage';
  damageTypes?: string[];
  saveAbility?: AbilityKey;
  spell?: { school?: string; level: number; damageTypes: string[] };
}

/** A modifier and the item it comes from. */
export type Sourced<T> = { value: T; source: EffectSource };

/** The body armour and shield worn, as `acContribution` takes them. */
export interface ArmourFacts {
  body: ItemFacts['armor'] | 'unknown' | undefined;
  shield: boolean;
}
