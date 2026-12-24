/**
 * The spells that help a creature for as long as their caster holds them, by
 * the slug of their entry in the books: the books' data says nothing of them
 * but text. What one does is worked out while it is in force and never written
 * on the sheet's own numbers, so it goes when the spell does.
 *
 * The caster's sheet says whether a cast is still held (heldCasts); the
 * target's says which casts were made on it (`spellEffects`). Ending the spell
 * on the caster, by whatever path, is then enough.
 */

import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import type { ItemEffect } from '../../utils/itemEffects';
import type { ActiveEffect, ArmourFacts } from './types';

export interface SpellBoon {
  /** Added to the armour class. */
  ac?: number;
  /** The armour class is this plus Dexterity in no armour. */
  unarmoured?: number;
  /** A die of these sides, added to attack rolls and saving throws. */
  die?: number;
  /** Until the concentration ends, the caster's long rest, or the start of its next turn. */
  lasts: 'concentration' | 'rest' | 'turn';
  /** How long a concentration may be held: it ends with the fight at a minute, and with a short rest at less than an hour. */
  minutes?: number;
  /** How many creatures one cast reaches; absent, one. */
  targets?: { count: number; perSlot: number };
}

const SPELL_BOONS: Record<string, SpellBoon> = {
  'armadura-arcana': { unarmoured: 13, lasts: 'rest' },
  'escudo-arcano': { ac: 5, lasts: 'turn' },
  'escudo-da-fe': { ac: 2, lasts: 'concentration', minutes: 10 },
  bencao: { die: 4, lasts: 'concentration', minutes: 1, targets: { count: 3, perSlot: 1 } },
};

/** What the spell of this slug gives, if it is one of these. */
export const spellBoon = (slug: string | undefined): SpellBoon | undefined =>
  (slug !== undefined && Object.prototype.hasOwnProperty.call(SPELL_BOONS, slug) ? SPELL_BOONS[slug] : undefined);

type Held = FifthEditionCharacterData['concentratingOn'];

const minutesHeld = (on: Held): number | undefined => (on?.castId !== undefined ? spellBoon(on.compendiumRef?.slug)?.minutes : undefined);

/** Whether a concentration is on one of these spells and lasts no longer than a fight. */
export const heldForAFight = (on: Held): boolean => (minutesHeld(on) ?? Infinity) <= 1;

/** The same for a short rest, an hour long. Of any other spell the length is not known, and it goes on. */
export const heldUnderAnHour = (on: Held): boolean => (minutesHeld(on) ?? Infinity) < 60;

/** A cast made on a creature, as its sheet keeps it. */
export type SpellOnSheet = NonNullable<FifthEditionCharacterData['spellEffects']>[number];

/** The casts a caster still holds: the one it concentrates on and those in force beside it. */
export function heldCasts(caster: Pick<FifthEditionCharacterData, 'concentratingOn' | 'activeSpells'> | null | undefined): Set<string> {
  return new Set([caster?.concentratingOn?.castId, ...(caster?.activeSpells ?? []).map((s) => s.id)].filter((id): id is string => typeof id === 'string'));
}

/** The casts on a sheet that are still held, one of each spell: the same spell twice does not add up. */
export function castsInForce(on: SpellOnSheet[], holds: (cast: SpellOnSheet) => boolean): SpellOnSheet[] {
  const bySpell = new Map<string, SpellOnSheet>();
  for (const cast of on) if (spellBoon(cast.slug) && holds(cast)) bySpell.set(cast.slug, cast);
  return [...bySpell.values()];
}

/**
 * What a cast adds to the armour class of the sheet it is on. A spell that
 * sets it adds what is missing from the one written there, which may have been
 * typed with it already, and nothing to someone in armour.
 */
export function armourGiven(boon: SpellBoon, sheet: FifthEditionCharacterData, armour: ArmourFacts): number {
  if (boon.unarmoured === undefined) return boon.ac ?? 0;
  if (armour.body !== undefined) return 0;
  const written = typeof sheet.armorClass === 'number' ? sheet.armorClass : 10;
  return Math.max(0, boon.unarmoured + (sheet.stats?.dexterity?.modifier ?? 0) + (armour.shield ? 2 : 0) - written);
}

/** An armour class bonus as the engine takes an item's, named by its spell. */
export function acEffect({ castId, name }: SpellOnSheet, amount: number): ActiveEffect {
  const effect: ItemEffect = { id: castId, when: { on: 'always' }, if: [], do: { do: 'bonus', to: 'ac', amount }, limit: { kind: 'always' } };
  return { source: { itemId: `spell:${castId}`, itemName: name, effectId: castId }, effect, usesLeft: null };
}

/** A die a spell adds to a roll. */
export interface BoonDie {
  label: string;
  die: number;
}

/** The mean of `of` over every face the dice may show. */
export const overFaces = (dice: BoonDie[], of: (added: number) => number, added = 0): number => {
  if (dice.length === 0) return of(added);
  const [{ die }, ...rest] = dice;
  let sum = 0;
  for (let face = 1; face <= die; face += 1) sum += overFaces(rest, of, added + face);
  return sum / die;
};
