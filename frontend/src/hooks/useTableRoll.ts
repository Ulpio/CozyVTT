// ============================================
// Rolling at the table from outside the Dice panel
// ============================================

import { serverText } from '@/utils/serverText';
import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import i18n from '@/i18n';
import { diceExpressionProblem } from '@/utils/diceExpression';
import type { CharacterCheck, DiceRollEvent } from '@/types';
import type socketClient from '@/services/socket';

/** A roll; one with a `check` of a 5e sheet is asked of the server by name, and its expression is only what was shown. */
export type TableRoll = DiceRollEvent & { check?: CharacterCheck };

/**
 * Roll from a sheet, a roll picker or the map's menus: sends the roll and,
 * when the server refuses it or there is no table to roll on, says why in a
 * message where it was made. These places used to send it and forget it.
 * Resolves true when the roll was made, so whatever it pays for (a hit die)
 * is spent only then; `onMade` is given the stored roll's id. `socket` is the page's, or none where there is no
 * table (the Characters page).
 *
 * A roll the dice parser refuses is not sent: the server rolls by the same
 * parser and would refuse it for the same reason, which is said here. A
 * sheet hands it one when its damage is clicked and is not dice.
 */
export function useTableRoll(
  socket: typeof socketClient | null | undefined
): (roll: TableRoll, onMade?: (id: string) => void) => Promise<boolean> {
  const { showToast } = useToast();
  return useCallback(async ({ check, ...roll }: TableRoll, onMade?: (id: string) => void) => {
    const problem = check ? null : diceExpressionProblem(roll.expression);
    const answer = problem !== null
      ? { ok: false as const, error: problem }
      : socket ? await (check ? socket.rollCheck({ ...check, purpose: roll.purpose, ...(roll.secret ? { secret: true } : {}) }) : socket.rollDice(roll)) : { ok: false as const, error: i18n.t('mapView.notConnected') };
    if (!answer.ok) showToast(i18n.t('mapView.rollNotMade', { error: serverText(answer.error) }), 'error');
    else onMade?.(answer.id);
    return answer.ok;
  }, [socket, showToast]);
}
