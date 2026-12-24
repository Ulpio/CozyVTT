/**
 * The action bar, resolved on the server.
 *
 * A player picks an action and a target; the GM does the same for any token.
 * The request names only which token acts, which action, at whom (or, for an
 * area, where it is aimed), the roll mode, the spell's circle and the grip.
 * Everything else (the attack bonus, the dice, the save DC, the target's
 * armour class and hit points) is read here from the stored sheet, stat
 * block, map and compendium, so a client cannot roll a bigger number than its
 * sheet allows.
 *
 * Each action is resolved under the map's lock (withMapsLocked), with every
 * character it touches locked by row inside the same transaction, read
 * afresh once the locks are held. Two actions landing on one creature
 * therefore apply one after the other, never over each other: the goblin's
 * hit points in the map's token list, a character's in its sheet. The
 * chat message holding the card is written in that same transaction.
 *
 * Every change is recorded on the card (`undo`) so the GM can take it back.
 *
 * This file resolves the single-target attack, heal, cast and post, and the
 * concentration roll. The rest lives beside it in actionResolver/:
 * saves.ts (saving throws, rays, several targets, areas and pending saves),
 * undo.ts (the GM's undo, of a whole card or one target), recharge.ts (a
 * monster's recharge), areaTargets.ts (who an area catches), economy.ts (what
 * a combatant may still spend this turn), features.ts (class feature
 * buttons: Rage, Second Wind, Flurry of Blows and the rest), riders.ts (what
 * a weapon hit adds: Sneak Attack, Divine Smite), attackItems.ts (what the
 * items of both sides bring to an attack), useItem.ts (an item used by
 * itself: a wand, a potion), grantedSpell.ts (a spell cast from an item),
 * triggered.ts (items that fire by themselves on what an action did), prompts.ts
 * (the questions those ask),
 * common.ts (what they share), dice.ts and catalogueFor.ts.
 */

import { prisma } from '../config/database';
import { withMapsLocked } from '../utils/mapTokens';
import { readTokens, toJson } from '../utils/prisma-json';
import { getSpiritVisibility, tokensSentTo } from '../utils/spirit-layer';
import type { Token } from '../websocket/shared';
import { tokenDistanceFeet } from '../rules/actions/distance';
import { rollAttack, rollDamage } from '../rules/actions/attackRoll';
import { rollSave } from '../rules/actions/savingThrow';
import { rollDice } from '../utils/dice-parser';
import { cardName, spellcastingModifier, type ActionId, type ActionOption } from '../rules/actions/catalogue';
import type { ActionCard, ActionCardTarget, CardModifier, DamagePart, MaskedName, UndoRecord, Viewer } from '../rules/actions/actionCard';
import { concentrationDice, concentrationRiders } from '../rules/actions/concentrationDamage';
import { critMin, spellHealingBonus, stateDamageBonus } from '../rules/actions/features';
import type { Rng, RollMode } from '../rules/actions/types';
import {
  ALREADY_ROLLED,
  ALREADY_UNDONE,
  NOTHING_HELD,
  CANNOT_RESOLVE,
  INVALID_TARGET,
  NOT_FOUND,
  NOT_YOUR_TOKEN,
  OUT_OF_RANGE,
  actingPlayer,
  controllersOf,
  afterCommit,
  announce,
  boundCharacterTx,
  cardOf,
  changeHitPoints,
  chatAction,
  chatName,
  unnamedAction,
  unnamedFor,
  damageLines,
  defaultRng,
  footprint,
  healingDice,
  inMapLock,
  loadActor,
  SPELL_ENDED,
  mapTokensTx,
  maskFor,
  newEntry,
  refuse,
  rolesIn,
  markSeenBy,
  onlookersIn,
  sameCreature,
  spendSlotAndConcentration,
  takeDamage,
  tokenEdits,
  writeSheets,
  writeTokens,
  type Sheet,
} from './actionResolver/common';
import { addModifiers, characterSave, effectiveOf, factsOf, holdSheetsWithItems, spellcastingOrigin } from './actionResolver/itemEffects';
import { endConcentration } from './actionResolver/concentration';
import { isTargetedAction, resolveTargetedAction, settleItems } from './actionResolver/saves';
import { endSpell, startSpell, stillInForce } from './actionResolver/activeSpells';
import { resolveFeature } from './actionResolver/features';
import { ITEM_USED_UP, resolveItemUse, usedUp } from './actionResolver/useItem';
import { rollBoonDice, sumOf } from './actionResolver/spellBoons';
import { AttackItems, chosenItemEffects, itemOptionsFor, markUsed, mayNameItemEffects, onceKeysOf, specOrigin, withFlat, type Marked } from './actionResolver/attackItems';
import { ItemUse } from './actionResolver/itemUse';
import { castItems, spellOf, type CastItems } from './actionResolver/spellItems';
import { holdGrant } from './actionResolver/grantedSpell';
import { attacksPerActionFor, checkAndSpend, combatFor, giveBack, markOncePerTurn, type CombatTurn, type EconomyUndo } from './actionResolver/economy';
import { spendAmmunition } from './actionResolver/ammunition';
import { normalizedSheet } from './inventory';
import type { SheetLike } from '../utils/inventory';
import { applyRiders, chosenRiders, riderRefusal } from './actionResolver/riders';
import { eventsOf, type TriggerEvent } from './actionResolver/triggerEvents';

