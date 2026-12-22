/**
 * The questions a card holds: one for each item effect that fired and costs a
 * use. Nothing is spent until the GM or who controls the character says yes,
 * and the yes is checked again under the card's lock: the item still worn,
 * attuned when the library asks, a use left, the character and the other
 * creature on the map, the action not undone. Otherwise the question closes
 * with the reason and nothing is spent. A yes happens on a card of its own.
 */

import { randomUUID } from 'crypto';
import type { ActionCard, CardPrompt, PromptClosed, PromptReason, Viewer } from '../../rules/actions/actionCard';
import { promptReason } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import { effectKey } from '../../rules/effects/collect';
import { strikesBack, type Moment } from '../../rules/effects/triggers';
import type { ActiveEffect } from '../../rules/effects/types';
import { toJson } from '../../utils/prisma-json';
import { getState } from '../../websocket/initiativeState';
import { NOT_FOUND, NOT_YOUR_TOKEN, afterCommit, announce, defaultRng, refuse, withCardLocked, writeSheets, writeTokens, type Refusal } from './common';
import { markOncePerTurn, turnMarks } from './economy';
import { buildTriggerCard, openScene, postCard, tableOf, tellsTooMuch, wearersPlayers, type Posted, type Scene } from './triggerCard';

export const ALREADY_ANSWERED = 'Essa pergunta já foi respondida.';

/** A question about each of these effects. */
export function promptsFor(
  effects: ActiveEffect[],
  who: { characterId: string; tokenId?: string; otherTokenId?: string; about?: string; controllerUserIds: string[]; otherUnsentTo?: string[] },
  on: Moment['on'],
  secret: (effect: ActiveEffect) => boolean = () => false,
): CardPrompt[] {
  const { characterId, ...asked } = who;
  return effects.map((a) => ({
    id: randomUUID(),
    characterId,
    itemName: a.source.itemName,
    effect: a.effect,
    status: 'open' as const,
    asked: { source: a.source, on, ...asked, ...(secret(a) ? { gmOnly: true as const } : {}) },
  }));
}

/** Whether some player is sent this question. */
export const playerReads = ({ asked }: CardPrompt): boolean => !asked.gmOnly && asked.controllerUserIds.length > 0;

/** The card with its open questions closed, or those `which` picks. */
export function withPromptsClosed(card: ActionCard, reason: PromptClosed, which: (prompt: CardPrompt) => boolean = () => true): ActionCard {
  if (!card.prompts?.some((p) => p.status === 'open' && which(p))) return card;
  return { ...card, prompts: card.prompts.map((p) => (p.status === 'open' && which(p) ? { ...p, status: 'closed' as const, reason } : p)) };
}

/** The effect asked about as it is now, or why it can no longer be used. */
function stillUsable({ asked, effect }: CardPrompt, scene: Scene): ActiveEffect | PromptClosed {
  // The library's own words now: one changed into something else is not what was asked about.
  const now = scene.wearer.sheet.active?.find((a) => effectKey(a.source) === effectKey(asked.source));
  if (!now || now.effect.when.on !== asked.on || now.effect.do.do !== effect.do.do) return 'item';
  if (now.usesLeft === 0) return 'charges';
  if (now.effect.limit.kind === 'oncePerTurn' && turnMarks(scene.table.campaignId, scene.wearer.token.id).includes(effectKey(asked.source))) return 'once-per-turn';
  return strikesBack(now.effect.do) && !scene.other ? 'target' : now;
}

/** `reason` is as the requester may read it; `before` is the card as it was. */
export type AnswerOutcome =
  | { ok: true; status: CardPrompt['status']; reason?: PromptReason; card: ActionCard; before: ActionCard; posted?: Posted }
  | Refusal;

/** Answers a question: `use` false closes it, true uses the effect if it still can be. */
export async function answerPrompt(
  campaignId: string,
  requester: Viewer,
  { messageId, promptId, use }: { messageId: string; promptId: string; use: boolean },
  rng: Rng = defaultRng,
): Promise<AnswerOutcome> {
  if (requester.role === 'SPECTATOR') return refuse(NOT_YOUR_TOKEN);
  const table = await tableOf(campaignId);
  // The once-a-turn mark it made, taken back if storing it fails.
  let marked: NonNullable<ActionCard['undo']['onceMarks']> | undefined;
  const outcome = await withCardLocked(campaignId, messageId, async (tx, card) => {
    const before = structuredClone(card);
    const prompt = card.prompts?.find((p) => p.id === promptId);
    const isGm = requester.role === 'GM';
    // A player is told the same whether or not there is a question they may not read.
    if (!isGm && (!prompt || prompt.asked.gmOnly || !prompt.asked.controllerUserIds.includes(requester.userId))) return refuse(NOT_YOUR_TOKEN);
    if (!prompt) return refuse(NOT_FOUND);
    if (prompt.status === 'closed') return { ok: true as const, prompt, card, before };
    if (prompt.status !== 'open') return refuse(ALREADY_ANSWERED);

    const { asked } = prompt;
    const store = async (change: Partial<CardPrompt>, triggered?: ActionCard['triggered']) => {
      Object.assign(prompt, change);
      const next = triggered ? { ...card, triggered } : card;
      await tx.message.update({ where: { id: messageId }, data: { metadata: toJson(next) } });
      return { ok: true as const, prompt, card: next, before };
    };
    const scene = await openScene(tx, table, card.undo.mapId, { characterId: prompt.characterId, tokenId: asked.tokenId, otherTokenId: asked.otherTokenId });
    // Who controlled the character when it was asked, and still does.
    if (!isGm && scene && !wearersPlayers(scene).includes(requester.userId)) return refuse(NOT_YOUR_TOKEN);
    if (!use) return store({ status: 'declined' });
    if (!scene) return store({ status: 'closed', reason: 'gone' });
    const effect = stillUsable(prompt, scene);
    if (typeof effect === 'string') return store({ status: 'closed', reason: effect });

    const secret = asked.gmOnly === true || tellsTooMuch(scene, effect.effect, asked.on, card);
    const { card: fired, onceKeys } = buildTriggerCard(scene, [effect], asked.on, rng);
    const { round, currentTokenId } = getState(campaignId);
    if (onceKeys.length > 0) {
      marked = fired.undo.onceMarks = { campaignId, tokenId: scene.wearer.token.id, keys: onceKeys, round, currentTokenId };
      await markOncePerTurn(campaignId, marked.tokenId, onceKeys, marked);
    }
    await writeTokens(tx, scene.mapId, scene.edits);
    const written = await writeSheets(tx, scene.held);
    const posted = await postCard(tx, scene, fired, secret);
    const link = { messageId: posted.messageId, ...(asked.about ? { about: asked.about } : {}) };
    const stored = await store({ status: 'used' }, [...(card.triggered ?? []), link]);
    return { ...stored, posted, after: afterCommit(written, scene.held, scene.edits.changedTokenIds, scene.mapId, scene.edits.elsewhere) };
  }).catch(async (error: unknown) => {
    if (marked) await markOncePerTurn(campaignId, marked.tokenId, marked.keys, marked, false);
    throw error;
  });

  if (!outcome.ok) return outcome;
  const { prompt, card, before } = outcome;
  const reason = promptReason(prompt, requester);
  const done = { ok: true as const, status: prompt.status, ...(reason ? { reason } : {}), card, before };
  if (!('after' in outcome)) return done;
  await announce(campaignId, requester, outcome.after);
  return { ...done, posted: outcome.posted };
}
