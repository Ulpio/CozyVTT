/**
 * Spells that add damage to the caster's weapon hits while it concentrates on
 * them (`mechanics.weaponHit`). One that covers every hit (Divine Favor) adds
 * by itself. One for the creature it marked (Hunter's Mark) is a rider the
 * player ticks on the attack, since nothing keeps whom the spell marked; it may
 * count spell attacks too (Hex), once for each attack roll.
 */

import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import type { ResolvedActionSpec } from './catalogue';
import type { ActorFeature } from './features';

/** The spell a sheet concentrates on, among its options, when it adds to weapon hits. */
function heldSpell(specs: ResolvedActionSpec[], sheet: FifthEditionCharacterData | null): ResolvedActionSpec | undefined {
  const ref = sheet?.concentratingOn?.compendiumRef;
  if (!ref) return undefined;
  const id = `spell:${ref.bookId}/${ref.slug}`;
  return specs.find((s) => s.weaponHit !== undefined && s.option.id === id);
}

/** The dice the held spell adds to this weapon hit by itself. */
export function concentrationDice(
  specs: ResolvedActionSpec[],
  sheet: FifthEditionCharacterData | null,
  attack: ResolvedActionSpec,
): { name: string; dice: string; type?: string } | null {
  if (attack.source !== 'weapon' || attack.attack?.spell) return null;
  const spell = heldSpell(specs, sheet);
  if (!spell?.weaponHit || spell.weaponHit.marked) return null;
  return { name: spell.option.name, dice: spell.weaponHit.dice, type: spell.weaponHit.type };
}

/** The held spell as a rider of attacks, when it is for the creature it marked; none otherwise. */
export function concentrationRiders(specs: ResolvedActionSpec[], sheet: FifthEditionCharacterData | null): ActorFeature[] {
  const spell = heldSpell(specs, sheet);
  if (!spell?.weaponHit?.marked) return [];
  const { dice, type } = spell.weaponHit;
  return [{
    id: spell.option.id,
    name: spell.option.name,
    level: 1,
    action: { key: 'concentration', kind: 'addDamage', dice: { '1': dice }, ...(type ? { damageType: type } : {}) },
  }];
}

/** Whether the mark can ride on this: an attack roll, a spell's only when the mark counts those and the cast does not take its concentration. */
function takesMark({ option, attack }: ResolvedActionSpec, spellAttacks: boolean): boolean {
  if (option.resolution !== 'attack' || !attack) return false;
  return !attack.spell || (spellAttacks && !option.concentration);
}

/** The options with the held spell's mark offered on the attacks it counts. */
export function withHeldMark(specs: ResolvedActionSpec[], sheet: FifthEditionCharacterData | null): ResolvedActionSpec[] {
  const [mark] = concentrationRiders(specs, sheet);
  if (!mark) return specs;
  const spellAttacks = heldSpell(specs, sheet)?.weaponHit?.spellAttacks === true;
  return specs.map((spec) => (takesMark(spec, spellAttacks)
    ? { ...spec, option: { ...spec.option, riders: [...(spec.option.riders ?? []), { featureId: mark.id, name: mark.name }] } }
    : spec));
}