export {
  NOT_YOUR_TOKEN,
  INVALID_TARGET,
  OUT_OF_RANGE,
  NO_SLOT,
  CANNOT_RESOLVE,
  ALREADY_UNDONE,
  GM_ONLY,
  NEEDS_CONCENTRATION_CONFIRM,
  ALREADY_ROLLED,
  RECHARGE_SPENT,
  NOT_SPENT,
} from './actionResolver/common';
export { undoAction, undoTarget } from './actionResolver/undo';
export { rollPendingSave, rollRemainingSaves, listPendingSaves } from './actionResolver/saves';
export { rollRecharge, resetRecharge } from './actionResolver/recharge';

/** A point on the map, in pixels with y counted from the top. */
export interface MapPoint {
  x: number;
  y: number;
}

export interface ActionRequest {
  mapId: string;
  actorTokenId: string;
  actionId: ActionId;
  targetTokenId?: string;
  /** Several targets, or one per ray; never with `area`. */
  targetTokenIds?: string[];
  /** Where an area is aimed: its centre (a point area) or the mouse (one that leaves the caster). */
  area?: { anchor: MapPoint; aim?: MapPoint };
  mode: RollMode;
  slotLevel?: number;
  grip?: 'one' | 'two';
  replaceConcentration?: boolean;
  /** A feature that heals from a pool (Lay on Hands): how much of it to spend, 1 to what is left. */
  amount?: number;
  /** End a state of the actor that is running (Rage), instead of starting it. */
  end?: boolean;
  /** Features added to a weapon attack's hit (Sneak Attack; Divine Smite with the slot it spends). */
  riders?: { featureId: string; slotLevel?: number }[];
  /** The limited item effects chosen for an attack, by the `key` of its `itemOptions`. */
  itemEffects?: string[];
}

export type ResolveOutcome =
  | { ok: true; messageId: string; card: ActionCard; events?: TriggerEvent[] }
  | { ok: false; error: string; code?: 'needs-concentration-confirm' };

// ---------------------------------------------------------------------------
// listActions
// ---------------------------------------------------------------------------

/** What the token can do and, in a fight, what it has left this turn. */
export interface ActionList {
  options: ActionOption[];
  combat?: CombatTurn;
}

/**
 * What the token can do, as the requester may see it (the NPC summary is the
 * GM's), and, while the turn economy binds it, its turn as the bar shows it.
 */
export async function listActions(
  campaignId: string,
  requester: Viewer,
  mapId: string,
  actorTokenId: string,
): Promise<ActionList | { error: string }> {
  const actor = await loadActor(campaignId, requester, mapId, actorTokenId);
  if ('ok' in actor) return { error: actor.error };
  const options = actor.spec.filter((spec) => !spec.heldOnly).map((spec) => {
    const { option, ammunition } = spec;
    const copy: ActionOption = { ...option };
    if (ammunition) copy.ammunition = { ...ammunition };
    if (option.grips) copy.grips = [...option.grips];
    if (option.reach) copy.reach = { ...option.reach };
    if (requester.role !== 'GM') delete copy.summary;
    const itemOptions = itemOptionsFor(actor.active, spec);
    if (itemOptions) copy.itemOptions = itemOptions;
    return copy;
  });
  const combat = combatFor(campaignId, actor.token, actor.sheet, actor.features);
  return combat ? { options, combat } : { options };
}

