/**
 * Actions with more than one roll or more than one target: saving throws
 * (a spell's or a monster's, a breath weapon), rays and darts, several
 * chosen targets, areas, an attack whose hit forces a save, and a touch that
 * heals its caster.
 *
 * The stored card is the pending record. A save effect's damage is rolled
 * once for every target. A monster target rolls its save at once and takes
 * its damage; a player's character, or a token a player controls, waits
 * ("pending") until its player rolls (rollPendingSave), the GM rolls for the
 * rest (rollRemainingSaves), or the GM undoes it. Each target takes its
 * damage when its own save is rolled. Every change to a card is made under
 * the map's lock with the card read afresh (withCardLocked), so two saves
 * rolled on one card at once both land.
 */

import { prisma } from '../../config/database';
import { withMapsLocked } from '../../utils/mapTokens';
import { readTokens, toJson } from '../../utils/prisma-json';
import { getSpiritVisibility, tokensSentTo } from '../../utils/spirit-layer';
import { rollDice } from '../../utils/dice-parser';
import type { Token } from '../../websocket/shared';
import type { Character, Prisma } from '@prisma/client';
import { tokenDistanceFeet } from '../../rules/actions/distance';
import { rollAttack, rollDamage } from '../../rules/actions/attackRoll';
import { cardName, characterLevel, spellcastingModifier, type ResolvedActionSpec } from '../../rules/actions/catalogue';
import { damageAfterSave, hasMagicResistance, monsterSaveBonus, rollSave, saveSucceeds } from '../../rules/actions/savingThrow';
import type { SaveEffect } from '../../rules/actions/monsterActions';
import {
  projectActionCard,
  type ActionCard,
  type ActionCardTarget,
  type CardCondition,
  type DamagePart,
  type PlayerActionCard,
  type TargetSave,
  type UndoRecord,
  type Viewer,
} from '../../rules/actions/actionCard';
import { boonRefusal, giveBoon, rollBoonDice, sumOf } from './spellBoons';
import { spellHealingBonus } from '../../rules/actions/features';
import type { Rng, RollMode } from '../../rules/actions/types';
import type { EffectSource } from '../../rules/effects/types';
import type { ActionRequest, ResolveOutcome } from '../actionResolver';
import { addModifiers, characterSave, effectiveOf, factsOf, holdSheetsWithItems, originOf, spellcastingOrigin } from './itemEffects';
import { AttackItems, chosenItemEffects, markUsed, onceKeysOf, specOrigin, withFlat, wornOrigin, type Aimed, type Marked } from './attackItems';
import { cardCondition, conditionDc, keptOff, landCondition } from './itemConditions';
import { ItemUse } from './itemUse';
import { applyRiders, riderRefusal, type ChosenRider } from './riders';
import { castItems, spellOf } from './spellItems';
import { holdGrant } from './grantedSpell';
import { cantripTier } from './dice';
import { areaTargets } from './areaTargets';
import { eventsOf, type TriggerEvent } from './triggerEvents';
import { attacksPerActionFor, checkAndSpend, giveBack, markOncePerTurn, type EconomyUndo } from './economy';
import {
  ALREADY_ROLLED,
  ALREADY_UNDONE,
  CANNOT_RESOLVE,
  GM_ONLY,
  INVALID_TARGET,
  NOT_YOUR_TOKEN,
  OUT_OF_RANGE,
  TARGETS_APART,
  RECHARGE_SPENT,
  actingPlayer,
  controllersOf,
  afterCommit,
  announce,
  boundCharacterTx,
  changeHitPoints,
  chatAction,
  chatName,
  unnamedAction,
  unnamedFor,
  combineModes,
  damageLines,
  defaultRng,
  footprint,
  healingDice,
  mapTokensTx,
  markSeenBy,
  maskFor,
  newEntry,
  ownDamageTaken,
  onlookersIn,
  refuse,
  rolesIn,
  sameCreature,
  spendSlotAndConcentration,
  takeDamage,
  tokenEdits,
  withCardLocked,
  writeSheets,
  writeTokens,
  type Actor,
  type DealtBy,
  type HeldSheet,
  type Refusal,
  type TokenEdits,
} from './common';

/** Whether the action is resolved here rather than as P5a's single attack, heal, cast or post. */
export function isTargetedAction(spec: ResolvedActionSpec): boolean {
  const { option } = spec;
  return option.resolution === 'save' || !!spec.boon ||
    option.targeting?.kind === 'multi' ||
    option.targeting?.kind === 'area' ||
    !!spec.rays || !!spec.autoHit || !!spec.onHitSave || !!spec.selfHeal;
}

/** How many rays or darts this cast has: by character level for a cantrip, plus one per slot above for a spell. */
function rayCount(spec: ResolvedActionSpec, sheetLevel: number, slotLevel: number | undefined): number {
  const rays = spec.rays!;
  if (rays.cantripLevels) return cantripTier(sheetLevel);
  return rays.count + (rays.perSlot ?? 0) * Math.max(0, (slotLevel ?? 0) - (spec.option.spellLevel ?? 0));
}

