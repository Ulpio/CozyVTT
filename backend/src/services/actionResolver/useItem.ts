/**
 * Using a library item from the action list: the use effects the item has
 * under one cost happen together, on one card. Damage and conditions go to a
 * creature in sight within the item's reach, healing to the user or a creature
 * it touches (to the user when the same use hurts someone), a note to nobody.
 *
 * An effect with no uses left, or whose conditions do not hold, does nothing,
 * spends nothing and is named on the card. Beside a masked target, one that asks
 * about it spends its use either way and leaves no line of its own on the
 * players' card: the uses left, or a line more or less, would tell the answer.
 * A consumable is used up one at a time. All of it is read again on the locked
 * sheet and recorded on the card's undo record.
 */

import { prisma } from '../../config/database';
import type { UndoRecord, Viewer, ActionCard, ActionCardTarget, KeptLine } from '../../rules/actions/actionCard';
import type { ResolvedActionSpec } from '../../rules/actions/catalogue';
import { tokenDistanceFeet } from '../../rules/actions/distance';
import type { Rng } from '../../rules/actions/types';
import { tellsOfTarget } from '../../rules/effects/aboutTarget';
import { effectKey } from '../../rules/effects/collect';
import { conditionsHold } from '../../rules/effects/conditions';
import { itemUseOptions, type ItemUseOption } from '../../rules/effects/itemActions';
import type { ActiveEffect, MomentContext, Sourced } from '../../rules/effects/types';
import type { Item } from '../../utils/inventory';
import type { EffectAction } from '../../utils/itemEffects';
import { withMapsLocked } from '../../utils/mapTokens';
import { readTokens, toJson } from '../../utils/prisma-json';
import { getSpiritVisibility, tokensSentTo } from '../../utils/spirit-layer';
import { REFUSAL_MESSAGES } from '../../utils/turnEconomy';
import type { Token } from '../../websocket/shared';
import type { ActionRequest, ResolveOutcome } from '../actionResolver';
import { freshId } from './ammunition';
import { markUsed, type Marked } from './attackItems';
import {
  CANNOT_RESOLVE,
  INVALID_TARGET,
  NOT_YOUR_TOKEN,
  NO_USES,
  OUT_OF_RANGE,
  actingPlayer,
  controllersOf,
  afterCommit,
  announce,
  boundCharacterTx,
  cardOf,
  changeHitPoints,
  UNNAMED_ITEM,
  chatAction,
  chatName,
  unnamedFor,
  footprint,
  markSeenBy,
  maskFor,
  newEntry,
  onlookersIn,
  raiseTemporaryHitPoints,
  refuse,
  rolesIn,
  takeDamage,
  tokenEdits,
  writeSheets,
  writeTokens,
  type Actor,
  type DealtBy,
  type HeldSheet,
  type TokenEdits,
} from './common';
import { attacksPerActionFor, checkAndSpend, giveBack, markOncePerTurn, turnMarks, type EconomyUndo } from './economy';
import { requestedIds } from './features';
import { carriedLibrary, factsOf, holdSheetsWithItems } from './itemEffects';
import { ItemUse, itemDamage, rollHealing } from './itemUse';
import { settleItems } from './saves';
import { eventsOf } from './triggerEvents';

/** How far a touch reaches. */
const TOUCH_FEET = 5;

export const ITEM_NOT_WORN = 'Equipe o item antes de usar.';
export const ITEM_NOT_ATTUNED = 'Sintonize o item antes de usar.';
export const ITEM_USED_UP = 'Esse item acabou.';

/** Read at the refusal, not at load: common.ts and this file are in one import cycle, and its texts may not be there yet. */
export const whyNot = (reason: NonNullable<ItemUseOption['unavailable']>): string =>
  ({ charges: NO_USES, equip: ITEM_NOT_WORN, attune: ITEM_NOT_ATTUNED, quantity: ITEM_USED_UP })[reason];

/**
 * Whether an action no longer listed was of a consumable whose last one was used
 * up: its entry left the inventory with it, and only the card of that use still
 * tells what it was. One given away or taken off by hand did not run out.
 */
