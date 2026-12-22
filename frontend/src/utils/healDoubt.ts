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

/** A heal spell or potion, or a feature whose healing the player measures out (Lay on Hands). */
export const isHeal = (option: ActionOption): boolean => option.resolution === 'heal' || option.chosenAmount === true;

export function healDoubt(
  option: ActionOption, actor: Pick<Token, 'disposition'> | undefined, target: Pick<Token, 'disposition'>, seenHp: CharacterHpInfo | null,
): HealDoubt | null {
  if (!isHeal(option)) return null;
  // A hostile creature healing its own side is no mistake.
  if (target.disposition === TokenDisposition.HOSTILE && actor?.disposition !== TokenDisposition.HOSTILE) return 'hostile';
  return seenHp && seenHp.current >= seenHp.max ? 'full' : null;
}
