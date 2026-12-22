/**
 * Sends the chat messages that carry a card, each reader the card as they may
 * read it: one just posted, and one whose card changed.
 *
 * The card is always read as it is stored, once the readers are known, so an
 * older one never follows a newer one. The stored card is the GM's; a player is
 * never sent it (services/actionMessages.ts).
 */

import { Server } from 'socket.io';
import type { AuthenticatedSocket } from './auth';
import { prisma } from '../config/database';
import { campaignSockets, stillInCampaign } from './utils';
import { asksTheGm, metadataFor, viewerOf } from '../services/actionMessages';
import { sameJson } from '../services/actionResolver/common';

const readMessage = (id: string) => prisma.message.findUnique({
  where: { id },
  select: { id: true, userId: true, content: true, type: true, createdAt: true, recipientId: true, metadata: true, user: { select: { displayName: true } } },
});
type StoredMessage = NonNullable<Awaited<ReturnType<typeof readMessage>>>;

/**
 * Reads a message and sends it to each reader. A whisper goes to its sender
 * alone, and one whose sender is gone reaches nobody; an item's question to
 * the GM goes to whoever is the GM now (asksTheGm). With `before`, the card
 * as it was, a reader whose own view of it did not change is sent nothing: a
 * change only the GM may read of would show by the event itself.
 */
async function emitToReaders(
  io: Server,
  campaignId: string,
  messageId: string,
  event: 'chat.message' | 'chat.message.updated',
  payload: (message: StoredMessage, metadata: unknown) => Record<string, unknown>,
  before?: unknown,
): Promise<void> {
  const sockets = await campaignSockets(io, campaignId);
  const message = await readMessage(messageId);
  if (!message) return;
  // A page may have moved to another campaign during the read, and carries its role there.
  for (const s of stillInCampaign(sockets, campaignId)) {
    const reader = s as unknown as AuthenticatedSocket;
    const viewer = viewerOf(reader.role, reader.userId!);
    if (message.type === 'WHISPER' && !(asksTheGm(message) ? viewer.role === 'GM' : reader.userId === message.userId)) continue;
    const metadata = metadataFor(message.metadata, viewer);
    if (before !== undefined && viewer.role !== 'GM' && sameJson(metadata, metadataFor(before, viewer))) continue;
    s.emit(event, payload(message, metadata));
  }
}

/**
 * A message just posted, as `chat.message` to each reader. A whisper here is
 * the GM's to themself: a recharge roll for a token players are not sent, or
 * what an item did that would tell of one.
 */
export async function announceMessage(io: Server, campaignId: string, messageId: string): Promise<void> {
  await emitToReaders(io, campaignId, messageId, 'chat.message', (message, metadata) => ({
    id: message.id,
    userId: message.userId,
    userName: message.user?.displayName ?? null,
    content: message.content,
    type: message.type,
    timestamp: message.createdAt.toISOString(),
    ...(message.recipientId ? { recipientId: message.recipientId } : {}),
    metadata,
  }));
}

/** A message whose card changed, as `chat.message.updated` to each reader, or to those whose view changed since `before`. */
export async function announceUpdate(io: Server, campaignId: string, messageId: string, before?: unknown): Promise<void> {
  await emitToReaders(io, campaignId, messageId, 'chat.message.updated', (message, metadata) => ({ id: message.id, metadata }), before);
}