export async function usedUp(campaignId: string, { character, sheet }: Actor, actionId: string): Promise<boolean> {
  const entryId = /^item-(?:use|spell):(.+):[^:]+$/.exec(actionId)?.[1];
  if (!character || !entryId || (sheet?.inventory ?? []).some((i) => i.id === entryId)) return false;
  const last = await prisma.message.findFirst({
    where: { campaignId, metadata: { path: ['undo', 'consumed'], array_contains: [{ characterId: character.id, entryId }] } },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });
  const card = last ? cardOf(last.metadata) : null;
  const consumed = card?.undoneAt ? undefined : card?.undo.consumed?.find((c) => c.characterId === character.id && c.entryId === entryId);
  return consumed !== undefined && (consumed.entry.quantity ?? 1) <= 1;
}

/** Uses up one of a consumable, the entry leaving the inventory with the last. Run it once its effects' uses are spent. */
export function consumeOne(held: HeldSheet, entryId: string, undo: UndoRecord): void {
  const inventory = held.data.inventory ?? [];
  const entry = inventory.find((i) => i.id === entryId);
  if (!entry) return;
  const quantity = (entry.quantity ?? 1) - 1;
  undo.consumed = [...(undo.consumed ?? []), { characterId: held.character.id, entryId, entry: structuredClone(entry) as Item }];
  held.data.inventory = quantity > 0 ? inventory.map((i) => (i === entry ? { ...i, quantity } : i)) : inventory.filter((i) => i !== entry);
  held.changed = true;
}

/**
 * The GM's undo of a use: one goes back on its stack, or the entry comes back
 * when the stack is gone. An entry of its id that is no longer that library
 * item is left alone, and the one coming back takes a new id: returns those, by
 * the id each had.
 */
export function restoreConsumed(undo: UndoRecord, held: Map<string, HeldSheet>): Map<string, string> {
  const renamed = new Map<string, string>();
  for (const { characterId, entryId, entry } of undo.consumed ?? []) {
    const sheet = held.get(characterId);
    if (!sheet) continue;
    const inventory = sheet.data.inventory ?? [];
    const stack = inventory.find((i) => i.id === entryId && i.campaignItemId === entry.campaignItemId);
    if (stack) {
      sheet.data.inventory = inventory.map((i) => (i === stack ? { ...i, quantity: (i.quantity ?? 1) + 1 } : i));
    } else {
      const id = inventory.some((i) => i.id === entryId) ? freshId(inventory) : entryId;
      if (id !== entryId) renamed.set(entryId, id);
      sheet.data.inventory = [...inventory, { ...entry, id, quantity: 1 }] as typeof inventory;
    }
    sheet.changed = true;
  }
  return renamed;
}

/**
 * The lines of a masked target that only effects asking about it brought, or
 * would have: players are told of none of them.
 */
function linesKept(effects: ActiveEffect[], happening: ActiveEffect[]): KeptLine[] {
  const lineOf = ({ effect }: ActiveEffect): KeptLine | undefined =>
    (effect.do.do === 'extraDamage' ? 'damage' : effect.do.do !== 'heal' ? undefined : effect.do.temporary ? 'temporaryHealing' : 'healing');
  const open = new Set(happening.filter((a) => !tellsOfTarget(a.effect)).map(lineOf));
  const asking = new Set(effects.filter((a) => tellsOfTarget(a.effect)).map(lineOf));
  return (['damage', 'healing', 'temporaryHealing'] as const).filter((line) => asking.has(line) && !open.has(line));
}

/**
 * What an item's effects do: on `at` its damage and conditions when they are
 * `aimed` at it, the healing beside them being the user's own, else its healing;
 * and the notes. settleItems lands the conditions and gives the user's healing.
 */
