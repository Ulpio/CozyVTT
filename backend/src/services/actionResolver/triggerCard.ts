/**
 * The card of items that fired by themselves: who wears them and who the other
 * creature is as they stand under the lock, what the effects do, and who may
 * read of it.
 *
 * It is a card like an action's, with its own undo. One that would tell its
 * player something of a creature they do not see (that a masked goblin was an
 * undead, how far an unseen attacker stands, that a hidden target died) is a
 * whisper of the GM's to themself, as a recharge roll of a hidden token is.
 */

import type { Character, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import type { ActionCard, ActionCardTarget, UndoRecord } from '../../rules/actions/actionCard';
import { sentTo } from '../../rules/actions/actionCard';
import { tokenDistanceFeet } from '../../rules/actions/distance';
import type { Rng } from '../../rules/actions/types';
import { asksOfTarget, tellsOfTarget } from '../../rules/effects/aboutTarget';
import { strikesBack, type Moment } from '../../rules/effects/triggers';
import type { ActiveEffect, MomentContext } from '../../rules/effects/types';
import type { ItemEffect } from '../../utils/itemEffects';
import { readTokens, toJson } from '../../utils/prisma-json';
import type { Token } from '../../websocket/shared';
import { gmOf } from '../gmWhisper';
import {
  actingPlayer,
  boundCharacterTx,
  UNNAMED_ITEM,
  chatAction,
  chatName,
  unnamedFor,
  controllersOf,
  footprint,
  markSeenBy,
  maskFor,
  newEntry,
  onlookersIn,
  rolesIn,
  tokenEdits,
  type HeldSheet,
  type Onlooker,
  type TokenEdits,
} from './common';
import { factsOf, holdSheetsWithItems } from './itemEffects';
import { ItemUse } from './itemUse';
import { settleItems } from './saves';
import { applyItemEffects } from './useItem';

/** What is read of the campaign before its rows are locked. */
export interface Table {
  campaignId: string;
  roles: Map<string, string>;
  onlookers: Onlooker[];
  /** Whom a card for the GM alone goes to. */
  gmId: string | undefined;
  currentMapId: string | undefined;
}

export async function tableOf(campaignId: string): Promise<Table> {
  const roles = await rolesIn(campaignId);
  const [onlookers, gmId, campaign] = await Promise.all([
    onlookersIn(campaignId, roles),
    gmOf(campaignId),
    prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
  ]);
  return { campaignId, roles, onlookers, gmId, currentMapId: campaign?.currentMapId ?? undefined };
}

interface Someone {
  token: Token;
  character: Character | null;
  sheet: HeldSheet | null;
}

/** The two creatures of a trigger, held under the lock. */
export interface Scene {
  table: Table;
  mapId: string | undefined;
  map: Prisma.MapGetPayload<object> | null;
  edits: TokenEdits;
  held: Map<string, HeldSheet>;
  wearer: { token: Token; character: Character; sheet: HeldSheet; onMap: boolean };
  other?: Someone;
  /** What the effects' conditions are asked about, but for the damage. */
  ctx: MomentContext;
  /** The player the wearer is, when it is one's. */
  player: string | undefined;
}

/** A character with no token on the map: what a card needs of one. */
const tokenless = (character: { id: string; name: string }): Token => ({
  id: '', characterId: character.id, name: character.name, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {},
});

/**
 * Reads who takes part, afresh, and holds their sheets. Null when the wearer is
 * not there any more: its named token left the map, or is another's now. With
 * no token named, the wearer's on the map is used, or none.
 */
export async function openScene(
  tx: Prisma.TransactionClient,
  table: Table,
  mapId: string | undefined,
  who: { characterId: string; tokenId?: string; otherTokenId?: string },
): Promise<Scene | null> {
  const map = mapId ? await tx.map.findUnique({ where: { id: mapId } }) : null;
  const edits = tokenEdits(map ? readTokens(map.tokens) : []);
  const placed = edits.tokens.find((t) => (who.tokenId ? t?.id === who.tokenId : t?.characterId === who.characterId));
  if (who.tokenId && placed?.characterId !== who.characterId) return null;
  const character = await boundCharacterTx(tx, table.campaignId, placed ?? tokenless({ id: who.characterId, name: '' }));
  if (!character) return null;
  const token = placed ?? tokenless(character);
  const otherToken = who.otherTokenId ? edits.tokens.find((t) => t?.id === who.otherTokenId) : undefined;
  const otherCharacter = otherToken ? await boundCharacterTx(tx, table.campaignId, otherToken) : null;
  const held = await holdSheetsWithItems(tx, [character.id, ...(otherCharacter ? [otherCharacter.id] : [])]);
  const sheet = held.get(character.id);
  if (!sheet) return null;
  const other = otherToken ? { token: otherToken, character: otherCharacter, sheet: otherCharacter ? held.get(otherCharacter.id) ?? null : null } : undefined;
  return {
    table, mapId, map, edits, held, other,
    wearer: { token, character, sheet, onMap: placed !== undefined },
    ctx: {
      self: factsOf(token, sheet.data),
      ...(other && map ? { target: factsOf(other.token, other.sheet?.data ?? null), distanceFeet: tokenDistanceFeet(footprint(token), footprint(other.token), map) } : {}),
    },
    player: actingPlayer(token, character, table.roles),
  };
}

/** The players who answer for the wearer now. */
export const wearersPlayers = ({ wearer, table }: Scene): string[] => controllersOf(wearer.token, wearer.character, table.roles);

/** A creature's entry on a card, with who is sent it. */
function entryOf(scene: Scene, { token, character, sheet }: Someone): ActionCardTarget {
  const entry = newEntry(token, sheet, character, scene.table.roles);
  if (scene.map && token.id) markSeenBy([entry], scene.map, scene.table.onlookers);
  return entry;
}

/** Whether the wearer's player is not sent this creature; for a creature of the GM's, whether some player is not. */
const unsent = (entry: ActionCardTarget, player: string | undefined): boolean =>
  (player ? !sentTo(entry, { role: 'PLAYER', userId: player }) : entry.concealed === true || entry.seenBy !== undefined);

/**
 * Whether that this effect fired would tell players something of the other
 * creature they do not see. `cause` is the card of what fired it: a kill it
 * does not tell its player of is the GM's to know.
 */
export function tellsTooMuch(scene: Scene, effect: ItemEffect, on: Moment['on'], cause: ActionCard | null): boolean {
  const { other, player } = scene;
  if (!other) return false;
  const now = entryOf(scene, other);
  const then = cause?.targets.find((t) => t.tokenId === other.token.id);
  const hidden = unsent(now, player) || (on === 'kill' && then !== undefined && unsent(then, player));
  if (hidden && (on === 'kill' || effect.if.some(asksOfTarget))) return true;
  const masked = now.maskedName !== undefined || (on === 'kill' && then?.maskedName !== undefined);
  if (masked && tellsOfTarget(effect)) return true;
  const own = player !== undefined && then?.controllerUserIds?.includes(player) === true;
  return on === 'kill' && !own && (then?.castKept === true || then?.linesKept !== undefined);
}

/** The wearer's players who are not sent the other creature, for its question to say nothing of it. */
export function otherUnsentTo(scene: Scene): { otherUnsentTo?: string[] } {
  if (!scene.other) return {};
  const entry = entryOf(scene, scene.other);
  const unsentTo = wearersPlayers(scene).filter((userId) => !sentTo(entry, { role: 'PLAYER', userId }));
  return unsentTo.length > 0 ? { otherUnsentTo: unsentTo } : {};
}

/**
 * The effects each card of a trigger holds. What strikes back at a creature the
 * wearer's player is not sent takes the lines about it off their card, so what
 * the items do for the wearer goes on another, which tells why its hit points
 * changed.
 */
export function cardsOf(scene: Scene, effects: ActiveEffect[]): ActiveEffect[][] {
  const { other, player } = scene;
  const apart = other !== undefined && unsent(entryOf(scene, other), player);
  const back = effects.filter((a) => strikesBack(a.effect.do));
  const parts = apart ? [back, effects.filter((a) => !back.includes(a))] : [effects];
  return parts.filter((part) => part.length > 0);
}

/** Whether no player is sent the wearer, nor plays it: what its items do is then told to the GM alone. */
function wearerUnseen(scene: Scene): boolean {
  if (scene.player || !scene.wearer.onMap) return false;
  const entry = entryOf(scene, scene.wearer);
  return entry.concealed === true || entry.seenBy?.length === 0;
}

/** Applies effects of the wearer's items on a card of their own; what they spend is on its undo record, but for `onceKeys`, which the caller marks. */
export function buildTriggerCard(scene: Scene, effects: ActiveEffect[], on: Moment['on'], rng: Rng): { card: ActionCard; onceKeys: string[] } {
  const { wearer, other, edits, ctx, player } = scene;
  const undo: UndoRecord = { ...(scene.mapId ? { mapId: scene.mapId } : {}), hp: [] };
  const items = new ItemUse(wearer.sheet, wearer.token, effects, undo, effects);
  const aimed = other !== undefined && effects.some((a) => strikesBack(a.effect.do));
  const target = aimed ? other : effects.some((a) => a.effect.do.do === 'heal') ? wearer : undefined;
  const at = target ? { entry: entryOf(scene, target), token: target.token, sheet: target.sheet } : undefined;
  const card: ActionCard = {
    kind: 'action',
    actor: actorOf(scene),
    actionName: [...new Set(effects.map((a) => a.source.itemName))].join(', '),
    ...unnamedFor(wearer.token, UNNAMED_ITEM, wearersPlayers(scene)),
    mode: 'normal',
    targets: at ? [at.entry] : [],
    trigger: on,
    undo,
  };
  applyItemEffects(items, effects, at, aimed, { target: ctx.self, distanceFeet: ctx.distanceFeet }, edits, rng);
  settleItems(items, card, at ? [at] : [], edits, rng);
  if (player) card.actor.userId = player;
  items.finish(card, {});
  return { card, onceKeys: items.onceKeys };
}

function actorOf({ wearer, player }: Scene): ActionCard['actor'] {
  const masked = maskFor(wearer.token);
  return { tokenId: wearer.token.id, name: wearer.token.name, ...(masked ? { maskedName: masked } : {}), ...(player ? { userId: player } : {}) };
}

/** A card that only asks, for a moment no action's card tells of. */
export const askingCard = (scene: Scene, actionName: string): ActionCard => ({
  kind: 'action', actor: actorOf(scene), actionName, mode: 'normal', targets: [], undo: { ...(scene.mapId ? { mapId: scene.mapId } : {}), hp: [] },
});

/** Whether a player answers for one of the card's targets: they are told of it even when the wearer is hidden. */
const reachesPlayer = (card: ActionCard): boolean => card.targets.some((t) => (t.controllerUserIds?.length ?? 0) > 0);

export interface Posted {
  messageId: string;
}

/**
 * Stores a card as a message of the wearer's owner, or as the GM's whisper to
 * themself; with no GM in the campaign the whisper is nobody's, and never an
 * open card. Run it once the map's tokens are written.
 */
export async function postCard(tx: Prisma.TransactionClient, scene: Scene, card: ActionCard, secret: boolean): Promise<Posted> {
  const { table, wearer } = scene;
  const whisper = secret || (wearerUnseen(scene) && !reachesPlayer(card));
  const message = await tx.message.create({
    data: {
      campaignId: table.campaignId,
      ...(whisper
        ? { type: 'WHISPER' as const, userId: table.gmId ?? null, recipientId: table.gmId ?? null }
        : { type: 'CHARACTER_ACTION' as const, userId: wearer.character.userId }),
      // The line every reader receives as stored names nobody but the wearer.
      content: `${chatName(wearer.token.name, card.actor.maskedName)}: ${chatAction(card)}`,
      metadata: toJson(card),
    },
    select: { id: true },
  });
  return { messageId: message.id };
}