/** The most distinct targets this cast may pick. */
function targetLimit(spec: ResolvedActionSpec, slotLevel: number | undefined): number {
  const t = spec.option.targeting;
  if (t?.kind !== 'multi') return 1;
  return t.count + (t.perSlot ?? 0) * Math.max(0, (slotLevel ?? 0) - (spec.option.spellLevel ?? 0));
}

/** Each line rolled once, with no critical. */
function rollLines(lines: { dice: string; type?: string }[], rng: Rng): DamagePart[] {
  return lines.map((line) => {
    const r = rollDamage(line.dice, false, rng);
    const part: DamagePart = { total: Math.max(0, r.total), breakdown: `${r.breakdown.expression}: ${r.breakdown.formula}` };
    if (line.type) part.type = line.type;
    return part;
  });
}

/** The damage a target takes once its save is known, as parts that keep their types. */
function partsTaken(roll: DamagePart[], saved: boolean, halfOnSave: boolean): DamagePart[] {
  const total = roll.reduce((s, d) => s + d.total, 0);
  const taken = damageAfterSave(total, saved, halfOnSave);
  if (taken === 0) return [];
  if (taken === total) return roll.map((d) => ({ ...d }));
  const parts = roll.map((d) => ({ ...d, total: Math.floor(d.total / 2) }));
  parts[0].total += taken - parts.reduce((s, d) => s + d.total, 0);
  return parts;
}

/** Puts a character's bonus on its save, and what its items bring; returns the mode they make with `modes`. */
function readCharacterSave(save: TargetSave, sheet: HeldSheet, token: Token | undefined, modes: RollMode[], card: ActionCard, edits: TokenEdits): RollMode {
  const now = edits.tokens.find((t) => t?.id === token?.id) ?? token;
  const types = (card.damageRoll ?? []).flatMap((d) => (d.type ? [d.type] : []));
  const { bonus, mode, modifiers } = characterSave(sheet, now, save.ability, modes, types);
  save.bonus = bonus;
  if (modifiers.length > 0) save.modifiers = modifiers;
  else delete save.modifiers;
  return mode;
}

/**
 * Rolls a target's save now and applies the damage it takes. The bonus is
 * read again from the stored sheet or stat block; a Magic Resistance noted at
 * the cast and the character's items add their advantages and disadvantages
 * to the mode picked, all of them counted before they cancel.
 */
function rollSaveFor(
  entry: ActionCardTarget,
  token: Token | undefined,
  sheet: HeldSheet | null,
  mode: RollMode,
  rolledBy: 'auto' | 'owner' | 'gm',
  card: ActionCard,
  edits: TokenEdits,
  rng: Rng,
): void {
  const save = entry.save!;
  const modes: RollMode[] = save.advantageReason ? [mode, 'advantage'] : [mode];
  let m = combineModes(...modes);
  if (sheet) m = readCharacterSave(save, sheet, token, modes, card, edits);
  else if (token?.statBlock) save.bonus = monsterSaveBonus(token.statBlock, save.ability);
  const roll = rollSave(save.bonus, m, rng);
  const dice = rollBoonDice(sheet, rng);
  if (dice.length > 0) {
    roll.total += sumOf(dice);
    save.bonus += sumOf(dice);
    save.modifiers = [...(save.modifiers ?? []), ...dice];
  }
  const success = saveSucceeds(roll.total, save.dc);
  Object.assign(save, { status: 'rolled', mode: m, d20s: roll.d20s, total: roll.total, success, rolledBy, rolledAt: new Date().toISOString() });
  const parts = partsTaken(card.damageRoll ?? [], success && !card.save?.fullOnSave, card.save?.halfOnSave ?? false);
  if (parts.length > 0) entry.damage = [...(entry.damage ?? []), ...parts];
  if (token) {
    takeDamage(entry, token, sheet, parts, edits, card.undo, save.dealtBy);
  }
  delete save.dealtBy;
  // The conditions that waited for the save.
  for (const condition of entry.conditions ?? []) {
    if (condition.status !== 'pending') continue;
    if (success) condition.status = 'saved';
    else landCondition(condition, entry, sheet, edits, card.undo);
  }
}

/**
 * Starts a target's save: a player's waits for its player (its hit points are
 * shown as they stand), anything else rolls at once.
 */
