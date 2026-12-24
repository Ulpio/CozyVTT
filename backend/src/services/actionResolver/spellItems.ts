/**
 * What the caster's items bring to the casting of a spell: damage once for the
 * whole cast, healing, notes, and bonuses to the save DC. The cast spends the
 * chosen ones that apply to it, whether its attacks hit or not.
 */

import type { ActionCardTarget, CardModifier, DamagePart } from '../../rules/actions/actionCard';
import type { ResolvedActionSpec } from '../../rules/actions/catalogue';
import type { Rng } from '../../rules/actions/types';
import { effectKey } from '../../rules/effects/collect';
import { optionalSpellEffects, spellEffects } from '../../rules/effects/modifiers';
import type { ActiveEffect, CreatureFacts, MomentContext, Sourced } from '../../rules/effects/types';
import { factsOf } from './itemEffects';
import { itemDamage, type ItemUse } from './itemUse';

const MAX_SLOT = 9;

/** The spell an option casts, as the effects ask about it; undefined when it casts none, as the later attacks of one already cast. */
export function spellOf(spec: ResolvedActionSpec, slotLevel?: number): MomentContext['spell'] {
  if (spec.castAgain) return undefined;
  if (spec.source !== 'spell' && !spec.attack?.spell) return undefined;
  const damageTypes = spec.damage.flatMap((d) => (d.type ? [d.type] : []));
  return { school: spec.option.school, level: slotLevel ?? spec.option.spellLevel ?? 0, damageTypes };
}

/** The limited effects that can be chosen for the cast. The slot is not known yet, so one that asks for a higher level is offered; an item casts at the spell's own. */
export function offeredForSpell(active: ActiveEffect[], spec: ResolvedActionSpec): ActiveEffect[] {
  const spell = spellOf(spec, (spec.option.spellLevel ?? 0) > 0 && !spec.granted ? MAX_SLOT : undefined);
  return optionalSpellEffects(active, spell, { damage: spec.damage.length > 0, save: spec.save !== undefined });
}

/** The one creature a cast is aimed at. */
interface CastTarget {
  entry: ActionCardTarget;
  facts: CreatureFacts;
  distanceFeet: number;
}

export interface CastItems {
  /** Added once, to the first line of damage dealt, with the items behind it. */
  flat: number;
  flatModifiers: CardModifier[];
  /** Lines of damage of their own, once. */
  roll(critical: boolean, rng: Rng): DamagePart[];
  /** Tells the card that no attack of the cast hit: the chosen damage was spent for nothing. */
  missed(): void;
  /** What the save DC gains against every target. */
  dc: Sourced<number>[];
  /** What it gains against this one besides. */
  dcAgainst(target: CastTarget): CardModifier[];
}

/**
 * The items' part in a cast, with what it spends spent. An effect that asks
 * about the target counts for the damage, healing and notes only when the cast
 * is aimed at one creature (`only`); for the DC it is asked of each.
 */
export function castItems(use: ItemUse, spec: ResolvedActionSpec, slotLevel: number | undefined, only: CastTarget | undefined, rng: Rng): CastItems {
  const chosen = use.chosen();
  const spell = spellOf(spec, slotLevel);
  const self = factsOf(use.token, use.held?.data ?? null);
  const at = (target?: CastTarget) => spellEffects(use.active, { self, spell, target: target?.facts, distanceFeet: target?.distanceFeet }, chosen);
  const found = at(only);
  const deals = spec.damage.length > 0;
  const [flat, dice] = deals ? [found.flat, found.dice] : [[], []];
  const dc = spec.save ? at().dc : [];
  use.note(found.notes, only?.entry);
  use.heal(found.heals, only?.entry, rng);
  use.spend([...flat, ...dice, ...found.notes, ...found.heals, ...dc].map((s) => s.source));
  return {
    flat: flat.reduce((sum, f) => sum + f.value, 0),
    flatModifiers: flat.map((f) => {
      const modifier: CardModifier = { ...use.named(f.source, only?.entry), value: f.value, on: 'damage' };
      use.toldOutside(f.source, only?.entry, () => { modifier.gmOnly = true; });
      return modifier;
    }),
    roll: (critical, roll) => dice.map((d) => {
      const line = itemDamage(d, use.named(d.source, only?.entry), critical, roll);
      use.toldOutside(d.source, only?.entry, () => { line.labelGmOnly = true; });
      return line;
    }),
    missed: () => use.wasted([...flat, ...dice].map((s) => s.source).filter((source) => chosen.includes(effectKey(source)))),
    dc,
    dcAgainst: (target) => {
      const counted = new Set(dc.map((d) => effectKey(d.source)));
      const own = at(target).dc.filter((d) => !counted.has(effectKey(d.source)));
      use.spend(own.map((d) => d.source));
      return own.map((d) => ({ ...use.named(d.source, target.entry), value: d.value, on: 'dc' }));
    },
  };
}
