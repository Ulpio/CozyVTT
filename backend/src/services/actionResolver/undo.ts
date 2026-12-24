/**
 * The GM takes an action back: the whole card, or one target of it.
 *
 * Hit points come back target by target, each only while they are still what
 * the action left (otherwise that target is left and marked, and the undo is
 * "partial"); a pending save is cancelled, and a condition an item put on it
 * is taken off, on whichever map its token is now (a token deleted since makes
 * the undo partial). The slot, the concentration, a monster's spent recharge, a
 * class feature's uses and state, an item effect's uses, the consumable used up
 * and the hit points an item gave the actor come back with the whole card, and
 * what it spent of the actor's turn (and an extra action it gave, and a once-a-turn mark it made)
 * while that turn is still going. A target undone on its own is skipped by the later undo of
 * the whole card, so nothing is given back twice.
 *
 * What items did by themselves at the action (triggered.ts) is on cards of their
 * own, undone with it, or with the target they answer to, before anything else;
 * and the questions still open close.
 */

import type { Prisma } from '@prisma/client';
import type { ActionCard, Viewer } from '../../rules/actions/actionCard';
import { usesHeld } from '../../rules/effects/recharge';
import { toJson } from '../../utils/prisma-json';
import {
  ALREADY_UNDONE,
  GM_ONLY,
  INVALID_TARGET,
  afterCommit,
  announce,
  cardOf,
  mapTokensTx,
  refuse,
  restoreHitPoints,
  sameJson,
  setCondition,
  ownDamageTaken,
  withCardLocked,
  writeSheets,
  writeTokens,
  type HeldSheet,
  type Sheet,
  type TokenEdits,
} from './common';
import { takeBackSpell } from './activeSpells';
import { restoreAmmunition, restoreRations, restoreRecovery } from './ammunition';
import { restoreConcentration, standingConcentration } from './concentration';
import { giveBack, markOncePerTurn } from './economy';
import { takeOffConditions } from './itemConditions';
import { carriedLibrary, giveBackEffect, holdSheetsWithItems } from './itemEffects';
import { changeUses } from './features';
import { withPromptsClosed } from './prompts';
import { restoreConsumed } from './useItem';
import { atZero, restoreStates, setActiveState } from './statesAtZero';
import { forgetSpent, takeBackRest, type RestedSheet, type SpentCounts } from './restUndo';

/** `triggered`: the cards of items that had fired at what is undone, undone with it. */
type UndoOutcome = { ok: true; card: ActionCard; partial: boolean; triggered?: { messageId: string; card: ActionCard }[] } | { ok: false; error: string };

/** Gives a monster's spent recharge back to its token. */
function restoreRecharge(card: ActionCard, edits: TokenEdits): void {
  const spent = card.undo.recharge;
  if (!spent || spent.mapId !== card.undo.mapId) return;
  const index = edits.tokens.findIndex((t) => t?.id === spent.tokenId);
  const list = index >= 0 ? edits.tokens[index].rechargeSpent : undefined;
  if (!list?.includes(spent.optionId)) return;
  edits.tokens[index] = { ...edits.tokens[index], rechargeSpent: list.filter((id) => id !== spent.optionId) };
  edits.changed = true;
  if (!edits.changedTokenIds.includes(spent.tokenId)) edits.changedTokenIds.push(spent.tokenId);
}

/** The characters whose sheets undoing a card may change. */
function charactersOf({ undo }: ActionCard): (string | undefined)[] {
  return [
    ...undo.hp.map((h) => h.characterId),
    undo.slot?.characterId,
    undo.concentration?.characterId,
    undo.spell?.characterId,
    ...(undo.concentrationEnded ?? []).map((c) => c.characterId),
    ...(undo.statesEnded ?? []).map((s) => s.characterId),
    ...(undo.uses ?? []).map((u) => u.characterId),
    ...(undo.effectUses ?? []).map((u) => u.characterId),
    ...(undo.consumed ?? []).map((c) => c.characterId),
    undo.state?.characterId,
    ...(undo.sheets ?? []).map((s) => s.characterId),
    undo.ammo?.characterId,
    undo.ammoRecovered?.characterId,
    ...(undo.rations ?? []).map((r) => r.characterId),
  ];
}

/** Locks and holds what undoing these cards may change, every sheet at once and in one order. */
async function holdFor(tx: Prisma.TransactionClient, mapId: string | undefined, characterIds: (string | undefined)[]) {
  const held = await holdSheetsWithItems(tx, characterIds.filter((id): id is string => !!id));
  return { held, edits: await mapTokensTx(tx, mapId) };
}

