/**
 * Sends the chat messages that carry a card, each reader the card as they may
 * read it: one just posted, and one whose card changed.
 */

import { Server } from 'socket.io';
import type { AuthenticatedSocket } from './auth';
import { prisma } from '../config/database';
import { campaignSockets } from './utils';
import { metadataFor, viewerOf } from '../services/actionMessages';

/**
 * Tell each member's sockets about a message, each reader the metadata as
 * they may see it (services/actionMessages.ts). The stored card is the GM's;
 * a player is never sent it. Nothing is awaited between fetching the sockets
 * and the emits.
 */
async function emitToReaders(
  io: Server,
  campaignId: string,
  event: 'chat.message' | 'chat.message.updated',
  payload: (metadata: unknown) => Record<string, unknown>,
  stored: unknown,
  onlyUserId?: string,
): Promise<void> {
  for (const s of await campaignSockets(io, campaignId)) {
    const reader = s as unknown as AuthenticatedSocket;
    if (onlyUserId !== undefined && reader.userId !== onlyUserId) continue;
    s.emit(event, payload(metadataFor(stored, viewerOf(reader.role, reader.userId!))));
  }
}

/**
 * A message just posted, as `chat.message` to each reader. A whisper (a
 * recharge roll for a token players are not sent) goes to its sender and
 * recipient alone, as chat whispers do.
 */
export async function announceMessage(io: Server, campaignId: string, messageId: string, stored: unknown): Promise<void> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, userId: true, content: true, type: true, createdAt: true, recipientId: true, user: { select: { displayName: true } } },
  });
  if (!message) return;
  await emitToReaders(
    io,
    campaignId,
    'chat.message',
    (metadata) => ({
      id: message.id,
      userId: message.userId,
      userName: message.user?.displayName ?? null,
      content: message.content,
      type: message.type,
      timestamp: message.createdAt.toISOString(),
      ...(message.recipientId ? { recipientId: message.recipientId } : {}),
      metadata,
    }),
    stored,
    // A whisper whose sender is gone reaches nobody.
    message.type === 'WHISPER' ? message.userId ?? '' : undefined,
  );
}

/** A message whose card changed, as `chat.message.updated` to each reader; a whisper's to its sender alone. */
export async function announceUpdate(io: Server, campaignId: string, messageId: string, stored: unknown): Promise<void> {
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { type: true, userId: true } });
  await emitToReaders(
    io,
    campaignId,
    'chat.message.updated',
    (metadata) => ({ id: messageId, metadata }),
    stored,
    message?.type === 'WHISPER' ? message.userId ?? '' : undefined,
  );
}
