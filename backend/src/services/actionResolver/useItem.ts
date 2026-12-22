/**
 * Using a library item from the action list: the use effects the item has
 * under one cost happen together, on one card. Damage and conditions go to a
 * creature in sight within the item's reach, healing to the user or a creature
 * it touches (to the user when the same use hurts someone), a note to nobody.
 *
 * An effect with no uses left, or whose conditions do not hold, does nothing,
 * spends nothing and is named on the card. A consumable is used up one at a
 * time. All of it is read again on the locked sheet and recorded on the card's
 * undo record.
 */

import type { UndoRecord, Viewer, ActionCard, ActionCardTarget } from '../../rules/actions/actionCard';
import type { ResolvedActionSpec } from '../../rules/actions/catalogue';
import { tokenDistanceFeet } from '../../rules/actions/distance';
import type { Rng } from '../../rules/actions/types';
import { tellsOfTarget } from '../../rules/effects/aboutTarget';
import { effectKey } from '../../rules/effects/collect';
import { conditionsHold } from '../../rules/effects/conditions';
import { itemUseOptions, type ItemUseOption } from '../../rules/effects/itemActions';
import type { MomentContext, Sourced } from '../../rules/effects/types';
import type { Item } from '../../utils/inventory';
import type { EffectAction } from '../../utils/itemEffects';
import { withMapsLocked } from '../../utils/mapTokens';
import { readTokens, toJson } from '../../utils/prisma-json';
import { getSpiritVisibility, tokensSentTo } from '../../utils/spirit-layer';
import { REFUSAL_MESSAGES } from '../../utils/turnEconomy';
import type { ActionRequest, ResolveOutcome } from '../actionResolver';
import { markUsed, type Marked } from './attackItems';
import {
  CANNOT_RESOLVE,
  INVALID_TARGET,
  NOT_YOUR_TOKEN,
  NO_USES,
  OUT_OF_RANGE,
  actingPlayer,
  afterCommit,
  announce,
  boundCharacterTx,
  changeHitPoints,
  chatName,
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
  type HeldSheet,
} from './common';
import { attacksPerActionFor, checkAndSpend, giveBack, markOncePerTurn, turnMarks, type EconomyUndo } from './economy';
import { requestedIds } from './features';
import { carriedLibrary, factsOf, holdSheetsWithItems } from './itemEffects';
import { ItemUse, itemDamage, rollHealing } from './itemUse';
import { settleItems } from './saves';

/** How far a touch reaches. */
const TOUCH_FEET = 5;

export const ITEM_NOT_WORN = 'Equipe o item antes de usar.';
export const ITEM_NOT_ATTUNED = 'Sintonize o item antes de usar.';
export const ITEM_USED_UP = 'Esse item acabou.';

const WHY_NOT: Record<NonNullable<ItemUseOption['unavailable']>, string> = {
  charges: NO_USES,
  equip: ITEM_NOT_WORN,
  attune: ITEM_NOT_ATTUNED,
  quantity: ITEM_USED_UP,
};

/** Uses up one of a consumable, the entry leaving the inventory with the last. Run it once its effects' uses are spent. */
function consumeOne(held: HeldSheet, entryId: string, undo: UndoRecord): void {
  const inventory = held.data.inventory ?? [];
  const entry = inventory.find((i) => i.id === entryId);
  if (!entry) return;
  const quantity = (entry.quantity ?? 1) - 1;
  undo.consumed = [...(undo.consumed ?? []), { characterId: held.character.id, entryId, entry: structuredClone(entry) as Item }];
  held.data.inventory = quantity > 0 ? inventory.map((i) => (i === entry ? { ...i, quantity } : i)) : inventory.filter((i) => i !== entry);
  held.changed = true;
}