export function applyItemEffects(
  items: ItemUse,
  effects: ActiveEffect[],
  at: { entry: ActionCardTarget; token: Token; sheet: HeldSheet | null } | undefined,
  aimed: boolean,
  by: DealtBy,
  edits: TokenEdits,
  rng: Rng,
): void {
  const { undo } = items;
  const of = <D extends EffectAction['do']>(kind: D): Sourced<Extract<EffectAction, { do: D }>>[] =>
    effects.flatMap(({ source, effect }) => (effect.do.do === kind ? [{ value: effect.do as Extract<EffectAction, { do: D }>, source }] : []));
  const heals = of('heal');
  if (at && aimed) {
    const { entry, token, sheet } = at;
    const parts = of('extraDamage').map((d) => itemDamage(d, items.named(d.source, entry), false, rng));
    if (parts.length > 0) entry.damage = parts;
    takeDamage(entry, token, sheet, parts, edits, undo, by);
    const conditions = of('applyCondition');
    // A masked target is asked for one save: that of a condition everyone reads, before one that asks about it.
    const secret = conditions.filter((c) => items.named(c.source, entry).gmOnly);
    items.condition([...conditions.filter((c) => !secret.includes(c)), ...secret], entry);
    items.heal(heals, entry, rng);
  } else if (at) {
    const { entry, token, sheet } = at;
    const rolled = heals.map(({ value }) => ({ temporary: value.temporary, amount: rollHealing(value.amount, rng) }));
    const healing = rolled.filter((h) => !h.temporary);
    if (healing.length > 0) entry.healing = healing.reduce((sum, h) => sum + h.amount, 0);
    changeHitPoints(entry, token, sheet, entry.healing ?? 0, edits, undo);
    const temporary = rolled.filter((h) => h.temporary);
    if (temporary.length > 0) {
      entry.temporaryHealing = Math.max(...temporary.map((h) => h.amount));
      raiseTemporaryHitPoints(entry, token, sheet, entry.temporaryHealing, edits, undo);
    }
  }
  const notes = of('note').map(({ value, source }) => ({ value: value.text, source }));
  items.note(notes, at?.entry);
  // A condition's use is spent when it is known whether it is put on (saves.ts settleItems).
  items.spend([...of('extraDamage'), ...heals, ...notes].map((s) => s.source));
}