interface StoredCard {
  messageId: string;
  card: ActionCard;
}

/**
 * The cards of items that fired at what is being undone and still stand, the
 * latest first, their rows locked; and whether one undone before left something.
 */
async function triggeredCards(tx: Prisma.TransactionClient, campaignId: string, links: NonNullable<ActionCard['triggered']>): Promise<{ standing: StoredCard[]; left: boolean }> {
  const standing: StoredCard[] = [];
  let left = false;
  for (const { messageId } of [...links].reverse()) {
    await tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${messageId} FOR UPDATE`;
    const row = await tx.message.findFirst({ where: { id: messageId, campaignId }, select: { metadata: true } });
    const card = row ? cardOf(row.metadata) : null;
    if (card && !card.undoneAt) standing.push({ messageId, card });
    else if (card?.undoPartial) left = true;
  }
  return { standing, left };
}

interface LaterRest extends StoredCard {
  createdAt: Date;
}

/**
 * The rests not undone that came after the first of these cards, oldest first,
 * their rows locked: what a card spent and one of them gave back comes off it
 * (forgetSpent). None when the cards spent nothing a rest gives back.
 */
async function laterRests(tx: Prisma.TransactionClient, campaignId: string, cards: StoredCard[]): Promise<LaterRest[]> {
  const spenders = cards.filter(({ card: { undo } }) => undo.slot || undo.uses?.length || undo.effectUses?.length);
  if (spenders.length === 0) return [];
  const { _min: { createdAt: since } } = await tx.message.aggregate({ where: { id: { in: spenders.map((c) => c.messageId) } }, _min: { createdAt: true } });
  if (!since) return [];
  const rests: LaterRest[] = [];
  const found = await tx.message.findMany({
    where: { campaignId, type: 'CHARACTER_ACTION', createdAt: { gt: since }, OR: ['Descanso curto', 'Descanso longo'].map((name) => ({ metadata: { path: ['actionName'], equals: name } })) },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  for (const { id } of found) {
    await tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.message.findUnique({ where: { id }, select: { metadata: true, createdAt: true } });
    const card = row ? cardOf(row.metadata) : null;
    if (row && card?.rest && !card.undoneAt) rests.push({ messageId: id, card, createdAt: row.createdAt });
  }
  return rests;
}

/** The card with the undo noted as partial, by what it left itself or what the items that fired at it left. */
function withPartial(card: ActionCard, own: boolean, byItems: boolean): ActionCard {
  const { undoPartialByItems: before, ...rest } = card;
  // What an earlier undo of one of its targets left is still left.
  const ownLeft = own || (card.undoPartial === true && before !== true);
  if (ownLeft) return { ...rest, undoPartial: true };
  return byItems || before ? { ...rest, undoPartial: true, undoPartialByItems: true } : rest;
}

/** Takes back all a card did on the sheets and tokens held, and returns the card as undone. */
async function takeBack(
  tx: Prisma.TransactionClient,
  campaignId: string,
  { messageId, card }: StoredCard,
  held: Map<string, HeldSheet>,
  edits: TokenEdits,
  rests: LaterRest[],
): Promise<{ messageId: string; card: ActionCard; partial: boolean }> {
  const { undo } = card;
  const { createdAt } = await tx.message.findUniqueOrThrow({ where: { id: messageId }, select: { createdAt: true } });
  const after = rests.filter((r) => r.createdAt > createdAt).map((r) => (r.card.undo.sheets ?? []) as RestedSheet[]);
  /** How much of what the card spent is still spent. */
  const stillSpent = (characterId: string, counts: SpentCounts, key: string, amount: number) => forgetSpent(after, characterId, counts, key, amount);
  // A target the GM already undid on its own is not given back again.
  const alreadyUndone = new Set(card.targets.filter((t) => t.undoneAt).map((t) => t.tokenId));
  const entries = undo.hp.filter((h) => !alreadyUndone.has(h.tokenId));

  // Latest first, so a target changed twice by this card unwinds in order.
  const left = new Set<string>();
  for (const h of [...entries].reverse()) if (!restoreHitPoints(h, held, edits)) left.add(h.tokenId);

  // What its damage ended comes back before what the action itself took up is dropped.
  await restoreConcentration(tx, campaignId, undo, held, edits, (tokenId) => !alreadyUndone.has(tokenId));
  await restoreStates(tx, campaignId, undo, held, edits, (tokenId) => !alreadyUndone.has(tokenId));

  if (undo.slot) {
    const sheet = held.get(undo.slot.characterId);
    const slots = sheet?.data.spellcasting?.slots as Record<string, { total: number; expended: number }> | undefined;
    const slot = slots?.[String(undo.slot.level)];
    if (sheet && slots && slot && stillSpent(undo.slot.characterId, (parts) => parts.spellcasting?.slots?.[String(undo.slot!.level)], 'expended', 1) > 0) {
      slots[String(undo.slot.level)] = { ...slot, expended: Math.max(0, (slot.expended ?? 0) - 1) };
      sheet.changed = true;
    }
  }
  if (undo.concentration) {
    const sheet = held.get(undo.concentration.characterId);
    // Only the concentration this action took up is taken back; a newer one stays. What it replaced
    // comes back unless the cast behind that was undone in the meantime.
    if (sheet && sameJson(sheet.data.concentratingOn ?? null, undo.concentration.after ?? null)) {
      const { characterId, before } = undo.concentration;
      sheet.data.concentratingOn = (await standingConcentration(tx, characterId, campaignId, before, createdAt)) as Sheet['concentratingOn'];
      sheet.changed = true;
    }
  }
  await takeBackSpell(tx, campaignId, undo, held);
  restoreRecharge(card, edits);
  for (const use of undo.uses ?? []) {
    const sheet = held.get(use.characterId);
    if (sheet) changeUses(sheet, use.key, -stillSpent(use.characterId, (parts) => parts.featureUses, use.key, use.amount));
  }
  restoreState(card, held, edits);
  for (const tokenId of await takeOffConditions(tx, campaignId, undo, edits, (id) => !alreadyUndone.has(id))) left.add(tokenId);
  // Before the uses, which are counted on the entry.
  const renamed = restoreConsumed(undo, held);
  for (const use of undo.effectUses ?? []) {
    const amount = stillSpent(use.characterId, (parts) => parts.itemUses?.[use.itemId], use.effectId, use.amount);
    if (amount > 0) giveBackEffect(held.get(use.characterId), { ...use, amount, itemId: renamed.get(use.itemId) ?? use.itemId });
  }
  const restLeft = await restoreRest(tx, campaignId, card, held, edits);
  restoreAmmunition(undo, held);
  restoreRecovery(undo, held);
  restoreRations(undo, held);

  const now = new Date().toISOString();
  // Every target still standing is undone with the card: a pending save is cancelled.
  const targets = card.targets.map((t) => {
    if (t.undoneAt) return t;
    const next = { ...t, undoneAt: now };
    if (left.has(t.tokenId)) next.undoSkipped = true;
    return next;
  });
  const updated: ActionCard = { ...withPromptsClosed(card, 'undone'), targets, undoneAt: now };
  const partial = left.size > 0 || restLeft;
  if (partial) updated.undoPartial = true;
  return { messageId, card: updated, partial };
}

/**
 * Gives back what an undone card spent of a turn, while that turn is still
 * going: its action, and the once-a-turn marks it made.
 */
async function giveTurnBack({ undo }: ActionCard): Promise<void> {
  const { economy, onceMarks } = undo;
  if (onceMarks) await markOncePerTurn(onceMarks.campaignId, onceMarks.tokenId, onceMarks.keys, onceMarks, false);
  if (!economy) return;
  await giveBack(economy, { extraAction: undo.extraAction === true });
  // A once-a-turn mark its hit made is taken back too, only in that same turn.
  const once = economy.oncePerTurn;
  if (once) await markOncePerTurn(economy.campaignId, economy.tokenId, once.keys, { round: economy.round, currentTokenId: once.currentTokenId }, false);
}

/**
 * The GM takes an action back: hit points that nothing changed since, and the
 * slot, concentration and recharge always. What items did at it is undone first,
 * and the questions still open on it close.
 */
export async function undoAction(campaignId: string, requester: Viewer, messageId: string): Promise<UndoOutcome> {
  if (requester.role !== 'GM') return refuse(GM_ONLY);
  const outcome = await withCardLocked(campaignId, messageId, async (tx, card) => {
    if (card.undoneAt) return refuse(ALREADY_UNDONE);
    const { mapId } = card.undo;
    const fired = await triggeredCards(tx, campaignId, card.triggered ?? []);
    const cards = [...fired.standing, { messageId, card }];
    const rests = await laterRests(tx, campaignId, cards);
    const { held, edits } = await holdFor(tx, mapId, cards.flatMap((c) => charactersOf(c.card)));
    const undone: Awaited<ReturnType<typeof takeBack>>[] = [];
    for (const each of cards) undone.push(await takeBack(tx, campaignId, each, held, edits, rests));
    const itself = undone[undone.length - 1];
    itself.card = withPartial(itself.card, itself.partial, fired.left || undone.some((u) => u !== itself && u.partial));
    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    for (const { messageId: id, card: updated } of [...rests, ...undone]) await tx.message.update({ where: { id }, data: { metadata: toJson(updated) } });
    return { ok: true as const, undone, after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
  });

  if (!outcome.ok) return outcome;
  const { undone } = outcome;
  for (const { card } of undone) await giveTurnBack(card);
  await announce(campaignId, requester, outcome.after);
  const { card } = undone[undone.length - 1];
  return { ok: true, card, partial: card.undoPartial === true, ...triggeredOf(undone.slice(0, -1)) };
}

/** The undone cards of items, for the table to be told. */
const triggeredOf = (undone: StoredCard[]): Pick<Extract<UndoOutcome, { ok: true }>, 'triggered'> =>
  (undone.length > 0 ? { triggered: undone.map(({ messageId, card }) => ({ messageId, card })) } : {});

/** Puts a state a class feature started (or ended) back as it was, with the condition on its token. */
function restoreState(card: ActionCard, held: Map<string, HeldSheet>, edits: TokenEdits): void {
  const state = card.undo.state;
  if (!state) return;
  const sheet = held.get(state.characterId);
  // A state that ends at 0 hit points does not come back to a character there.
  if (!state.started && state.endsAtZeroHp && sheet && atZero(sheet)) return;
  if (sheet) setActiveState(sheet, state.featureId, !state.started);
  if (state.mapId === card.undo.mapId) setCondition(edits, state.tokenId, state.stateName, !state.started);
}

/**
 * Takes back what a rest gave, and puts back the state conditions it took off
 * the tokens. Hit points changed since the rest are left, as an action's are,
 * and slots, uses and hit dice spent since stay spent, while what an action
 * undone since had spent is not spent again (forgetSpent); returns whether any of
 * them had changed. A card from before the rest kept what it left (`after`)
 * puts the parts back as they were.
 */
async function restoreRest(tx: Prisma.TransactionClient, campaignId: string, card: ActionCard, held: Map<string, HeldSheet>, edits: TokenEdits): Promise<boolean> {
  let left = false;
  for (const { characterId, before, hpAfter, after, usesMax } of card.undo.sheets ?? []) {
    const sheet = held.get(characterId);
    if (!sheet) continue;
    for (const [key, value] of Object.entries(before)) {
      if (key === 'hp' && hpAfter) {
        const { current, temporary } = value as { current: number; temporary?: number };
        const back = { tokenId: '', characterId, before: { current, temp: temporary ?? 0 }, after: hpAfter, deathSaves: before.deathSaves };
        if (!restoreHitPoints(back, held, edits)) left = true;
        continue;
      }
      if (after) continue;
      if (key === 'spellcasting') {
        const slots = (value as { slots?: unknown }).slots;
        sheet.data.spellcasting = { ...sheet.data.spellcasting, slots } as Sheet['spellcasting'];
      } else {
        (sheet.data as Record<string, unknown>)[key] = structuredClone(value);
      }
      if (key === 'hp') sheet.hpChanged = true;
    }
    // An item's uses go back up to what it holds now: the GM may have changed it since the rest.
    const holds = before.itemUses ? usesHeld(Array.isArray(sheet.data.inventory) ? sheet.data.inventory : [], await carriedLibrary(campaignId, sheet.data, tx)) : {};
    if (after && takeBackRest(sheet.data, before, after, { ...usesMax, ...holds })) left = true;
    sheet.changed = true;
  }
  for (const { tokenId, name } of card.undo.conditions ?? []) setCondition(edits, tokenId, name, true);
  return left;
}

/** The change of the actor's own hit points a draining touch recorded, when the actor is not a target of the card too. */
function drainedHealing(card: ActionCard): ActionCard['undo']['hp'][number] | undefined {
  if (card.selfHealing === undefined || card.targets.some((t) => t.tokenId === card.actor.tokenId)) return undefined;
  return card.undo.hp.find((h) => h.tokenId === card.actor.tokenId);
}

/**
 * Takes back what a draining touch healed its caster by the damage of one
 * target: down to half of what the targets still standing took. The record
 * keeps what is left of the healing, for the undo of the rest. Returns false
 * when the caster's hit points have changed since, and are left.
 */
function takeBackDrain(card: ActionCard, targetTokenId: string, healed: ActionCard['undo']['hp'][number], held: Map<string, HeldSheet>, edits: TokenEdits): boolean {
  const target = card.targets.find((t) => t.tokenId === targetTokenId);
  if (!target?.damage?.length) return true;
  const standing = card.targets.filter((t) => t.tokenId !== targetTokenId && !t.undoneAt);
  const dealt = standing.reduce((sum, t) => sum + ownDamageTaken(t.damage), 0);
  // What the actor's items healed it goes back with the whole card, as their uses do.
  const byItems = (card.itemHealing ?? []).reduce((sum, h) => sum + (h.temporary ? 0 : h.gained), 0);
  const left = Math.min(healed.after.current, healed.before.current + Math.floor(dealt / 2) + byItems);
  if (!restoreHitPoints({ ...healed, before: { current: left, temp: healed.after.temp } }, held, edits)) return false;
  if (left > healed.before.current || healed.after.temp !== healed.before.temp) healed.after = { ...healed.after, current: left };
  else card.undo.hp = card.undo.hp.filter((h) => h !== healed);
  return true;
}

/**
 * The GM takes back what an action did to one target: its hit points when
 * nothing changed them since (else it is left, and the undo is partial), with
 * the healing its damage gave the caster of a draining touch, or its pending
 * save, which nobody is then asked to roll.
 */
export async function undoTarget(
  campaignId: string,
  requester: Viewer,
  input: { messageId: string; targetTokenId: string },
): Promise<UndoOutcome> {
  if (requester.role !== 'GM') return refuse(GM_ONLY);
  const { messageId, targetTokenId } = input;
  const outcome = await withCardLocked(campaignId, messageId, async (tx, card) => {
    if (card.undoneAt) return refuse(ALREADY_UNDONE);
    const target = card.targets.find((t) => t.tokenId === targetTokenId);
    if (!target) return refuse(INVALID_TARGET);
    if (target.undoneAt) return refuse(ALREADY_UNDONE);
    const entries = card.undo.hp.filter((h) => h.tokenId === targetTokenId);
    const ended = (card.undo.concentrationEnded ?? []).filter((c) => c.tokenId === targetTokenId);
    const healed = drainedHealing(card);
    // What items did at what happened to this target goes first, as with the whole card.
    const fired = await triggeredCards(tx, campaignId, (card.triggered ?? []).filter((t) => t.about === targetTokenId));
    const rests = await laterRests(tx, campaignId, fired.standing);
    const { held, edits } = await holdFor(tx, card.undo.mapId, [
      ...[...entries, ...ended, ...(card.undo.statesEnded ?? []).filter((s) => s.tokenId === targetTokenId), ...(healed ? [healed] : [])].map((h) => h.characterId),
      ...fired.standing.flatMap((f) => charactersOf(f.card)),
    ]);
    const undone: Awaited<ReturnType<typeof takeBack>>[] = [];
    for (const each of fired.standing) undone.push(await takeBack(tx, campaignId, each, held, edits, rests));
    let partial = false;
    for (const h of [...entries].reverse()) if (!restoreHitPoints(h, held, edits)) partial = true;
    if ((await takeOffConditions(tx, campaignId, card.undo, edits, (tokenId) => tokenId === targetTokenId)).length > 0) partial = true;
    const skipped = partial;
    if (healed && !takeBackDrain(card, targetTokenId, healed, held, edits)) partial = true;
    await restoreConcentration(tx, campaignId, card.undo, held, edits, (tokenId) => tokenId === targetTokenId);
    await restoreStates(tx, campaignId, card.undo, held, edits, (tokenId) => tokenId === targetTokenId);

    await writeTokens(tx, card.undo.mapId, edits);
    const written = await writeSheets(tx, held);
    target.undoneAt = new Date().toISOString();
    if (skipped) target.undoSkipped = true;
    const byItems = fired.left || undone.some((u) => u.partial);
    const updated = withPartial(withPromptsClosed(card, 'undone', (p) => p.asked.about === targetTokenId), partial, byItems);
    for (const u of [...rests, ...undone, { messageId, card: updated }]) await tx.message.update({ where: { id: u.messageId }, data: { metadata: toJson(u.card) } });
    return { ok: true as const, card: updated, undone, partial: partial || byItems, after: afterCommit(written, held, edits.changedTokenIds, card.undo.mapId, edits.elsewhere) };
  });

  if (!outcome.ok) return outcome;
  for (const { card } of outcome.undone) await giveTurnBack(card);
  await announce(campaignId, requester, outcome.after);
  return { ok: true, card: outcome.card, partial: outcome.partial, ...triggeredOf(outcome.undone) };
}