/** The GM's undo of a use: one goes back on its stack, or the entry comes back when none was left. */
export function restoreConsumed(undo: UndoRecord, held: Map<string, HeldSheet>): void {
  for (const { characterId, entryId, entry } of undo.consumed ?? []) {
    const sheet = held.get(characterId);
    if (!sheet) continue;
    const inventory = sheet.data.inventory ?? [];
    sheet.data.inventory = inventory.some((i) => i.id === entryId)
      ? inventory.map((i) => (i.id === entryId ? { ...i, quantity: (i.quantity ?? 1) + 1 } : i))
      : [...inventory, { ...entry, quantity: 1 }] as typeof inventory;
    sheet.changed = true;
  }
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
    if (use.unavailable) return refuse(WHY_NOT[use.unavailable]);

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
    const of = <D extends EffectAction['do']>(kind: D): Sourced<Extract<EffectAction, { do: D }>>[] =>
      happening.flatMap(({ source, effect }) => (effect.do.do === kind ? [{ value: effect.do as Extract<EffectAction, { do: D }>, source }] : []));

    const items = new ItemUse(actorSheet, actorToken, effects, undo, effects);
    const edits = tokenEdits(tokens);
    const entry: ActionCardTarget | undefined = target ? newEntry(target, targetSheet, namedCharacter, roles) : undefined;
    const card: ActionCard = { kind: 'action', actor: { tokenId: actorToken.id, name: actorToken.name }, actionName: use.itemName, mode: 'normal', targets: entry ? [entry] : [], undo };

    const heals = of('heal');
    if (target && entry && use.targeting === 'creature') {
      const parts = of('extraDamage').map((d) => itemDamage(d, items.named(d.source, entry), false, rng));
      if (parts.length > 0) entry.damage = parts;
      takeDamage(entry, target, targetSheet, parts, edits, undo, { target: self, distanceFeet });
      items.condition(of('applyCondition'), entry);
      items.heal(heals, entry, rng);
    } else if (target && entry) {
      const rolled = heals.map(({ value }) => ({ temporary: value.temporary, amount: rollHealing(value.amount, rng) }));
      const healing = rolled.filter((h) => !h.temporary);
      if (healing.length > 0) entry.healing = healing.reduce((sum, h) => sum + h.amount, 0);
      changeHitPoints(entry, target, targetSheet, entry.healing ?? 0, edits, undo);
      const temporary = rolled.filter((h) => h.temporary);
      if (temporary.length > 0) {
        entry.temporaryHealing = Math.max(...temporary.map((h) => h.amount));
        raiseTemporaryHitPoints(entry, target, targetSheet, entry.temporaryHealing, edits, undo);
      }
    }
    const notes = of('note').map(({ value, source }) => ({ value: value.text, source }));
    items.note(notes, entry);
    // A condition's use is spent when it is known whether it is put on (saves.ts settleItems).
    items.spend([...of('extraDamage'), ...heals, ...notes].map((s) => s.source));
    settleItems(items, card, target && entry ? [{ entry, token: target, sheet: targetSheet }] : [], edits, rng);
    marked = await markUsed(campaignId, actorToken.id, items.onceKeys, turn.at, undo);
    if (use.consumes) consumeOne(actorSheet, use.entryId, undo);

    markSeenBy(card.targets, map, onlookers);
    const actorMask = maskFor(actorToken);
    if (actorMask) card.actor.maskedName = actorMask;
    const player = actingPlayer(actorToken, character, roles);
    if (player) card.actor.userId = player;
    items.finish(card, {});
    // Its lines would tell whether an effect that asks about the target applied.
    if (entry?.maskedName && effects.some((a) => tellsOfTarget(a.effect))) entry.keptFromPlayers = ['damage'];

    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    // The line every reader receives as stored names no target: a hidden one would show through.
    const message = await tx.message.create({
      data: { campaignId, userId: requester.userId, type: 'CHARACTER_ACTION', content: `${chatName(actorToken.name, actorMask)}: ${card.actionName}`, metadata: toJson(card) },
      select: { id: true },
    });
    return { ok: true as const, messageId: message.id, card, after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
  }).catch(async (error: unknown) => {
    if (economy) await giveBack(economy);
    if (marked) await markOncePerTurn(campaignId, req.actorTokenId, marked.keys, marked.at, false);
    throw error;
  });

  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  return { ok: true, messageId: outcome.messageId, card: outcome.card };
}