function startSave(
  entry: ActionCardTarget,
  token: Token,
  sheet: HeldSheet | null,
  effect: SaveEffect,
  magicResistance: boolean,
  by: DealtBy,
  card: ActionCard,
  edits: TokenEdits,
  rng: Rng,
): void {
  entry.save = { ability: effect.ability, dc: effect.dc, bonus: 0, status: 'pending' };
  if (sheet?.active && (card.damageRoll?.length ?? 0) > 0) entry.save.dealtBy = by;
  if (magicResistance) entry.save.advantageReason = 'magic-resistance';
  if (sheet) readCharacterSave(entry.save, sheet, token, [], card, edits);
  else entry.save.bonus = monsterSaveBonus(token.statBlock, effect.ability);
  if ((entry.controllerUserIds?.length ?? 0) > 0) {
    changeHitPoints(entry, token, sheet, 0, edits, card.undo);
    return;
  }
  rollSaveFor(entry, token, sheet, 'normal', 'auto', card, edits, rng);
}

/**
 * What the items do once the damage of the hits is taken: put their conditions
 * on the targets, those with a save after it, and heal the actor. A target
 * makes one save for a hit: conditions that ask for the same one share it, and
 * one that asks for another is told on the card as not put on.
 */
export function settleItems(
  use: ItemUse,
  card: ActionCard,
  targets: { entry: ActionCardTarget; token: Token; sheet: HeldSheet | null }[],
  edits: TokenEdits,
  rng: Rng,
): void {
  for (const { entry, token, sheet } of targets) {
    let asked: Pick<SaveEffect, 'ability' | 'dc'> | undefined;
    // The conditions behind that save, and those it kept from asking for their own.
    const askedFor: CardCondition[] = [];
    const refused: { condition: CardCondition; source: EffectSource }[] = [];
    for (const { condition: found } of use.conditions.filter((c) => c.entry === entry)) {
      const condition = cardCondition(found.value, use.named(found.source, entry));
      entry.conditions = [...(entry.conditions ?? []), condition];
      const { save } = found.value;
      if (!save) {
        use.spend([found.source]);
        landCondition(condition, entry, sheet, edits, card.undo);
        continue;
      }
      if (keptOff(condition, entry, sheet, edits)) {
        use.spend([found.source]);
        continue;
      }
      const { dc, modifiers } = conditionDc(use, save.dc);
      if (entry.save || (asked && (asked.ability !== save.ability || asked.dc !== dc))) {
        condition.status = 'other-save';
        refused.push({ condition, source: found.source });
        continue;
      }
      use.spend([found.source]);
      asked = { ability: save.ability, dc };
      askedFor.push(condition);
      card.save ??= { ...asked, halfOnSave: false, byItem: true, ...(modifiers.length > 0 ? { modifiers } : {}) };
    }
    if (asked) startSave(entry, token, sheet, { ...asked, damage: [], halfOnSave: false }, false, {}, card, edits, rng);
    // A save asked for only by what tells something of a masked target stays with the GM, and so does what it kept off.
    if (!entry.save || askedFor.length === 0 || !askedFor.every((c) => c.labelGmOnly)) continue;
    entry.save.gmOnly = true;
    for (const { condition, source } of refused) {
      condition.labelGmOnly = true;
      use.keepFromPlayer(source);
    }
  }
  use.healWearer(card, edits);
}

/** A target picked by id: sent to the requester (the caster itself always) and within reach. */
interface Picked {
  token: Token;
  longRange: boolean;
  distanceFeet: number;
}

