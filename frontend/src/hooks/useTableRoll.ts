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

/**
 * A roll: dice as written, or a `check` of a 5e sheet, which the server works
 * out and names, a hit die included. A check has no expression or character name to send, and its
 * purpose leaves the mode out.
 */
export type TableRoll =
  | (DiceRollEvent & { check?: undefined })
  | { check: CharacterCheck; purpose?: string; secret?: boolean; expression?: undefined; characterName?: undefined };

/** The server's one refusal of a character, or of a token a check is asked from, that is not there for the sender (NO_CHARACTER in backend/src/services/gmNotice.ts). */
const NOT_THERE = 'Personagem não encontrado.';

/** Sends a check: a hit die as the spending of one, which heals too, and any other to be rolled. */
function sendCheck(socket: typeof socketClient, { check, purpose, secret }: Extract<TableRoll, { check: CharacterCheck }>) {
  const told = { purpose, ...(secret ? { secret: true } : {}) };
  if (check.check.kind !== 'hitDie') return socket.rollCheck({ ...check, ...told });
  return socket.spendHitDie({ characterId: check.characterId, index: check.check.index, ...(check.token ? { token: check.token } : {}), ...told });
}

/** The roll for what a roll picker or a sheet gives: its check when it has one, else its dice. */
export function tableRollOf(expression: string, purpose: string, characterName: string | undefined, check?: CharacterCheck): TableRoll {
  return check ? { check, purpose } : { expression, purpose, characterName };
}

/**
 * Roll from a sheet, a roll picker or the map's menus: sends the roll and,
 * when the server refuses it or there is no table to roll on, says why in a
 * message where it was made. These places used to send it and forget it.
 * Resolves true when the roll was made; `onMade` is given the stored roll's id. `socket` is the page's, or none where there is no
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
  return useCallback(async (roll: TableRoll, onMade?: (id: string) => void) => {
    const problem = roll.check ? null : diceExpressionProblem(roll.expression);
    const answer = problem !== null
      ? { ok: false as const, error: problem }
      : socket ? await (roll.check ? sendCheck(socket, roll) : socket.rollDice(roll)) : { ok: false as const, error: i18n.t('mapView.notConnected') };
    if (!answer.ok) {
      // A sheet left open outlives its token, moved or removed. The server
      // does not say it was the token, nor whether there is one.
      const error = roll.check?.token && answer.error === NOT_THERE ? i18n.t('mapView.checkTokenGone') : serverText(answer.error);
      showToast(i18n.t('mapView.rollNotMade', { error }), 'error');
    } else onMade?.(answer.id);
    return answer.ok;
  }, [socket, showToast]);
}