// ---------------------------------------------------------------------------
// resolveAction
// ---------------------------------------------------------------------------

export async function resolveAction(
  campaignId: string,
  requester: Viewer,
  req: ActionRequest,
  rng: Rng = defaultRng,
): Promise<ResolveOutcome> {
  const actor = await loadActor(campaignId, requester, req.mapId, req.actorTokenId);
  if ('ok' in actor) return actor;
  const spec = actor.spec.find((s) => s.option.id === req.actionId);
  if (!spec) return refuse((await usedUp(campaignId, actor, req.actionId)) ? ITEM_USED_UP : CANNOT_RESOLVE);
  if (spec.heldOnly) return refuse(CANNOT_RESOLVE);
  const { option } = spec;
  // Item effects are chosen for an attack or a spell that offers them.
  if (!mayNameItemEffects(req.itemEffects, spec)) return refuse(CANNOT_RESOLVE);
  if (option.resolution === 'feature') return spec.feature ? resolveFeature(campaignId, requester, req, actor, spec.feature, rng) : refuse(CANNOT_RESOLVE);
  if (spec.endsSpell !== undefined) return req.end === true ? endSpell(campaignId, requester, req, actor, spec) : refuse(CANNOT_RESOLVE);
  // Only a feature that heals from a pool takes an amount.
  if (req.amount !== undefined || req.end !== undefined) return refuse(CANNOT_RESOLVE);
  // Riders only on an attack that lists them.
  const riders = chosenRiders(req.riders, spec, [...actor.features, ...concentrationRiders(actor.spec, actor.sheet)]);
  if (!riders) return refuse(CANNOT_RESOLVE);
  // An area is aimed, never given targets; anything else is never aimed.
  const isArea = option.targeting?.kind === 'area';
  if (isArea ? req.targetTokenIds !== undefined || req.targetTokenId !== undefined : req.area !== undefined) return refuse(INVALID_TARGET);
  if (option.resolution === 'item') return resolveItemUse(campaignId, requester, req, actor, spec, rng);
  if (isTargetedAction(spec)) return resolveTargetedAction(campaignId, requester, req, actor, spec, riders, rng);
  if (req.targetTokenIds !== undefined) {
    // A single-target action names its one target either way.
    if (req.targetTokenIds.length !== 1 || (req.targetTokenId !== undefined && req.targetTokenId !== req.targetTokenIds[0])) return refuse(INVALID_TARGET);
    req = { ...req, targetTokenId: req.targetTokenIds[0] };
  }
  if (option.resolution === 'attack' && (typeof spec.attackBonus !== 'number' || (spec.damage.length === 0 && !spec.versatileDamage && !spec.noDamage))) {
    return refuse(CANNOT_RESOLVE);
  }
  if (option.resolution === 'heal' && !spec.healing) return refuse(CANNOT_RESOLVE);
  const mode: RollMode = req.mode === 'advantage' || req.mode === 'disadvantage' ? req.mode : 'normal';

  const roles = await rolesIn(campaignId);
  const spiritVisible = requester.role === 'GM' ? true : await getSpiritVisibility(campaignId, requester.userId);
  const onlookers = await onlookersIn(campaignId, roles);
  const mapId = req.mapId;

  // What the action spends of the actor's turn, and the once-a-turn riders
  // and item effects it marked used, given back if storing it fails.
  let economy: EconomyUndo | undefined;
  let marked: Marked | undefined;
  const faithfulAmmo = option.resolution === 'attack' && !!spec.ammunition
    && (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { detailLevel: true } }))?.detailLevel === 'FAITHFUL';
  const onceKeys = riders.filter((r) => r.feature.action.oncePerTurn).map((r) => r.feature.id);
  const outcome = await withMapsLocked([mapId], async (tx) => {
    const map = await tx.map.findUniqueOrThrow({ where: { id: mapId } });
    const tokens = readTokens(map.tokens);
    const actorToken = tokens.find((t) => t?.id === req.actorTokenId);
    if (!actorToken) return refuse(NOT_YOUR_TOKEN);
    // The controller may have changed since the read above.
    if (requester.role !== 'GM') {
      const owns = actor.character?.userId === requester.userId || actorToken.controlledBy === requester.userId;
      if (!owns) return refuse(NOT_YOUR_TOKEN);
    }

    // The target, among the tokens the requester is sent.
    const reach = option.reach;
    let target: Token | null = null;
    let longRange = false;
    let distanceFeet = 0;
    if (option.resolution === 'attack' || option.resolution === 'heal' || reach?.kind === 'self') {
      if (reach?.kind === 'self') {
        if (req.targetTokenId !== undefined && req.targetTokenId !== actorToken.id) return refuse(INVALID_TARGET);
        target = actorToken;
      } else {
        if (!req.targetTokenId) return refuse(INVALID_TARGET);
        const sent = requester.role === 'GM' ? tokens : tokensSentTo(map, requester.role, spiritVisible, requester.userId);
        if (!sent.some((t) => t?.id === req.targetTokenId)) return refuse(INVALID_TARGET);
        target = tokens.find((t) => t?.id === req.targetTokenId) ?? null;
        if (!target || (spec.othersOnly && sameCreature(target, actorToken))) return refuse(INVALID_TARGET);
        const feet = distanceFeet = tokenDistanceFeet(footprint(actorToken), footprint(target), map);
        if (reach?.kind === 'touch') {
          if (feet > 5) return refuse(OUT_OF_RANGE);
        } else if (reach?.kind === 'feet') {
          const limit = reach.long ?? reach.normal;
          if (feet > limit) return refuse(OUT_OF_RANGE);
          longRange = feet > reach.normal;
        }
      }
    }
    // A cast with a reach of its own but nothing to roll posts and spends; it names no target.
    if (option.resolution === 'cast' && reach?.kind === 'self') target = null;

    // The characters this action reads or writes, locked in id order.
    const targetCharacter = target?.characterId && target.characterId === actor.character?.id
      ? actor.character
      : target ? await boundCharacterTx(tx, campaignId, target) : null;
    const held = await holdSheetsWithItems(tx, [actor.character?.id, targetCharacter?.id].filter((id): id is string => !!id));
    const actorSheet = actor.character ? held.get(actor.character.id) ?? null : null;
    const targetSheet = targetCharacter ? held.get(targetCharacter.id) ?? null : null;

    // A spell from an item, while the item can still cast it.
    const grant = await holdGrant(campaignId, spec, actorSheet, actorToken, tx);
    if (grant && 'ok' in grant) return grant;

    // Spell slot and concentration.
    const undo: UndoRecord = { mapId, hp: [] };
    const spent = spendSlotAndConcentration(spec, actorSheet, req, undo);
    if ('ok' in spent) return spent;
    const { slotLevel } = spent;
    if (spec.castAgain && !stillInForce(actorSheet, spec.castAgain.id)) return refuse(SPELL_ENDED);
    // The mark still held, the riders' pools and slots, before anything is rolled.
    const riderRefused = riderRefusal(riders, actorSheet, actorToken, actor);
    if (riderRefused) return refuse(riderRefused);
    // The item effects chosen, read again now that the sheet is held: one gone since the bar listed it is refused.
    const chosen = chosenItemEffects(req.itemEffects, actorSheet, spec);
    if (typeof chosen === 'string') return refuse(chosen);
    // One shot, one piece of ammunition, taken before the turn is spent so "Sem flechas." costs no action;
    // the sheet is stored only at the end, so a refusal below leaves the arrow where it was.
    if (faithfulAmmo && actorSheet && actor.character) {
      // The stored sheet as the normaliser reads it now: a bundle left whole by a
      // backfill run before the book said it was ammunition is split into units first.
      if (Array.isArray(actorSheet.data.inventory)) {
        const normal = await normalizedSheet(campaignId, actorSheet.data as SheetLike);
        actorSheet.data = { ...actorSheet.data, inventory: normal.inventory } as Sheet;
      }
      const empty = spendAmmunition(spec, actorSheet, actor.character.id, undo);
      if (empty) return empty;
    }

    // The turn: refused when already spent (or a once-a-turn rider already
    // used), spent before anything is rolled. The rider is marked only on a hit.
    const turn = await checkAndSpend(campaignId, actorToken, option, {
      attacksPerAction: attacksPerActionFor(actorSheet?.data ?? null, actor.features),
      oncePerTurnCheck: [...onceKeys, ...onceKeysOf(chosen), ...(grant?.onceKeys ?? [])],
    });
    if (!turn.ok) return turn;
    if (turn.economy) undo.economy = economy = turn.economy;
    startSpell(spec, actorSheet, slotLevel, turn.at, undo);

    // The roll.
    let effectiveMode = mode;
    const grip = spec.grip ?? req.grip;
    const use = new ItemUse(actorSheet, actorToken, chosen, undo);
    const items = new AttackItems(use, spec.attack, specOrigin(spec, actor.changes, grip, actorSheet, actorToken));
    const cardTargets: ActionCardTarget[] = [];
    const edits = tokenEdits(tokens);
    let ridersUnused: string[] | undefined;
    let cast: CastItems | undefined;
    const usedOnce: string[] = [];
    if (target && (option.resolution === 'attack' || option.resolution === 'heal')) {
      const actorNow = actorSheet ? effectiveOf(actorSheet, actorToken).sheet : null;
      // Who answers for the target, and whether players are sent it at all (a hidden one leaves their cards).
      const entry = newEntry(target, targetSheet, targetCharacter, roles);
      const targetFacts = factsOf(target, targetSheet?.data ?? null);
      cast = castItems(use, spec, slotLevel, { entry, facts: targetFacts, distanceFeet }, rng);

      const base = damageLines(spec, grip, actorNow, slotLevel);
      const aim = {
        target,
        targetSheet,
        distanceFeet,
        modes: [mode, longRange ? 'disadvantage' : 'normal'] as RollMode[],
        bonus: spec.attackBonus as number,
        critMin: critMin(actor.features),
        damageTypes: base.flatMap((l) => (l.type ? [l.type] : [])),
      };
      if (grant && !grant.affects(targetFacts, distanceFeet, () => items.modeAgainst(aim))) {
        cast.missed();
        if (riders.length > 0) ridersUnused = riders.map((r) => r.feature.name);
        changeHitPoints(entry, target, targetSheet, 0, edits, undo);
      } else if (option.resolution === 'attack') {
        const aimed = items.aim(entry, aim);
        effectiveMode = aimed.mode;
        const roll = rollAttack(aimed.bonus, aimed.mode, rng);
        const landed = aimed.land(roll, rng);
        const { hit, critical } = landed;
        entry.attack = { ...roll, ...landed };
        if (hit) {
          const brought = aimed.hit(critical, base.length > 0);
          // A running state's flat bonus (Rage) joins the weapon's first line, never doubled.
          const stateBonus = actorNow ? stateDamageBonus(actorSheet?.states ?? [], spec, actorNow) : 0;
          const lines = withFlat(withFlat(base, stateBonus), brought.flat + cast.flat);
          aimed.bring(cast.flatModifiers);
          const damage: DamagePart[] = lines.map((line) => {
            const r = rollDamage(line.dice, critical, rng);
            const part: DamagePart = { total: Math.max(0, r.total), breakdown: `${r.breakdown.expression}: ${r.breakdown.formula}` };
            if (line.type) part.type = line.type;
            return part;
          });
          if (riders.length > 0 && actorSheet) {
            damage.push(...applyRiders(riders, actorSheet, critical, lines[0]?.type, undo, rng));
            usedOnce.push(...onceKeys);
          }
          const held = concentrationDice(actor.spec, actorSheet?.data ?? null, spec);
          if (held) {
            const r = rollDamage(held.dice, critical, rng);
            const type = held.type ?? lines[0]?.type;
            damage.push({ total: Math.max(0, r.total), breakdown: `${r.breakdown.expression}: ${r.breakdown.formula}`, label: held.name, ...(type ? { type } : {}) });
          }
          damage.push(...brought.roll(rng), ...cast.roll(critical, rng));
          if (damage.length > 0) entry.damage = damage;
        } else {
          aimed.miss();
          cast.missed();
          if (riders.length > 0) ridersUnused = riders.map((r) => r.feature.name);
        }
        // Hit points: the sheet's for a character, the token's for anything else.
        const by = { target: factsOf(actorToken, actorSheet?.data ?? null), distanceFeet };
        takeDamage(entry, target, targetSheet, entry.damage ?? [], edits, undo, by);
      } else {
        const dice = healingDice(spec, slotLevel) as string;
        const rolled = rollDice(dice, rng).total;
        const modifier = spec.healing?.addModifier && actorNow ? spellcastingModifier(actorNow) : 0;
        const gift = spellHealingBonus(actor.features, spec, slotLevel);
        entry.healing = Math.max(0, rolled + modifier + (gift?.value ?? 0));
        if (spec.healing?.addModifier) addModifiers(entry, spellcastingOrigin(actorSheet, actorToken, 'healing'));
        if (gift) addModifiers(entry, [{ ...gift, on: 'healing' }]);
        changeHitPoints(entry, target, targetSheet, entry.healing, edits, undo);
      }
      cardTargets.push(entry);
    }
    // A spell with nothing to roll is a cast too.
    if (!cast) castItems(use, spec, slotLevel, undefined, rng);

    const card: ActionCard = {
      kind: 'action',
      actor: { tokenId: actorToken.id, name: actorToken.name },
      actionName: cardName(spec),
      ...unnamedFor(actorToken, unnamedAction(spec, actor.sheet), controllersOf(actorToken, actor.character, roles)),
      mode: effectiveMode,
      targets: cardTargets,
      undo,
    };
    const actorMask = maskFor(actorToken);
    if (actorMask) card.actor.maskedName = actorMask;
    const player = actingPlayer(actorToken, actor.character, roles);
    if (player) card.actor.userId = player;
    if (longRange && option.resolution === 'attack') card.disadvantageReason = 'long-range';
    if (slotLevel !== undefined) card.slotLevel = slotLevel;
    if (ridersUnused) card.ridersUnused = ridersUnused;
    settleItems(use, card, cardTargets.map((entry) => ({ entry, token: target!, sheet: targetSheet })), edits, rng);
    grant?.settle(card, use);
    marked = await markUsed(campaignId, actorToken.id, [...usedOnce, ...use.onceKeys], turn.at, undo);
    // The target may be out of a player's sight, the actor's own player's too when the GM acts for it.
    markSeenBy(cardTargets, map, onlookers);
    use.finish(card, { attack: spec.attack, spell: spellOf(spec, slotLevel) });
    const extra = option.resolution === 'post' || option.resolution === 'cast' ? spec.description : spec.extraText;
    if (extra) card.extraText = extra;
    // One whose damage joins the caster's hits is counted there.
    if (option.resolution === 'cast' && spec.source === 'spell' && !spec.weaponHit) card.byTable = { kind: 'spell' };

    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    const actorLabel = chatName(actorToken.name, actorMask);
    // The line every reader receives as stored names no target players are not sent.
    const content = cardTargets.length > 0 && !cardTargets[0].concealed && !cardTargets[0].seenBy
      ? `${actorLabel} → ${chatName(cardTargets[0].name, cardTargets[0].maskedName)}: ${chatAction(card)}`
      : `${actorLabel}: ${chatAction(card)}`;
    const message = await tx.message.create({
      data: { campaignId, userId: requester.userId, type: 'CHARACTER_ACTION', content, metadata: toJson(card) },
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

// ---------------------------------------------------------------------------
// rollConcentration
// ---------------------------------------------------------------------------

/** The small card a concentration roll posts. Holds nothing a player may not see but `modifiers` and `controllerUserIds`, which services/actionMessages.ts takes off. */
export interface ConcentrationCard {
  kind: 'concentration';
  actionMessageId: string;
  tokenId: string;
  name?: string;
  maskedName?: MaskedName;
  dc: number;
  d20: number;
  bonus: number;
  total: number;
  kept: boolean;
  /** Both d20s and the mode, when an item gives advantage or disadvantage; `d20` is the one that counts. */
  d20s?: number[];
  mode?: RollMode;
  /** What the character's items brought, for the GM and `controllerUserIds` only. */
  modifiers?: CardModifier[];
  /** The players who answer for the target; on the card only beside `modifiers`. */
  controllerUserIds?: string[];
}

/** The target of a damaging action rolls to keep concentration: its owner, or the GM for them. */
export async function rollConcentration(
  campaignId: string,
  requester: Viewer,
  messageId: string,
  targetTokenId: string,
  rng: Rng = defaultRng,
): Promise<
  | { ok: true; total: number; dc: number; kept: boolean; messageId: string; card: ConcentrationCard; actionCard: ActionCard }
  | { ok: false; error: string }
> {
  if (requester.role === 'SPECTATOR') return refuse(NOT_YOUR_TOKEN);
  const message = await prisma.message.findFirst({ where: { id: messageId, campaignId, type: { in: ['CHARACTER_ACTION', 'WHISPER'] } }, select: { metadata: true } });
  const card = message ? cardOf(message.metadata) : null;
  if (!card) return refuse(NOT_FOUND);
  const target = card.targets.find((t) => t.tokenId === targetTokenId && t.concentrationCheckDc !== undefined);
  const characterId = card.undo.hp.find((h) => h.tokenId === targetTokenId)?.characterId;
  if (!target || !characterId) return refuse(INVALID_TARGET);
  const character = await prisma.character.findUnique({ where: { id: characterId }, select: { userId: true } });
  if (!character) return refuse(INVALID_TARGET);
  if (requester.role !== 'GM' && character.userId !== requester.userId) return refuse(NOT_YOUR_TOKEN);
  if (card.undoneAt || target.undoneAt) return refuse(ALREADY_UNDONE);
  if (target.concentrationRolledAt) return refuse(ALREADY_ROLLED);
  const dc = target.concentrationCheckDc as number;

  const { mapId } = card.undo;
  const outcome = await inMapLock(mapId, async (tx) => {
    // The action's card is read again under its row's lock, as undoAction
    // reads it: an undo or another roll landing since the read above wins.
    await tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${messageId} FOR UPDATE`;
    const fresh = await tx.message.findUnique({ where: { id: messageId }, select: { metadata: true } });
    const action = fresh ? cardOf(fresh.metadata) : null;
    if (!action) return refuse(NOT_FOUND);
    if (action.undoneAt) return refuse(ALREADY_UNDONE);
    const entry = action.targets.find((t) => t.tokenId === targetTokenId && t.concentrationCheckDc !== undefined);
    if (!entry) return refuse(INVALID_TARGET);
    if (entry.undoneAt) return refuse(ALREADY_UNDONE);
    if (entry.concentrationRolledAt) return refuse(ALREADY_ROLLED);
    const held = await holdSheetsWithItems(tx, [characterId]);
    const sheet = held.get(characterId);
    if (!sheet) return refuse(INVALID_TARGET);
    // Ended already: the check stays open, for when the undo of what ended it brings the spell back.
    if (!sheet.data.concentratingOn) return refuse(NOTHING_HELD);
    const edits = await mapTokensTx(tx, mapId);
    const own = characterSave(sheet, edits.tokens.find((t) => t?.id === targetTokenId), 'con', []);
    const { mode } = own;
    const roll = rollSave(own.bonus, mode, rng);
    const { d20s, natural: d20 } = roll;
    const dice = rollBoonDice(sheet, rng);
    const [bonus, total] = [own.bonus + sumOf(dice), roll.total + sumOf(dice)];
    const modifiers = [...own.modifiers, ...dice];
    const kept = total >= dc;
    // Kept on the action's card, so undoing the damage gives the concentration back.
    if (!kept) endConcentration(targetTokenId, sheet, edits, action.undo);
    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    // One roll per target per card: recorded on the action card itself.
    entry.concentrationRolledAt = new Date().toISOString();
    await tx.message.update({ where: { id: messageId }, data: { metadata: toJson(action) } });
    const small: ConcentrationCard = { kind: 'concentration', actionMessageId: messageId, tokenId: targetTokenId, dc, d20, bonus, total, kept };
    if (mode !== 'normal') Object.assign(small, { d20s, mode });
    if (modifiers.length > 0) Object.assign(small, { modifiers, controllerUserIds: entry.controllerUserIds ?? [] });
    if (target.maskedName) small.maskedName = target.maskedName;
    else small.name = target.name;
    const label = chatName(target.name, target.maskedName);
    const created = await tx.message.create({
      data: {
        campaignId,
        userId: requester.userId,
        type: 'CHARACTER_ACTION',
        content: `${label}: teste de concentração (CD ${dc}): ${total}, ${kept ? 'mantém' : 'perde'} a concentração`,
        metadata: toJson(small),
      },
      select: { id: true },
    });
    return { ok: true as const, total, dc, kept, messageId: created.id, card: small, actionCard: action, after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
  });

  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  const { after: _after, ...result } = outcome;
  return result;
}
