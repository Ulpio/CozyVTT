/**
 * An attack row of a 5e sheet with what the character's worn items change of
 * it. The server names a changed row by its place (`attacks.0.attackBonus`)
 * and tells a damage roll's change by its fixed modifier alone: here that is
 * written back into the roll, as the server writes it
 * (backend/src/rules/effects/effectiveSheet.ts).
 */

import type { ChangeOf } from '@/hooks/useEffectiveSheet';
import type { EffectiveChange } from '@/types/campaignItems';
import type { FifthEditionAttack } from '@/types/game-systems/fifthEdition';

/** A damage roll's change, and the roll's text for a fixed modifier. */
export interface DamageChange {
  change: EffectiveChange;
  format: (flat: number) => string;
}

export interface EffectiveAttack {
  attack: FifthEditionAttack;
  attackBonus?: EffectiveChange;
  damageRoll?: DamageChange;
  /** By the line's place in `additionalDamage`. */
  additionalDamage: (DamageChange | undefined)[];
}

const DICE_TEXT = /^(?:[+-]?(?:\d*d\d+|\d+))(?:[+-](?:\d*d\d+|\d+))*$/i;

/** The dice and the fixed modifier of a damage roll; null for text that is not one. */
function readDamage(text: string): { dice: string; flat: number } | null {
  const compact = text.replace(/[\u2212\u2013]/g, '-').replace(/\s+/g, '');
  if (!DICE_TEXT.test(compact)) return null;
  let dice = '';
  let flat = 0;
  for (const [term] of compact.matchAll(/[+-]?(?:\d*d\d+|\d+)/gi)) {
    if (/d/i.test(term)) dice += term;
    else flat += Number(term);
  }
  return { dice: dice.replace(/^\+/, ''), flat };
}

function writeDamage(dice: string, flat: number): string {
  if (!dice) return String(Math.max(0, flat));
  return flat === 0 ? dice : `${dice}${flat > 0 ? '+' : '-'}${Math.abs(flat)}`;
}

export function effectiveAttack(row: FifthEditionAttack, index: number, changeOf?: ChangeOf): EffectiveAttack {
  const damageAt = (field: string, text: string | undefined): DamageChange | undefined => {
    const damage = text ? readDamage(text) : null;
    const change = damage && changeOf?.(`attacks.${index}.${field}`, damage.flat);
    return change ? { change, format: (flat) => writeDamage(damage.dice, flat) } : undefined;
  };
  const written = (moved: DamageChange | undefined, text: string | undefined) => (moved ? moved.format(moved.change.to) : text);

  const attackBonus = changeOf?.(`attacks.${index}.attackBonus`, row.attackBonus);
  const damageRoll = damageAt('damageRoll', row.damageRoll);
  const additionalDamage = (row.additionalDamage ?? []).map((line, n) => damageAt(`additionalDamage.${n}.damageRoll`, line.damageRoll));
  if (!attackBonus && !damageRoll && !additionalDamage.some(Boolean)) return { attack: row, additionalDamage };
  const attack = {
    ...row,
    attackBonus: attackBonus?.to ?? row.attackBonus,
    damageRoll: written(damageRoll, row.damageRoll),
    ...(row.additionalDamage ? { additionalDamage: row.additionalDamage.map((line, n) => ({ ...line, damageRoll: written(additionalDamage[n], line.damageRoll) })) } : {}),
  } as FifthEditionAttack;
  return { attack, attackBonus, damageRoll, additionalDamage };
}
