/**
 * What each reader is sent of a chat message that carries an action card.
 *
 * The stored card is the GM's: it holds the target's AC, the hit chance, the
 * hit points and the record that undoes the action. Everything that leaves
 * the server with a message's metadata, live or in history, goes through
 * here, so a player is sent the card projected for them (projectActionCard)
 * and never the stored one. The small concentration card holds the roll a
 * table sees anyway, with a masked token's name left out; the items behind
 * it go only to the GM and to who answers for the token. Other metadata
 * passes unchanged.
 */

import type { ActionCard, Viewer } from '../rules/actions/actionCard';
import { ownModifiers, projectActionCard } from '../rules/actions/actionCard';
import type { ConcentrationCard } from './actionResolver';

/** A reader's viewer, from the role stored on the socket or the membership. Anything but GM or PLAYER is a spectator. */
export function viewerOf(role: string | undefined, userId: string): Viewer {
  return { role: role === 'GM' ? 'GM' : role === 'PLAYER' ? 'PLAYER' : 'SPECTATOR', userId };
}

function isActionCard(metadata: unknown): metadata is ActionCard {
  return typeof metadata === 'object' && metadata !== null && (metadata as { kind?: unknown }).kind === 'action';
}

/**
 * Whether a whisper is a question of an item that fired, put to the GM. It is
 * for whoever is the GM now, not for who was when it was asked: only the GM
 * may answer it. Every other whisper is its two people's.
 */
export function asksTheGm(message: { type: string; metadata: unknown }): boolean {
  return message.type === 'WHISPER' && isActionCard(message.metadata) && (message.metadata.prompts?.length ?? 0) > 0;
}

function isConcentrationCard(metadata: unknown): metadata is ConcentrationCard {
  return typeof metadata === 'object' && metadata !== null && (metadata as { kind?: unknown }).kind === 'concentration';
}

function concentrationCardFor(card: ConcentrationCard, viewer: Viewer): ConcentrationCard {
  if (viewer.role === 'GM' || (!card.modifiers && !card.controllerUserIds)) return card;
  const { modifiers, controllerUserIds, ...rest } = card;
  const own = ownModifiers(modifiers, controllerUserIds, viewer);
  return own ? { ...rest, modifiers: own } : rest;
}

/**
 * The metadata of a message as this reader may see it. The GM's is the stored
 * object, by reference: do not change it. A card that cannot be projected
 * is withheld from anyone but the GM rather than sent whole.
 */
export function metadataFor<T>(metadata: T, viewer: Viewer): T | unknown | null {
  if (isConcentrationCard(metadata)) return concentrationCardFor(metadata, viewer);
  if (!isActionCard(metadata)) return metadata;
  try {
    return projectActionCard(metadata, viewer);
  } catch {
    return viewer.role === 'GM' ? metadata : null;
  }
}
