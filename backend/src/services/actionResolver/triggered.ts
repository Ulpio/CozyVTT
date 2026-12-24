/**
 * Fires the item effects that answer by themselves to what has just happened,
 * once it is stored and told: an action's damage and kills, damage the GM dealt
 * by hand, the start of a turn. Each event is a change of its own under the
 * map's lock, so a failure here leaves what caused it as it stands.
 *
 * What costs nothing happens at once, on a card of its own; what costs a use
 * becomes a question (prompts.ts) on the card of the action, or on a small card
 * when no action caused it. Nothing fires at what a trigger does, so two
 * characters whose items answer each other's hits answer once each.
 *
 * A rest's effects are part of the rest itself (restEffects.ts).
 */

import type { ActionCard, CardPrompt } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import { collectEffects, effectKey } from '../../rules/effects/collect';
import { answersTo, triggeredBy, type Moment } from '../../rules/effects/triggers';
import { prisma } from '../../config/database';
import logger from '../../utils/logger';
import { readTokens, toJson } from '../../utils/prisma-json';
import { announceMessage, announceUpdate } from '../../websocket/cardMessages';
import { claimTurnStart, type HeldCombatState } from '../../websocket/initiativeState';
import { bestEffort, getSocketInstance } from '../../websocket/utils';
import { afterCommit, announce, cardOf, defaultRng, inMapLock, writeSheets, writeTokens, type AfterCommit, type Sheet } from './common';
import { endSpellsOfTurn } from './activeSpells';
import { turnMarks } from './economy';
import { libraryFor, wornLibraryItems } from './itemEffects';
import { playerReads, promptsFor } from './prompts';
import { askingCard, buildTriggerCard, cardsOf, openScene, otherUnsentTo, postCard, tableOf, tellsTooMuch, wearersPlayers, type Posted, type Table } from './triggerCard';
import type { TriggerEvent } from './triggerEvents';

export type { TriggerEvent };

/** What the card of a question nobody's action caused is called. */
const ASKED_AT: Record<Moment['on'], string> = { takeDamage: 'Dano recebido', kill: 'Criatura derrubada', turnStart: 'Início do turno', rest: 'Descanso' };

/** The events whose character wears an item that answers to them. No lock, and no more than two reads. */
async function answered(campaignId: string, events: TriggerEvent[]): Promise<TriggerEvent[]> {
  const characters = await prisma.character.findMany({
    where: { id: { in: [...new Set(events.map((e) => e.characterId))] }, campaignId, gameSystem: 'FIFTH_EDITION' },
    select: { id: true, data: true },
  });
  const sheets = new Map(characters.map((c) => [c.id, c.data as unknown as Sheet]));
  const library = await libraryFor(campaignId, [...sheets.values()]);
  if (library.size === 0) return [];
  return events.filter((event) => {
    const sheet = sheets.get(event.characterId);
    return sheet && collectEffects(wornLibraryItems(sheet), library).some(({ effect }) => answersTo(effect.when, effect.do, event.moment));
  });
}

/** What one event changed, for the table to be told. */
interface Fired {
  posted: Posted[];
  /** The card of the action as it was, when questions were put on it. */
  before?: ActionCard;
  after: AfterCommit;
}