/** Resolves the use of an item, for actionResolver.resolveAction. */
export async function resolveItemUse(
  campaignId: string,
  requester: Viewer,
  req: ActionRequest,
  actor: Actor,
  spec: ResolvedActionSpec,
  rng: Rng,
): Promise<ResolveOutcome> {
  const listed = spec.use;
  const { character } = actor;
  if (!listed || !character) return refuse(CANNOT_RESOLVE);
  const { option } = spec;
  const ids = requestedIds(req);
  if (!ids || ids.length > 1) return refuse(INVALID_TARGET);
  const roles = await rolesIn(campaignId);
  const spiritVisible = requester.role === 'GM' ? true : await getSpiritVisibility(campaignId, requester.userId);
  const onlookers = await onlookersIn(campaignId, roles);
  const { mapId } = req;

  // What the use spends of the actor's turn, given back if storing it fails.
  let economy: EconomyUndo | undefined;
  let marked: Marked | undefined;
  const outcome = await withMapsLocked([mapId], async (tx) => {
    const map = await tx.map.findUniqueOrThrow({ where: { id: mapId } });
    const tokens = readTokens(map.tokens);
    const actorToken = tokens.find((t) => t?.id === req.actorTokenId);
    if (!actorToken) return refuse(NOT_YOUR_TOKEN);
    if (requester.role !== 'GM' && character.userId !== requester.userId && actorToken.controlledBy !== requester.userId) return refuse(NOT_YOUR_TOKEN);

    // The one named, among the tokens the requester is sent; healing aimed at no one is the user's own.
    const sent = requester.role === 'GM' ? tokens : tokensSentTo(map, requester.role, spiritVisible, requester.userId);
    const named = ids.length === 0 || ids[0] === actorToken.id ? actorToken : sent.some((t) => t?.id === ids[0]) ? tokens.find((t) => t?.id === ids[0]) : undefined;
    if (!named) return refuse(INVALID_TARGET);
    const namedCharacter = named.characterId === character.id ? character : await boundCharacterTx(tx, campaignId, named);
    const held = await holdSheetsWithItems(tx, [character.id, ...(namedCharacter ? [namedCharacter.id] : [])]);
    const actorSheet = held.get(character.id);
    if (!actorSheet) return refuse(CANNOT_RESOLVE);

    // The use as the held sheet and the library have it now: another may have taken the last potion since.
    const use = itemUseOptions(actorSheet.data.inventory ?? [], await carriedLibrary(campaignId, actorSheet.data, tx))
      .find((u) => u.entryId === listed.entryId && u.cost === listed.cost);
    if (!use) return refuse(listed.consumes ? ITEM_USED_UP : CANNOT_RESOLVE);
    if (use.unavailable) return refuse(whyNot(use.unavailable));

    if (use.targeting === 'none' ? ids.length > 0 : use.targeting === 'creature' && ids.length === 0) return refuse(INVALID_TARGET);
    const target = use.targeting === 'none' ? null : named;
    const targetSheet = target && namedCharacter ? held.get(namedCharacter.id) ?? null : null;
    const distanceFeet = target ? tokenDistanceFeet(footprint(actorToken), footprint(target), map) : 0;
    if (target && distanceFeet > (use.rangeFeet ?? TOUCH_FEET)) return refuse(OUT_OF_RANGE);

    // An effect used up this turn is as one with no uses left.
    const marks = turnMarks(campaignId, actorToken.id);
    const effects = use.effects.map((a) => (a.effect.limit.kind === 'oncePerTurn' && marks.includes(effectKey(a.source)) ? { ...a, usesLeft: 0 } : a));
    const able = effects.filter((a) => a.usesLeft !== 0);
    if (able.length === 0) return refuse(REFUSAL_MESSAGES['once-per-turn']);

    // The turn: refused when already spent, spent before anything is rolled.
    const turn = await checkAndSpend(campaignId, actorToken, option, { attacksPerAction: attacksPerActionFor(actorSheet.data, actor.features) });
    if (!turn.ok) return turn;
    const undo: UndoRecord = { mapId, hp: [] };
    if (turn.economy) undo.economy = economy = turn.economy;

    const self = factsOf(actorToken, actorSheet.data);
    const ctx: MomentContext = {
      self,
      ...(target ? { target: factsOf(target, targetSheet?.data ?? null), distanceFeet } : {}),
      damageTypes: able.flatMap(({ effect }) => (effect.do.do === 'extraDamage' ? [effect.do.damageType] : [])),
    };
    const happening = able.filter(({ effect }) => conditionsHold(effect.if, ctx));

    const items = new ItemUse(actorSheet, actorToken, effects, undo, effects);
    const edits = tokenEdits(tokens);
    const entry: ActionCardTarget | undefined = target ? newEntry(target, targetSheet, namedCharacter, roles) : undefined;
    const card: ActionCard = { kind: 'action', actor: { tokenId: actorToken.id, name: actorToken.name }, actionName: use.itemName, ...unnamedFor(actorToken, UNNAMED_ITEM, controllersOf(actorToken, character, roles)), mode: 'normal', targets: entry ? [entry] : [], undo };

    applyItemEffects(items, happening, target && entry ? { entry, token: target, sheet: targetSheet } : undefined, use.targeting === 'creature', { target: self, distanceFeet }, edits, rng);
    settleItems(items, card, target && entry ? [{ entry, token: target, sheet: targetSheet }] : [], edits, rng);
    if (entry?.maskedName) items.spendUnmet(able.filter((a) => tellsOfTarget(a.effect)).map((a) => a.source));
    marked = await markUsed(campaignId, actorToken.id, items.onceKeys, turn.at, undo);
    if (use.consumes) consumeOne(actorSheet, use.entryId, undo);

    markSeenBy(card.targets, map, onlookers);
    const actorMask = maskFor(actorToken);
    if (actorMask) card.actor.maskedName = actorMask;
    const player = actingPlayer(actorToken, character, roles);
    if (player) card.actor.userId = player;
    items.finish(card, {});
    if (entry?.maskedName && effects.some((a) => tellsOfTarget(a.effect))) {
      entry.keptFromPlayers = ['damage'];
      // Beside damage or a condition the healing is the user's own, on no line of the target.
      const kept = linesKept(effects, happening).filter((line) => use.targeting === 'touch' || line === 'damage');
      if (kept.length > 0) entry.linesKept = kept;
    }

    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    // The line every reader receives as stored names no target: a hidden one would show through.
    const message = await tx.message.create({
      data: { campaignId, userId: requester.userId, type: 'CHARACTER_ACTION', content: `${chatName(actorToken.name, actorMask)}: ${chatAction(card)}`, metadata: toJson(card) },
      select: { id: true },
    });
    return { ok: true as const, messageId: message.id, card, ...eventsOf(edits, actorToken.id, mapId), after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
  }).catch(async (error: unknown) => {
    if (economy) await giveBack(economy);
    if (marked) await markOncePerTurn(campaignId, req.actorTokenId, marked.keys, marked.at, false);
    throw error;
  });

  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  return { ok: true, messageId: outcome.messageId, card: outcome.card, ...(outcome.events ? { events: outcome.events } : {}) };
}
