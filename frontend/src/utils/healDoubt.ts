/**
 * Whether healing someone looks like a mistake: they are hostile, or their hit
 * points are full. A heal spends its slot or use, and a player cannot undo it.
 * Asks only about what this viewer already sees: the hit points `visibleTokenHp`
 * gives them (a hidden bar says nothing) and the disposition the map draws.
 */

import type { ActionOption } from '@/types/actions';
import { TokenDisposition, type Token } from '@/types';
import type { CharacterHpInfo } from '@/utils/characterHp';

export type HealDoubt = 'hostile' | 'full';

/** What an item heals whoever it is used on: one with a longer reach than a touch is aimed at whom it hurts, and heals its user. */
const itemHeals = (option: ActionOption) =>
  (option.resolution === 'item' && option.reach?.kind === 'touch' ? option.effects ?? [] : []).flatMap(({ effect }) => (effect.do.do === 'heal' ? [effect.do] : []));

/** A heal spell or potion, a feature whose healing the player measures out (Lay on Hands), or an item that heals by touch. */
const isHeal = (option: ActionOption): boolean => option.resolution === 'heal' || option.chosenAmount === true || itemHeals(option).length > 0;

export function healDoubt(
  option: ActionOption, actor: Pick<Token, 'disposition'> | undefined, target: Pick<Token, 'disposition'>, seenHp: CharacterHpInfo | null,
): HealDoubt | null {
  if (!isHeal(option)) return null;
  // A hostile creature healing its own side is no mistake.
  if (target.disposition === TokenDisposition.HOSTILE && actor?.disposition !== TokenDisposition.HOSTILE) return 'hostile';
  // Temporary hit points go over full ones.
  if (itemHeals(option).some((heal) => heal.temporary)) return null;
  return seenHp && seenHp.current >= seenHp.max ? 'full' : null;
}