/** Fires one event. Null when nothing came of it, or what caused it was undone meanwhile. */
async function fire(table: Table, event: TriggerEvent, causeId: string | undefined, rng: Rng): Promise<Fired | null> {
  const { campaignId } = table;
  const { moment, characterId, tokenId, other } = event;
  const stored = causeId ? await prisma.message.findFirst({ where: { id: causeId, campaignId }, select: { metadata: true } }) : null;
  const read = stored ? cardOf(stored.metadata) : null;
  if (causeId && !read) return null;
  const mapId = read?.undo.mapId ?? event.mapId ?? table.currentMapId;
  // The target of the action this answers to, undone with it.
  const about = moment.on === 'kill' ? other?.tokenId : tokenId;

  return inMapLock(mapId, async (tx) => {
    let cause: ActionCard | null = null;
    if (causeId) {
      await tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${causeId} FOR UPDATE`;
      cause = cardOf((await tx.message.findUnique({ where: { id: causeId }, select: { metadata: true } }))?.metadata ?? null);
      if (!cause || cause.trigger || cause.undoneAt || cause.targets.find((t) => t.tokenId === about)?.undoneAt) return null;
    }
    const scene = await openScene(tx, table, mapId, { characterId, tokenId, otherTokenId: other?.tokenId });
    if (!scene) return null;
    const found = triggeredBy(scene.wearer.sheet.active ?? [], moment, scene.ctx);
    const marks = turnMarks(campaignId, scene.wearer.token.id);
    const ask = found.ask.filter((a) => !marks.includes(effectKey(a.source)));
    if (found.now.length === 0 && ask.length === 0) return null;

    const secret = (a: { effect: CardPrompt['effect'] }) => tellsTooMuch(scene, a.effect, moment.on, cause);
    const cards = [
      ...cardsOf(scene, found.now.filter((a) => !secret(a))).map((effects) => ({ effects, hidden: false })),
      ...[found.now.filter(secret)].filter((effects) => effects.length > 0).map((effects) => ({ effects, hidden: true })),
    ].map(({ effects, hidden }) => ({ hidden, card: buildTriggerCard(scene, effects, moment.on, rng).card }));
    await writeTokens(tx, mapId, scene.edits);
    const written = await writeSheets(tx, scene.held);
    const posted: Posted[] = [];
    for (const { card, hidden } of cards) posted.push(await postCard(tx, scene, card, hidden));

    const placed = scene.wearer.onMap ? scene.wearer.token.id : undefined;
    const prompts = promptsFor(
      ask,
      { characterId, ...(placed ? { tokenId: placed } : {}), ...(other ? { otherTokenId: other.tokenId } : {}), ...(about ? { about } : {}), controllerUserIds: wearersPlayers(scene), ...otherUnsentTo(scene) },
      moment.on,
      secret,
    );
    if (cause) {
      const links = posted.map(({ messageId }) => ({ messageId, ...(about ? { about } : {}) }));
      const next: ActionCard = {
        ...cause,
        ...(links.length > 0 ? { triggered: [...(cause.triggered ?? []), ...links] } : {}),
        ...(prompts.length > 0 ? { prompts: [...(cause.prompts ?? []), ...prompts] } : {}),
      };
      await tx.message.update({ where: { id: causeId! }, data: { metadata: toJson(next) } });
    } else if (prompts.length > 0) {
      posted.push(await postCard(tx, scene, { ...askingCard(scene, ASKED_AT[moment.on]), prompts }, !prompts.some(playerReads)));
    }
    return { posted, ...(cause && prompts.length > 0 ? { before: cause } : {}), after: afterCommit(written, scene.held, scene.edits.changedTokenIds, mapId, scene.edits.elsewhere) };
  });
}

/**
 * Fires what the characters' items do at these events. `cause` is the message
 * of the action behind them, when there is one. Never fails its caller: what
 * goes wrong with one event is logged, and the next still fires.
 */
export async function runTriggers(campaignId: string, events: TriggerEvent[], cause: { messageId?: string }, rng: Rng = defaultRng): Promise<void> {
  if (events.length === 0) return;
  try {
    const due = await answered(campaignId, events);
    if (due.length === 0) return;
    const table = await tableOf(campaignId);
    for (const event of due) {
      try {
        const fired = await fire(table, event, cause.messageId, rng);
        if (!fired) continue;
        // Nobody asked for it: every page reads the change, its player's own too.
        await announce(campaignId, { role: 'GM', userId: '' }, fired.after);
        await bestEffort('Telling of an item that fired', async () => {
          const io = getSocketInstance();
          for (const { messageId } of fired.posted) await announceMessage(io, campaignId, messageId);
          if (fired.before && cause.messageId) await announceUpdate(io, campaignId, cause.messageId, fired.before);
        });
      } catch (err) {
        logger.error('An item effect that fires by itself failed; what caused it stands', { err, campaignId, characterId: event.characterId, on: event.moment.on });
      }
    }
  } catch (err) {
    logger.error('Item effects that fire by themselves failed; what caused them stands', { err, campaignId });
  }
}

type TurnOf = Pick<HeldCombatState, 'active' | 'round' | 'currentTokenId' | 'combatants'>;

/**
 * Ends the spells whose time is up at the start of a turn, and fires what answers to it, when `after` is on another turn
 * than `before`: once a round for each character, however the order changed
 * since. Never fails its caller.
 */
export async function turnStarted(campaignId: string, before: TurnOf, after: TurnOf, rng: Rng = defaultRng): Promise<void> {
  if (!after.active || after.currentTokenId === null) return;
  if (before.active && before.round === after.round && before.currentTokenId === after.currentTokenId) return;
  const current = after.combatants.find((c) => c.tokenId === after.currentTokenId);
  if (!current) return;
  try {
    // The token as it is now: it may have been given a character since it joined.
    const map = await prisma.map.findFirst({ where: { id: current.mapId, campaignId }, select: { tokens: true } });
    const characterId = map ? readTokens(map.tokens).find((t) => t?.id === current.tokenId)?.characterId : undefined;
    if (!characterId) return;
    await endSpellsOfTurn(campaignId, characterId, after.round);
    const event: TriggerEvent = { characterId, tokenId: current.tokenId, mapId: current.mapId, moment: { on: 'turnStart' } };
    if ((await answered(campaignId, [event])).length === 0 || !claimTurnStart(campaignId, after.round, characterId)) return;
    await runTriggers(campaignId, [event], {}, rng);
  } catch (err) {
    logger.error('Item effects of the start of a turn failed; the turn stands', { err, campaignId });
  }
}
