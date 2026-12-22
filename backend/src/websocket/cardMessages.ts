/**
 * Sends the chat messages that carry a card, each reader the card as they may
 * read it: one just posted, and one whose card changed.
 */

import { Server } from 'socket.io';
import type { AuthenticatedSocket } from './auth';
import { prisma } from '../config/database';
import { campaignSockets } from './utils';
import { metadataFor, viewerOf } from '../services/actionMessages';
import { sameJson } from '../services/actionResolver/common';

/**
 * Tell each member's sockets about a new message, each reader the metadata as
 * they may see it (services/actionMessages.ts). The stored card is the GM's;
 * a player is never sent it. Nothing is awaited between fetching the sockets
 * and the emits.
 */
async function emitToReaders(
  io: Server,
  campaignId: string,
  payload: (metadata: unknown) => Record<string, unknown>,
  stored: unknown,
  onlyUserId?: string,
): Promise<void> {
  for (const s of await campaignSockets(io, campaignId)) {
    const reader = s as unknown as AuthenticatedSocket;
    if (onlyUserId !== undefined && reader.userId !== onlyUserId) continue;
    s.emit('chat.message', payload(metadataFor(stored, viewerOf(reader.role, reader.userId!))));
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

/**
 * A message whose card changed, as `chat.message.updated` to each reader; a
 * whisper's to its sender alone. The card is read as it is stored once the
 * readers are known, so an older one never follows a newer one. With `before`,
 * the card as it was, a reader whose own view of it did not change is sent
 * nothing: a change only the GM may read of would show by the event itself.
 */
export async function announceUpdate(io: Server, campaignId: string, messageId: string, before?: unknown): Promise<void> {
  const sockets = await campaignSockets(io, campaignId);
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { type: true, userId: true, metadata: true } });
  if (!message) return;
  for (const s of sockets) {
    const reader = s as unknown as AuthenticatedSocket;
    if (message.type === 'WHISPER' && reader.userId !== message.userId) continue;
    const viewer = viewerOf(reader.role, reader.userId!);
    const metadata = metadataFor(message.metadata, viewer);
    if (before !== undefined && viewer.role !== 'GM' && sameJson(metadata, metadataFor(before, viewer))) continue;
    s.emit('chat.message.updated', { id: messageId, metadata });
  }
}
