/**
 * Spending one hit die outside the rest window: from the sheet or from a roll
 * window. The die is rolled, heals its roll plus Constitution and comes off
 * its pool in one change, as in a short rest, and is refused in a fight, as a
 * rest is. The roll goes in the dice history, named and hidden as a check
 * asked from the same token is.
 */

import type { Server } from 'socket.io';
import type { z } from 'zod';
import { prisma } from '../config/database';
import type { Viewer } from '../rules/actions/actionCard';
import logger from '../utils/logger';
import type { HitDieSpendSchema } from '../validators/hitDie';
import type { AuthenticatedSocket } from '../websocket/auth';
import { getState } from '../websocket/initiativeState';
import { logRoll } from '../websocket/rollLog';
import { afterCommit, announce, refuse, writeSheets, type Refusal } from './actionResolver/common';
import { holdSheetsWithItems } from './actionResolver/itemEffects';
import { NO_CHARACTER } from './gmNotice';
import { spendHitDice } from './rest';
import { askedToken } from './sheetCheck';
import { tokenRollTelling } from './tokenRoll';

export const HIT_DIE_IN_COMBAT = 'Dados de vida só são gastos fora do combate.';
const NO_SUCH_POOL = 'Não há reserva de dados de vida nessa posição.';

/** Spends the die; whether the requester may change this character is the caller's to have checked. */
export async function spendHitDie(
  io: Server,
  socket: AuthenticatedSocket,
  campaignId: string,
  requester: Viewer,
  input: z.output<typeof HitDieSpendSchema>,
): Promise<{ ok: true; id?: string } | Refusal> {
  const { characterId, index } = input;
  if (getState(campaignId).active) return refuse(HIT_DIE_IN_COMBAT);
  const token = input.token && (await askedToken(campaignId, requester, characterId, input.token));
  if (token === null) return refuse(NO_CHARACTER);
  const user = await prisma.user.findUnique({ where: { id: requester.userId }, select: { displayName: true } });
  if (!user) return refuse('Usuário não encontrado.');

  const outcome = await prisma.$transaction(async (tx) => {
    const held = await holdSheetsWithItems(tx, [characterId]);
    const sheet = held.get(characterId);
    if (!sheet) return refuse(NO_CHARACTER);
    if (!Array.isArray(sheet.data.hitDice) || !sheet.data.hitDice[index]) return refuse(NO_SUCH_POOL);
    const spent = spendHitDice(sheet, [{ characterId, index, count: 1 }]);
    if ('ok' in spent) return spent;
    return { ok: true as const, roll: spent.rolls[0], name: sheet.character.name, after: afterCommit(await writeSheets(tx, held), held, []) };
  });
  if (!outcome.ok) return outcome;

  await announce(campaignId, requester, outcome.after);
  // The die is spent and has healed: a roll that cannot be logged must not read as a refusal.
  try {
    const telling = token && input.token && (await tokenRollTelling(campaignId, token, input.token.mapId));
    const id = await logRoll(io, socket, campaignId, user.displayName, {
      expression: outcome.roll.expression,
      breakdown: outcome.roll,
      characterName: telling?.publicName ?? outcome.name,
      purpose: input.purpose || 'Dado de vida',
      secret: input.secret || telling?.secret === true,
      ...(token && telling?.obscured ? { toRoller: { characterName: token.name, breakdown: outcome.roll } } : {}),
    });
    return { ok: true, id };
  } catch (err) {
    logger.warn('Hit die roll not logged; the die is spent', { err, characterId });
    return { ok: true };
  }
}