/** Resolves an action from actionResolver.resolveAction that is one of this file's. */
export async function resolveTargetedAction(
  campaignId: string,
  requester: Viewer,
  req: ActionRequest,
  actor: Actor,
  spec: ResolvedActionSpec,
  riders: ChosenRider[],
  rng: Rng = defaultRng,
): Promise<ResolveOutcome> {
  const { option } = spec;
  if (option.resolution === 'save' && !spec.save) return refuse(CANNOT_RESOLVE);
  if (option.resolution === 'attack' && ((spec.damage.length === 0 && !spec.noDamage) || (!spec.autoHit && typeof spec.attackBonus !== 'number'))) return refuse(CANNOT_RESOLVE);
  if (option.resolution === 'heal' && !spec.healing) return refuse(CANNOT_RESOLVE);
  if ((option.resolution === 'cast' && !spec.boon) || option.resolution === 'post') return refuse(CANNOT_RESOLVE);
  const mode: RollMode = req.mode === 'advantage' || req.mode === 'disadvantage' ? req.mode : 'normal';
  const roles = await rolesIn(campaignId);
  const spiritVisible = requester.role === 'GM' ? true : await getSpiritVisibility(campaignId, requester.userId);
  const onlookers = await onlookersIn(campaignId, roles);
  const mapId = req.mapId;

  // What the action spends of the actor's turn, given back if storing it fails.
  let economy: EconomyUndo | undefined;
  let marked: Marked | undefined;
  const outcome = await withMapsLocked([mapId], async (tx) => {
    const map = await tx.map.findUniqueOrThrow({ where: { id: mapId } });
    const tokens = readTokens(map.tokens);
    const actorToken = tokens.find((t) => t?.id === req.actorTokenId);
    if (!actorToken) return refuse(NOT_YOUR_TOKEN);
    if (requester.role !== 'GM') {
      const owns = actor.character?.userId === requester.userId || actorToken.controlledBy === requester.userId;
      if (!owns) return refuse(NOT_YOUR_TOKEN);
    }
    const spellLevel = option.group === 'spell' ? option.spellLevel ?? 0 : 0;
    const asked = spellLevel > 0 ? req.slotLevel ?? spellLevel : undefined;
    const sheetLevel = actor.character ? characterLevel(actor.character.data as never) : 1;

    // Who the action reaches: whoever the area catches, or the ids picked.
    let picked: Picked[];
    const targeting = option.targeting;
    if (targeting?.kind === 'area') {
      if (!req.area) return refuse(INVALID_TARGET);
      const caught = areaTargets(tokens, actorToken, { ...option, targeting }, req.area, map);
      if ('ok' in caught) return caught;
      picked = caught.map((token) => ({ token, longRange: false, distanceFeet: tokenDistanceFeet(footprint(actorToken), footprint(token), map) }));
    } else {
      let ids = req.targetTokenIds ?? (req.targetTokenId !== undefined ? [req.targetTokenId] : []);
      // A draining touch reads "Pessoal", but touches someone else.
      const reach = spec.selfHeal && option.reach?.kind === 'self' ? { kind: 'touch' as const } : option.reach;
      if (reach?.kind === 'self' && !spec.rays && targeting?.kind !== 'multi') {
        if (ids.some((id) => id !== actorToken.id) || ids.length > 1) return refuse(INVALID_TARGET);
        ids = [actorToken.id];
      }
      if (spec.rays) {
        if (ids.length !== rayCount(spec, sheetLevel, asked)) return refuse(INVALID_TARGET);
      } else if (targeting?.kind === 'multi') {
        if (ids.length < 1 || ids.length > targetLimit(spec, asked)) return refuse(INVALID_TARGET);
        if (targeting.distinct && new Set(ids).size !== ids.length) return refuse(INVALID_TARGET);
      } else if (ids.length !== 1) {
        return refuse(INVALID_TARGET);
      }
      const sent = requester.role === 'GM' ? tokens : tokensSentTo(map, requester.role, spiritVisible, requester.userId);
      picked = [];
      for (const id of ids) {
        const token = id === actorToken.id ? actorToken : sent.some((t) => t?.id === id) ? tokens.find((t) => t?.id === id) : undefined;
        if (!token || (spec.othersOnly && sameCreature(token, actorToken))) return refuse(INVALID_TARGET);
        const feet = tokenDistanceFeet(footprint(actorToken), footprint(token), map);
        let longRange = false;
        if (reach?.kind === 'touch' && feet > 5) return refuse(OUT_OF_RANGE);
        if (reach?.kind === 'feet') {
          if (feet > (reach.long ?? reach.normal)) return refuse(OUT_OF_RANGE);
          longRange = feet > reach.normal;
        }
        picked.push({ token, longRange, distanceFeet: feet });
      }
      const within = targeting?.kind === 'multi' ? targeting.withinFeet : undefined;
      const apart = (a: Token, b: Token) => within !== undefined && tokenDistanceFeet(footprint(a), footprint(b), map) > within;
      if (picked.some((p, i) => picked.slice(i + 1).some((q) => apart(p.token, q.token)))) return refuse(TARGETS_APART);
    }

    // The characters it reads or writes, locked in id order.
    const characters = new Map<string, Character | null>();
    for (const { token } of picked) {
      if (characters.has(token.id)) continue;
      characters.set(token.id, token.characterId && token.characterId === actor.character?.id ? actor.character : await boundCharacterTx(tx, campaignId, token));
    }
    // An area catches creatures: a sheet of this campaign, or a stat block.
    if (targeting?.kind === 'area') picked = picked.filter(({ token }) => characters.get(token.id) || (token.statBlock && typeof token.statBlock === 'object'));
    const held = await holdSheetsWithItems(tx, [actor.character?.id, ...[...characters.values()].map((c) => c?.id)].filter((id): id is string => !!id));
    const actorSheet = actor.character ? held.get(actor.character.id) ?? null : null;
    const sheetOf = (token: Token) => {
      const c = characters.get(token.id);
      return c ? held.get(c.id) ?? null : null;
    };

    // A spell from an item, while the item can still cast it.
    const grant = await holdGrant(campaignId, spec, actorSheet, actorToken, tx);
    if (grant && 'ok' in grant) return grant;
    const affects = (token: Token, distanceFeet: number, rollMode?: () => RollMode) => !grant || grant.affects(factsOf(token, sheetOf(token)?.data ?? null), distanceFeet, rollMode);

    const undo: UndoRecord = { mapId, hp: [] };
    const spent = spendSlotAndConcentration(spec, actorSheet, req, undo);
    if ('ok' in spent) return spent;
    const { slotLevel } = spent;
    const riderRefused = riderRefusal(riders, actorSheet, actorToken, actor);
    if (riderRefused) return refuse(riderRefused);
    // The item effects chosen, read again now that the sheet is held: one gone since the bar listed it is refused.
    const chosen = chosenItemEffects(req.itemEffects, actorSheet, spec);
    if (typeof chosen === 'string') return refuse(chosen);

    const noBoon = await boonRefusal(campaignId, spec, picked.map((p) => sheetOf(p.token)), tx);
    if (noBoon) return refuse(noBoon);

    const edits = tokenEdits(tokens);
    const card: ActionCard = { kind: 'action', actor: { tokenId: actorToken.id, name: actorToken.name }, actionName: cardName(spec), ...unnamedFor(actorToken, unnamedAction(spec, actor.sheet), controllersOf(actorToken, actor.character, roles)), mode, targets: [], undo };
    // A monster's recharge is spent on its token until it is rolled back.
    if (option.recharge) {
      if (actorToken.rechargeSpent?.includes(option.id)) return refuse(RECHARGE_SPENT);
      const index = tokens.findIndex((t) => t?.id === actorToken.id);
      tokens[index] = { ...tokens[index], rechargeSpent: [...(tokens[index].rechargeSpent ?? []), option.id] };
      edits.changed = true;
      // The map goes out again even when only sheets took damage, so the bar shows the button spent.
      if (!edits.changedTokenIds.includes(actorToken.id)) edits.changedTokenIds.push(actorToken.id);
      undo.recharge = { mapId, tokenId: actorToken.id, optionId: option.id };
      card.recharge = { tokenId: actorToken.id, optionId: option.id };
    }

    // The turn: refused when already spent, spent before anything is rolled.
    const turn = await checkAndSpend(campaignId, actorToken, option, {
      attacksPerAction: attacksPerActionFor(actorSheet?.data ?? null, actor.features),
      oncePerTurnCheck: [...onceKeysOf(chosen), ...(grant?.onceKeys ?? [])],
    });
    if (!turn.ok) return turn;
    if (turn.economy) undo.economy = economy = turn.economy;

    const use = new ItemUse(actorSheet, actorToken, chosen, undo);
    const entries = new Map<string, ActionCardTarget>();
    const entryFor = (token: Token) => {
      let entry = entries.get(token.id);
      if (!entry) {
        entry = newEntry(token, sheetOf(token), characters.get(token.id) ?? null, roles);
        entries.set(token.id, entry);
      }
      return entry;
    };
    /** The one creature the action is aimed at, when it is one. */
    const only = () => {
      if (picked.length === 0 || picked.some((p) => p.token.id !== picked[0].token.id)) return undefined;
      const [{ token, distanceFeet }] = picked;
      return { entry: entryFor(token), facts: factsOf(token, sheetOf(token)?.data ?? null), distanceFeet };
    };
    // The actor's sheet once the slot and the concentration are spent.
    const actorNow = actorSheet ? effectiveOf(actorSheet, actorToken).sheet : null;
    const tokenById = (id: string) => picked.find((p) => p.token.id === id)!.token;
    const distanceOf = (id: string) => picked.find((p) => p.token.id === id)!.distanceFeet;
    const attacker = factsOf(actorToken, actorSheet?.data ?? null);
    const magicResistance = (token: Token) => spec.source === 'spell' && actor.character !== null && !sheetOf(token) && hasMagicResistance(token.statBlock);

    if (option.resolution === 'save') {
      const effect = spec.save!;
      const lines = damageLines(spec, undefined, actorNow, slotLevel);
      const cast = castItems(use, spec, slotLevel, only(), rng);
      if (lines.length > 0) card.damageRoll = [...rollLines(withFlat(lines, cast.flat), rng), ...cast.roll(false, rng)];
      const added = [...(lines.length > 0 && spec.damageAddsModifier ? spellcastingOrigin(actorSheet, actorToken, 'damage') : []), ...cast.flatModifiers];
      if (added.length > 0) card.modifiers = added;
      const dc = effect.dc + cast.dc.reduce((sum, d) => sum + d.value, 0);
      card.save = { ability: effect.ability, dc, halfOnSave: effect.halfOnSave };
      if (effect.fullOnSave) card.save.fullOnSave = true;
      const dcField = spec.granted ? spec.granted.dc.field : spec.source === 'spell' ? 'spellcasting.spellSaveDC' : undefined;
      const origin = [
        ...(dcField ? originOf(actor.changes, dcField) : []),
        ...wornOrigin(spec.granted?.dc),
        ...cast.dc.map((d) => ({ ...use.named(d.source), value: d.value })),
      ];
      if (origin.length > 0) card.save.modifiers = origin;
      if (targeting?.kind === 'area') card.area = { ...targeting.area };
      const seen = new Set<string>();
      for (const { token, distanceFeet } of picked) {
        if (seen.has(token.id)) continue;
        seen.add(token.id);
        const entry = entryFor(token);
        if (!affects(token, distanceFeet)) {
          changeHitPoints(entry, token, sheetOf(token), 0, edits, undo);
          continue;
        }
        const own = cast.dcAgainst({ entry, facts: factsOf(token, sheetOf(token)?.data ?? null), distanceFeet });
        addModifiers(entry, own);
        const against = { ...effect, dc: dc + own.reduce((sum, m) => sum + (m.value ?? 0), 0) };
        startSave(entry, token, sheetOf(token), against, magicResistance(token), { target: attacker, distanceFeet }, card, edits, rng);
      }
    } else if (spec.boon) {
      castItems(use, spec, slotLevel, only(), rng);
      giveBoon(spec, actorSheet, picked.map(({ token }) => ({ entry: entryFor(token), sheet: sheetOf(token) })), slotLevel, turn.at, card, undo);
    } else if (option.resolution === 'heal') {
      castItems(use, spec, slotLevel, only(), rng);
      const rolled = rollDice(healingDice(spec, slotLevel) as string, rng).total;
      const gift = spellHealingBonus(actor.features, spec, slotLevel);
      const healing = Math.max(0, rolled + (spec.healing?.addModifier && actorNow ? spellcastingModifier(actorNow) : 0) + (gift?.value ?? 0));
      const seen = new Set<string>();
      for (const { token, distanceFeet } of picked) {
        if (seen.has(token.id)) continue;
        seen.add(token.id);
        const entry = entryFor(token);
        if (!affects(token, distanceFeet)) {
          changeHitPoints(entry, token, sheetOf(token), 0, edits, undo);
          continue;
        }
        entry.healing = healing;
        if (spec.healing?.addModifier) addModifiers(entry, spellcastingOrigin(actorSheet, actorToken, 'healing'));
        if (gift) addModifiers(entry, [{ ...gift, on: 'healing' }]);
        changeHitPoints(entry, token, sheetOf(token), healing, edits, undo);
      }
    } else {
      // Attacks: one roll per ray (or per target), each against that target's AC.
      const lines = damageLines(spec, undefined, actorNow, slotLevel);
      const damageTypes = lines.flatMap((l) => (l.type ? [l.type] : []));
      const origin = specOrigin(spec, actor.changes, undefined, actorSheet, actorToken);
      const items = new AttackItems(use, spec.attack, origin);
      const cast = castItems(use, spec, slotLevel, only(), rng);
      let castDealt = false;
      // Rays may go to several creatures and the mark is on one: the first chosen.
      const cursed = picked[0]?.token.id;
      let rode = false;
      // Beside a masked target whose part tells something, what comes once waits for one players see: where it went would tell too.
      const waits = grant?.tells === true && picked.some((p) => !maskFor(p.token)) ? (token: Token) => maskFor(token) !== undefined : () => false;
      const dealt = new Map<string, number>();
      for (const { token, longRange, distanceFeet } of picked) {
        const entry = entryFor(token);
        const withhold = waits(token);
        const modes: RollMode[] = [mode, longRange ? 'disadvantage' : 'normal'];
        const aim = { target: token, targetSheet: sheetOf(token), distanceFeet, modes, bonus: spec.attackBonus as number, damageTypes, withhold };
        if (!affects(token, distanceFeet, () => items.modeAgainst(aim))) continue;
        let hit = true;
        let critical = false;
        let aimed: Aimed | undefined;
        if (!spec.autoHit) {
          if (longRange) card.disadvantageReason = 'long-range';
          aimed = items.aim(entry, aim);
          const roll = rollAttack(aimed.bonus, aimed.mode, rng);
          const result = { ...roll, ...aimed.land(roll, rng) };
          ({ hit, critical } = result);
          if (spec.rays) entry.attacks = [...(entry.attacks ?? []), result];
          else entry.attack = result;
        }
        if (spec.rays) entry.rays = (entry.rays ?? 0) + 1;
        if (!hit) {
          aimed?.miss();
          continue;
        }
        const brought = aimed?.hit(critical, lines.length > 0);
        // A dart that never misses has no roll for the items to act on; its damage may still follow an ability.
        if (!brought && lines.length > 0) addModifiers(entry, origin('damage'));
        // What the cast itself adds to the damage comes once, with the first hit.
        const first = !castDealt && !withhold;
        if (first) castDealt = true;
        if (first && aimed) aimed.bring(cast.flatModifiers);
        else if (first) addModifiers(entry, cast.flatModifiers);
        const parts = withFlat(lines, (brought?.flat ?? 0) + (first ? cast.flat : 0)).map((line) => {
          const r = rollDamage(line.dice, critical, rng);
          const part: DamagePart = { total: Math.max(0, r.total), breakdown: `${r.breakdown.expression}: ${r.breakdown.formula}` };
          if (line.type) part.type = line.type;
          return part;
        });
        if (token.id === cursed && riders.length > 0 && actorSheet) {
          parts.push(...applyRiders(riders, actorSheet, critical, lines[0]?.type, undo, rng));
          rode = true;
        }
        if (brought) parts.push(...brought.roll(rng));
        if (first) parts.push(...cast.roll(critical, rng));
        if (parts.length === 0) continue;
        entry.damage = [...(entry.damage ?? []), ...parts];
        dealt.set(token.id, 0);
      }
      items.tellApart(entries.values());
      if (!castDealt) cast.missed();
      if (!rode && riders.length > 0) card.ridersUnused = riders.map((r) => r.feature.name);
      // Each target's hits land together; one missed by every ray still shows its hit points.
      for (const entry of entries.values()) {
        const { token, distanceFeet } = picked.find((p) => p.token.id === entry.tokenId)!;
        takeDamage(entry, token, sheetOf(token), entry.damage ?? [], edits, undo, { target: attacker, distanceFeet });
        if (dealt.has(token.id)) dealt.set(token.id, ownDamageTaken(entry.damage));
      }
      // A hit that forces a save: the save's damage is rolled once, and each hit target saves.
      if (spec.onHitSave && dealt.size > 0) {
        const effect = spec.onHitSave;
        card.save = { ability: effect.ability, dc: effect.dc, halfOnSave: effect.halfOnSave };
        if (effect.damage.length > 0) card.damageRoll = rollLines(effect.damage, rng);
        for (const tokenId of dealt.keys()) {
          const token = tokenById(tokenId);
          startSave(entries.get(tokenId)!, token, sheetOf(token), effect, magicResistance(token), { target: attacker, distanceFeet: distanceOf(tokenId) }, card, edits, rng);
        }
      }
      // A draining touch heals its caster by half the damage it dealt itself, not what items and features added.
      if (spec.selfHeal === 'half-damage' && dealt.size > 0) {
        const healing = Math.floor([...dealt.values()].reduce((s, n) => s + n, 0) / 2);
        card.selfHealing = healing;
        const scratch = newEntry(actorToken, actorSheet, actor.character, roles);
        changeHitPoints(scratch, actorToken, actorSheet, healing, edits, undo);
      }
    }
    card.targets = [...entries.values()];
    settleItems(use, card, card.targets.map((entry) => ({ entry, token: tokenById(entry.tokenId), sheet: sheetOf(tokenById(entry.tokenId)) })), edits, rng);
    grant?.settle(card, use);
    marked = await markUsed(campaignId, actorToken.id, use.onceKeys, turn.at, undo);
    // An area catches what the caster cannot see, and any target may be out of another player's sight.
    markSeenBy(card.targets, map, onlookers);

    const actorMask = maskFor(actorToken);
    if (actorMask) card.actor.maskedName = actorMask;
    const player = actingPlayer(actorToken, actor.character, roles);
    if (player) card.actor.userId = player;
    use.finish(card, { attack: spec.autoHit ? undefined : spec.attack, spell: spellOf(spec, slotLevel) });
    if (slotLevel !== undefined) card.slotLevel = slotLevel;
    const extra = spec.save?.extraText ?? spec.onHitSave?.extraText ?? spec.extraText ?? (spec.boon ? spec.description : undefined);
    if (extra) card.extraText = extra;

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

// ---------------------------------------------------------------------------
// Pending saves
// ---------------------------------------------------------------------------

type CardOutcome = { ok: true; card: ActionCard; events?: TriggerEvent[] } | Refusal;

/** Rolls these pending targets' saves on a card held under its lock, applies their damage and stores the card. */
async function rollOnCard(
  tx: Prisma.TransactionClient,
  campaignId: string,
  messageId: string,
  card: ActionCard,
  targets: ActionCardTarget[],
  mode: RollMode,
  rolledBy: 'owner' | 'gm',
  rng: Rng,
) {
  const mapId = card.undo.mapId;
  const edits = await mapTokensTx(tx, mapId);
  const tokenOf = (id: string) => edits.tokens.find((t) => t?.id === id);
  const characters = new Map<string, Character | null>();
  for (const t of targets) {
    const token = tokenOf(t.tokenId);
    characters.set(t.tokenId, token ? await boundCharacterTx(tx, campaignId, token) : null);
  }
  const held = await holdSheetsWithItems(tx, [...characters.values()].map((c) => c?.id).filter((id): id is string => !!id));
  for (const t of targets) {
    const c = characters.get(t.tokenId);
    rollSaveFor(t, tokenOf(t.tokenId), c ? held.get(c.id) ?? null : null, mode, rolledBy, card, edits, rng);
  }
  await writeTokens(tx, mapId, edits);
  const written = await writeSheets(tx, held);
  await tx.message.update({ where: { id: messageId }, data: { metadata: toJson(card) } });
  // What a trigger's own save does fires nothing more.
  const events = card.trigger ? {} : eventsOf(edits, card.actor.tokenId, mapId);
  return { ok: true as const, card, ...events, after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
}

/** A target's player (or the GM) rolls its pending save; its damage enters with the result. */
export async function rollPendingSave(
  campaignId: string,
  requester: Viewer,
  input: { messageId: string; targetTokenId: string; mode: RollMode },
  rng: Rng = defaultRng,
): Promise<CardOutcome> {
  if (requester.role === 'SPECTATOR') return refuse(NOT_YOUR_TOKEN);
  const mode: RollMode = input.mode === 'advantage' || input.mode === 'disadvantage' ? input.mode : 'normal';
  const outcome = await withCardLocked(campaignId, input.messageId, async (tx, card) => {
    const target = card.targets.find((t) => t.tokenId === input.targetTokenId && t.save);
    // A player is told the same whether or not the id is a target they cannot see.
    if (requester.role !== 'GM' && !target?.controllerUserIds?.includes(requester.userId)) return refuse(NOT_YOUR_TOKEN);
    if (!target) return refuse(INVALID_TARGET);
    if (card.undoneAt || target.undoneAt) return refuse(ALREADY_UNDONE);
    if (target.save!.status !== 'pending') return refuse(ALREADY_ROLLED);
    return rollOnCard(tx, campaignId, input.messageId, card, [target], mode, requester.role === 'GM' ? 'gm' : 'owner', rng);
  });
  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  return { ok: true, card: outcome.card, ...(outcome.events ? { events: outcome.events } : {}) };
}

/** The GM rolls every save still pending on a card, each with no advantage picked. */
export async function rollRemainingSaves(
  campaignId: string,
  requester: Viewer,
  input: { messageId: string },
  rng: Rng = defaultRng,
): Promise<CardOutcome> {
  if (requester.role !== 'GM') return refuse(GM_ONLY);
  const outcome = await withCardLocked(campaignId, input.messageId, async (tx, card) => {
    if (card.undoneAt) return refuse(ALREADY_UNDONE);
    const pending = card.targets.filter((t) => t.save?.status === 'pending' && !t.undoneAt);
    if (pending.length === 0) return refuse(ALREADY_ROLLED);
    return rollOnCard(tx, campaignId, input.messageId, card, pending, 'normal', 'gm', rng);
  });
  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  return { ok: true, card: outcome.card, ...(outcome.events ? { events: outcome.events } : {}) };
}

/** The most cards a listing of what waits reads back, of saves and of questions each. */
const PENDING_LIMIT = 200;

/**
 * Every card with a save, or a question of an item that fired, still waiting on
 * this requester (the GM: on anyone), as the requester may read it. A page asks
 * for it on joining, so a prompt from a message older than the chat it loaded
 * still shows. A question only the GM may read can be on a whisper to the GM of
 * the time it was asked: it is listed to whoever is the GM now.
 */
export async function listPendingSaves(
  campaignId: string,
  requester: Viewer,
): Promise<{ messageId: string; card: PlayerActionCard | ActionCard }[]> {
  if (requester.role === 'SPECTATOR') return [];
  const isGm = requester.role === 'GM';
  const read = (type: Prisma.MessageWhereInput, waiting: Prisma.MessageWhereInput) => prisma.message.findMany({
    where: { campaignId, AND: [type, waiting] },
    orderBy: { createdAt: 'desc' },
    take: PENDING_LIMIT,
    select: { id: true, metadata: true, createdAt: true },
  });
  // Read apart, and a player's by who may answer, so neither the questions nor what waits on others fills the limit.
  const [saves, questions] = await Promise.all([
    read({ type: 'CHARACTER_ACTION' }, { metadata: { path: ['targets'], array_contains: [{ save: { status: 'pending' }, ...(isGm ? {} : { controllerUserIds: [requester.userId] }) }] } }),
    read(
      { type: isGm ? { in: ['CHARACTER_ACTION', 'WHISPER'] } : 'CHARACTER_ACTION' },
      { metadata: { path: ['prompts'], array_contains: [{ status: 'open', ...(isGm ? {} : { asked: { controllerUserIds: [requester.userId] } }) }] } },
    ),
  ]);
  const rows = [...new Map([...saves, ...questions].map((row) => [row.id, row])).values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const out: { messageId: string; card: PlayerActionCard | ActionCard }[] = [];
  for (const row of rows) {
    const card = row.metadata as unknown as ActionCard | null;
    if (!card || card.kind !== 'action' || card.undoneAt) continue;
    const waiting = card.targets.some((t) =>
      t.save?.status === 'pending' && !t.undoneAt && (requester.role === 'GM' || t.controllerUserIds?.includes(requester.userId)));
    const asked = card.prompts?.some((p) =>
      p.status === 'open' && (requester.role === 'GM' || (!p.asked.gmOnly && p.asked.controllerUserIds.includes(requester.userId))));
    if (waiting || asked) out.push({ messageId: row.id, card: projectActionCard(card, requester) });
  }
  return out;
}
