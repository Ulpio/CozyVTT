/**
 * Putting a roll in the dice history and on the table's screens, for every
 * roll a member asks for (dice.roll, check.roll, gm.secretCheck).
 */

import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import type { CheckParts } from '../rules/effects/sheetChecks';
import type { RollResult } from '../utils/dice-parser';
import { toJson } from '../utils/prisma-json';
import type { AuthenticatedSocket } from './auth';
import { campaignSockets } from './utils';

/** A roll as it is stored and sent, with what items and states brought to it when they brought something. */
export type RollBreakdown = RollResult & { modifiers?: CheckParts['modifiers'] };

export function breakdownOf(roll: RollResult, modifiers: CheckParts['modifiers'] = []): RollBreakdown {
  return modifiers.length > 0 ? { ...roll, modifiers } : roll;
}

function withoutOrigins(breakdown: RollBreakdown): RollBreakdown {
  const { modifiers: _origins, ...roll } = breakdown;
  return roll;
}

/**
 * A secret roll goes to the socket that rolled it (always) as `dice.rolled`,
 * and to the sockets of every other GM as `dice.rolled.secret`. Nobody else
 * is told. Follows the Spirit Layer pattern: GMs see everything, players see
 * filtered.
 */
async function sendSecretRoll(io: Server, socket: AuthenticatedSocket, campaignId: string, rollData: Record<string, unknown>): Promise<void> {
  socket.emit('dice.rolled', rollData);
  for (const s of await campaignSockets(io, campaignId)) {
    const authedSocket = s as unknown as AuthenticatedSocket;
    if (authedSocket.role === 'GM' && authedSocket.userId !== socket.userId) {
      s.emit('dice.rolled.secret', {
        ...rollData,
        originalRoller: socket.userId,
        isAuditView: true, // Flag so GM UI can style differently
      });
    }
  }
}

/**
 * Stores a roll by the socket's user and sends it, to whoever may see it;
 * returns the stored roll's id. With `originsToRollerOnly`, an open roll's
 * `modifiers` go to the socket that rolled and are not stored: they would
 * tell who is behind a public name.
 */
export async function logRoll(
  io: Server,
  socket: AuthenticatedSocket,
  campaignId: string,
  userName: string,
  roll: { expression: string; breakdown: RollBreakdown; characterName: string | null; purpose: string | null; secret: boolean; originsToRollerOnly?: boolean },
): Promise<string> {
  const { expression, characterName, purpose, secret } = roll;
  const hideOrigins = roll.originsToRollerOnly === true && !secret && roll.breakdown.modifiers !== undefined;
  const breakdown = hideOrigins ? withoutOrigins(roll.breakdown) : roll.breakdown;
  // SECURITY: Save ALL rolls to database (including secret rolls for audit)
  // Secret rolls are marked but still saved for GM oversight and dispute resolution
  const stored = await prisma.diceRoll.create({
    data: { campaignId, userId: socket.userId!, expression, result: breakdown.total, breakdown: toJson(breakdown), characterName, purpose, secret },
  });

  // A roll is not a chat message, and no second row is written for it.
  //
  // One used to be: a Message of type DICE_ROLL whose metadata repeated the
  // expression, result, breakdown, character name, purpose and secret flag
  // that the DiceRoll row above already holds. Nothing ever read it — the
  // chat panel does not listen for rolls, and the history endpoint filters
  // the type out — so the rows accumulated with no way to reach or clear
  // them, and their presence starved the chat page they were filtered from.
  //
  // The copy was also the unsafe one: `secret` lived only inside unindexed
  // metadata, where the chat query does not filter on it. The DiceRoll table
  // is the record, with `secret` as a real column and a clear-history
  // watermark. Rolls are read from there, by the Dice panel.

  // `id` and the stored `rolledAt` are sent rather than a freshly generated
  // timestamp so that a roll arriving live and the same roll replayed from
  // history identify as one entry. Without the id the client keyed rolls by
  // user and broadcast time, which no stored roll could ever match.
  const rollData = {
    id: stored.id,
    userId: socket.userId,
    userName,
    characterName,
    expression,
    result: breakdown.total,
    breakdown,
    purpose,
    timestamp: stored.rolledAt.toISOString(),
    secret,
  };
  if (secret) await sendSecretRoll(io, socket, campaignId, rollData);
  else if (hideOrigins) {
    socket.emit('dice.rolled', { ...rollData, breakdown: roll.breakdown });
    socket.to(campaignId).emit('dice.rolled', rollData);
  } else io.to(campaignId).emit('dice.rolled', rollData);
  return stored.id;
}
