/**
 * Short and long rests, taken from the character sheet's side of the table.
 *
 * A short rest gives back the pools that recover on one (`recovers: 'short'`)
 * and a warlock's spell slots, and spends the hit dice asked for, each healing
 * its roll plus Constitution. A long rest gives back hit points up to the
 * maximum, zeroes temporary hit points, every slot and pool, half the hit dice
 * (at least one) of each pool, and ends every running state with its condition
 * on the character's tokens on the current map, and concentration with its
 * mark on every map; a short one ends a concentration known to last less than
 * an hour. Either gives back the uses of
 * library items' effects that recharge on it, and then the items worn do what
 * they do at the end of a rest (restEffects.ts). Neither is possible while a
 * fight is on. One card is posted per rest, listing for each character what
 * came back, and it records the sheets as they were so the GM can undo it. Who
 * does not control a character reads no item of it and no exact hit points, and
 * of a masked or hidden one only that something rested (actionCard.ts).
 */

import { prisma } from '../config/database';
import { toJson } from '../utils/prisma-json';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import logger from '../utils/logger';
import { whisperGm } from './gmWhisper';
import { characterInCampaign } from '../utils/characterCampaign';
import { getState } from '../websocket/initiativeState';
import { rechargeItems } from '../rules/effects/recharge';
import { heldUnderAnHour } from '../rules/effects/spellBoons';
import type { LibraryEffects } from '../rules/effects/types';
import type { Item } from '../utils/inventory';
import type { ItemEffect } from '../utils/itemEffects';
import type { RollResult } from '../utils/dice-parser';
import { poolMaximum, rollHitDie, type HitDicePool } from '../utils/hitDice';
import { extractCharacterHp } from '../utils/characterHp';
import { deathSavesOver } from '../utils/deathSaves';
import { applyHpDelta } from '../websocket/handlers/characters';
import type { Rng } from '../rules/actions/types';
import { resourcePools, stateNameOf, type ActorFeature } from '../rules/actions/features';
import type { ActionCard, Viewer } from '../rules/actions/actionCard';
import { NOT_YOUR_TOKEN, afterCommit, announce, chatName, controllersOf, inMapLock, mapTokensTx, maskFor, refuse, rolesIn, writeSheets, writeTokens, type HeldSheet, type Refusal, type Sheet, setCondition } from './actionResolver/common';
import type { Token } from '../websocket/shared';
import { featuresFor } from './actionResolver/catalogueFor';
import { endConcentration } from './actionResolver/concentration';
import { effectiveOf, holdSheetsWithItems } from './actionResolver/itemEffects';
import { fireOnRest } from './actionResolver/restEffects';
import { spentItemUses } from './actionResolver/restUndo';

export const COMBAT_REFUSAL = 'Não dá para descansar durante o combate.';
const NOT_FOUND_CHARACTER = 'Personagem não encontrado.';
const NOT_FIFTH_EDITION = 'Só fichas de D&D 5e descansam aqui.';
const SPECTATOR = 'Espectadores não podem usar ações.';
const NO_HIT_DICE = 'Não restam dados de vida para gastar.';
const HIT_DICE_SHORT_ONLY = 'Dados de vida só são gastos no descanso curto.';
const HIT_DIE_UNREADABLE = 'Não dá para rolar esse dado de vida: confira o dado na ficha.';

export type RestOutcome = { ok: true; messageId: string; card: ActionCard } | Refusal;

/** Whether a sheet is a warlock's: its origin class is "bruxo", or the class is named so (ignoring accents and case). */
function isWarlock(sheet: Sheet): boolean {
  const plain = (s: unknown) => (typeof s === 'string' ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim() : '');
  return sheet.origin?.class?.slug === 'bruxo' || plain(sheet.class) === 'bruxo';
}

/** The parts of a sheet a rest may change, as they are, for the undo. */
function snapshot(sheet: Sheet): Record<string, unknown> {
  const before: Record<string, unknown> = {};
  if (sheet.hp) before.hp = structuredClone(sheet.hp);
  if (sheet.deathSaves) before.deathSaves = structuredClone(sheet.deathSaves);
  if (sheet.spellcasting?.slots) before.spellcasting = { slots: structuredClone(sheet.spellcasting.slots) };
  if (sheet.featureUses) before.featureUses = structuredClone(sheet.featureUses);
  if (sheet.hitDice) before.hitDice = structuredClone(sheet.hitDice);
  if (sheet.activeStates) before.activeStates = structuredClone(sheet.activeStates);
  if (sheet.activeSpells) before.activeSpells = structuredClone(sheet.activeSpells);
  const itemUses = spentItemUses(sheet);
  if (Object.keys(itemUses).length > 0) before.itemUses = itemUses;
  return before;
}

/** Hit dice to spend in a short rest: how many, of which pool of whom. */
export interface HitDiceSpend {
  characterId: string;
  index: number;
  count: number;
}

/** Spends hit dice of a held sheet and heals what they roll, up to the maximum; returns the words for the card and the rolls, or why it cannot. */
export function spendHitDice(held: HeldSheet, spends: HitDiceSpend[], rng?: Rng): { came: string; rolls: RollResult[] } | Refusal {
  const pools = (Array.isArray(held.data.hitDice) ? [...held.data.hitDice] : []) as HitDicePool[];
  const con = effectiveOf(held).sheet.stats?.constitution?.modifier ?? 0;
  const rolls: { healed: number; text: string; roll: RollResult }[] = [];
  for (const { index, count } of spends) {
    const pool = pools[index];
    const remaining = typeof pool?.remaining === 'number' ? pool.remaining : 0;
    if (count > remaining) return refuse(NO_HIT_DICE);
    for (let i = 0; i < count; i++) {
      const roll = rollHitDie(pool, con, rng);
      if (!roll) return refuse(HIT_DIE_UNREADABLE);
      rolls.push(roll);
    }
    pools[index] = { ...pool, remaining: remaining - count };
  }
  const system = held.character.gameSystem;
  const before = extractCharacterHp(system, held.data as Record<string, unknown>)?.current ?? 0;
  const applied = applyHpDelta(system, held.data, rolls.reduce((sum, r) => sum + r.healed, 0));
  if ('error' in applied) return refuse(applied.error);
  held.data = { ...(applied.data as Sheet), hitDice: pools as Sheet['hitDice'] };
  held.changed = true;
  if (applied.hp.current !== before) held.hpChanged = true;
  return { came: `recuperou ${applied.hp.current - before} PV (${rolls.map((r) => r.text).join('; ')})`, rolls: rolls.map((r) => r.roll) };
}

/** The name a pool goes by on the card: the feature that declares it. */
function poolLabel(features: ActorFeature[], key: string): string {
  const declaring = features.filter((f) => (f.action.resources ?? []).some((r) => r.key === key));
  return (declaring.find((f) => f.action.key === key) ?? declaring[0])?.name ?? key;
}

/** One thing a rest did. What only the owner and the GM read has the words the others get in `told`, if any. */
type Came = string | { own: string; told?: string };

/** A character's line: whole, for its owner and the GM, and as the others read it, where an exact number or an item is left out. */
function restLines(name: string, came: Came[], extra: string[]): { own: string; told: string } {
  const own = came.map((c) => (typeof c === 'string' ? c : c.own));
  const told = came.flatMap((c) => (typeof c === 'string' ? c : c.told ?? []));
  // With only an extra line to say, "nothing came back" is left unsaid.
  const lines = (parts: string[], none: string) =>
    [...(parts.length > 0 || extra.length === 0 ? [`${name}: ${parts.length > 0 ? parts.join(', ') : none}`] : []), ...extra].join('\n');
  return { own: lines(own, 'nada a recuperar'), told: lines(told, 'descansou') };
}

const RATION_SLUG = 'racoes-de-viagem-1-dia';

const plain = (s: unknown): string => (typeof s === 'string' ? s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim() : '');

/**
 * Eats one ration from a held sheet: the first item with the travel-rations
 * slug, else the first whose plain name starts with "racao" or "racoes" (one
 * with none left is passed over). An item eaten down to 0 stays in the list at 0,
 * as a spent stack of ammunition does. Gives the item an id when it has none.
 * Returns what was eaten, for the undo, or null when there was nothing to eat.
 */
function eatRation(held: HeldSheet): NonNullable<ActionCard['undo']['rations']>[number] | null {
  type Item = { id?: string; name?: string; quantity?: number; compendiumRef?: { bookId: string; type?: string; slug: string } };
  const items = (Array.isArray(held.data.inventory) ? held.data.inventory : []) as Item[];
  const left = (i: Item) => (i.quantity ?? 1) > 0;
  const stack = items.find((i) => i.compendiumRef?.slug === RATION_SLUG && left(i)) ?? items.find((i) => /^(racao|racoes)/.test(plain(i.name)) && left(i));
  if (!stack) return null;
  if (!stack.id) stack.id = `inv-${randomUUID().slice(0, 8)}`;
  stack.quantity = (stack.quantity ?? 1) - 1;
  held.changed = true;
  return { characterId: '', itemId: stack.id, name: stack.name ?? '', ...(stack.compendiumRef ? { compendiumRef: stack.compendiumRef } : {}), amount: 1 };
}

const inventoryOf = (held: HeldSheet): Item[] => (Array.isArray(held.data.inventory) ? (held.data.inventory as Item[]) : []);

/** The library items with uses spent on any of the sheets, by id; no query when there are none. */
async function spentLibrary(tx: Prisma.TransactionClient, campaignId: string, sheets: HeldSheet[]): Promise<Map<string, LibraryEffects>> {
  const spent = sheets.flatMap(inventoryOf).filter((i) => typeof i?.campaignItemId === 'string' && i.effectUses && Object.keys(i.effectUses).length > 0);
  if (spent.length === 0) return new Map();
  const rows = await tx.campaignItem.findMany({
    where: { campaignId, id: { in: [...new Set(spent.map((i) => i.campaignItemId as string))] } },
    select: { id: true, name: true, requiresAttunement: true, effects: true },
  });
  return new Map(rows.map((row) => [row.id, { ...row, effects: (Array.isArray(row.effects) ? row.effects : []) as unknown as ItemEffect[] }]));
}

/** Gives back the library items' uses that recharge on this rest; returns the items by name, and what each effect holds. */
function restItems(held: HeldSheet, library: Map<string, LibraryEffects>, kind: 'short' | 'long'): { names: string[]; usesMax: Record<string, number> } {
  const after = rechargeItems(inventoryOf(held), library, kind);
  if (after.changed) {
    held.data.inventory = after.inventory;
    held.changed = true;
  }
  return after;
}

/** Gives back what the rest gives to one held sheet; returns what came back, in words, and the states ended. */
function rest(held: HeldSheet, features: ActorFeature[], kind: 'short' | 'long'): { came: Came[]; ended: ActorFeature[] } {
  const sheet = held.data;
  const came: Came[] = [];
  const long = kind === 'long';

  if (long && sheet.hp && typeof sheet.hp.maximum === 'number') {
    const max = sheet.hp.maximum;
    const temp = typeof sheet.hp.temporary === 'number' ? sheet.hp.temporary : 0;
    if (sheet.hp.current !== max || temp > 0) {
      sheet.deathSaves = deathSavesOver('FIFTH_EDITION', sheet, sheet.hp.current ?? max, max).deathSaves;
      sheet.hp = { ...sheet.hp, current: max, temporary: 0 };
      held.changed = held.hpChanged = true;
      came.push({ own: `PV ${max}/${max}`, told: 'PV no máximo' });
    }
  }

  const slots = sheet.spellcasting?.slots as Record<string, { total: number; expended: number }> | undefined;
  if (slots && (long || isWarlock(sheet))) {
    let any = false;
    const next: typeof slots = {};
    for (const [level, slot] of Object.entries(slots)) {
      if (slot && slot.expended > 0) any = true;
      next[level] = slot && slot.expended > 0 ? { ...slot, expended: 0 } : slot;
    }
    if (any) {
      sheet.spellcasting = { ...sheet.spellcasting, slots: next } as Sheet['spellcasting'];
      held.changed = true;
      came.push('Espaços de magia');
    }
  }

  const pools = resourcePools(features, effectiveOf(held).sheet);
  const uses = { ...(sheet.featureUses ?? {}) };
  let usesChanged = false;
  for (const [key, pool] of Object.entries(pools)) {
    if (pool.spent <= 0 || (!long && pool.recovers !== 'short')) continue;
    delete uses[key];
    usesChanged = true;
    came.push(`${poolLabel(features, key)} ${pool.max}/${pool.max}`);
  }
  if (long && sheet.featureUses && Object.keys(uses).length > 0) {
    // Whatever else is spent (a pool the books no longer declare) is given back too.
    for (const key of Object.keys(uses)) delete uses[key];
    usesChanged = true;
  }
  if (usesChanged) {
    sheet.featureUses = uses;
    held.changed = true;
  }

  if (long && Array.isArray(sheet.hitDice)) {
    let gained = 0;
    sheet.hitDice = sheet.hitDice.map((pool) => {
      const max = poolMaximum(pool);
      if (max === null) return pool;
      const remaining = typeof pool.remaining === 'number' ? pool.remaining : 0;
      const back = Math.min(Math.max(1, Math.floor(max / 2)), Math.max(0, max - remaining));
      if (back <= 0) return pool;
      gained += back;
      return { ...pool, remaining: remaining + back };
    });
    if (gained > 0) {
      held.changed = true;
      came.push(`Dados de vida +${gained}`);
    }
  }

  // One that lasts hours goes on through a short rest.
  const over = (sheet.activeSpells ?? []).filter((s) => long || s.lasts !== 'rest');
  if (over.length > 0) {
    sheet.activeSpells = sheet.activeSpells!.filter((s) => !over.includes(s));
    held.changed = true;
    for (const spell of over) came.push(`fim de ${spell.name}`);
  }

  const ended: ActorFeature[] = [];
  if (long && Array.isArray(sheet.activeStates) && sheet.activeStates.length > 0) {
    const running = new Set(sheet.activeStates);
    ended.push(...features.filter((f) => running.has(f.id)));
    sheet.activeStates = [];
    held.changed = true;
    for (const f of ended) came.push(`fim de ${stateNameOf(f)}`);
  }
  return { came, ended };
}

/**
 * A rest for the named characters: a player's own, the GM's any of the
 * campaign's. Refused while a fight is on. `hitDice` are spent in a short
 * rest. Posts one card.
 */
export async function takeRest(campaignId: string, requester: Viewer, characterIds: string[], kind: 'short' | 'long', hitDice: HitDiceSpend[] = [], rng?: Rng): Promise<RestOutcome> {
  if (requester.role === 'SPECTATOR') return refuse(SPECTATOR);
  const ids = [...new Set(characterIds)];
  if (ids.length === 0 || hitDice.some((h) => !ids.includes(h.characterId))) return refuse(NOT_FOUND_CHARACTER);
  if (hitDice.length > 0 && kind !== 'short') return refuse(HIT_DICE_SHORT_ONLY);

  const characters = await prisma.character.findMany({ where: { id: { in: ids } } });
  if (characters.length !== ids.length) return refuse(NOT_FOUND_CHARACTER);
  for (const c of characters) {
    if (!(await characterInCampaign(c, campaignId))) return refuse(NOT_FOUND_CHARACTER);
    if (c.gameSystem !== 'FIFTH_EDITION') return refuse(NOT_FIFTH_EDITION);
    if (requester.role !== 'GM' && c.userId !== requester.userId) return refuse(NOT_YOUR_TOKEN);
  }
  if (getState(campaignId).active) return refuse(COMBAT_REFUSAL);

  // What each character's class gives it, read from the books once; the sheet itself is read afresh under its lock.
  const features = new Map<string, ActorFeature[]>();
  for (const c of characters) features.set(c.id, await featuresFor(campaignId, c.data as unknown as Sheet));
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true, detailLevel: true } });
  const mapId = campaign?.currentMapId ?? undefined;
  const faithful = campaign?.detailLevel === 'FAITHFUL';
  const roles = await rolesIn(campaignId);

  const outcome = await inMapLock(mapId, async (tx) => {
    const held = await holdSheetsWithItems(tx, ids);
    if (held.size !== ids.length) return refuse(NOT_FOUND_CHARACTER);
    const edits = await mapTokensTx(tx, mapId);
    const undo: ActionCard['undo'] = { mapId, hp: [], sheets: [] };
    const parts: NonNullable<ActionCard['rest']> = [];
    const conditions: { tokenId: string; name: string }[] = [];
    const hungry: string[] = [];
    const prompts: NonNullable<ActionCard['prompts']> = [];
    const library = await spentLibrary(tx, campaignId, [...held.values()]);

    for (const id of ids) {
      const sheet = held.get(id)!;
      const before = snapshot(sheet.data);
      const { came, ended } = rest(sheet, features.get(id) ?? [], kind);
      if (kind === 'long' || heldUnderAnHour(sheet.data.concentratingOn)) {
        const on = sheet.data.concentratingOn?.name;
        endConcentration(edits.tokens.find((t) => t?.characterId === id)?.id ?? '', sheet, edits, undo);
        if (on) came.push(`fim da concentração em ${on}`);
      }
      const spends = hitDice.filter((h) => h.characterId === id);
      if (spends.length > 0) {
        const spent = spendHitDice(sheet, spends, rng);
        if ('ok' in spent) return spent;
        came.unshift(spent.came);
      }
      const items = restItems(sheet, library, kind);
      const token = edits.tokens.find((t) => t?.characterId === id);
      const fired = fireOnRest(sheet, token, kind, roles, edits, rng);
      came.push(...[...items.names.map((name) => `${name}: cargas`), ...fired.came].map((own) => ({ own })));
      prompts.push(...fired.prompts);
      const { hp: _hp, ...after } = snapshot(sheet.data);
      const usesMax = Object.fromEntries(Object.entries(resourcePools(features.get(id) ?? [], effectiveOf(sheet).sheet)).map(([key, pool]) => [key, pool.max]));
      const entry: NonNullable<ActionCard['undo']['sheets']>[number] = { characterId: id, before, after, usesMax: { ...usesMax, ...items.usesMax } };
      if (sheet.hpChanged && sheet.data.hp) entry.hpAfter = { current: sheet.data.hp.current, temp: sheet.data.hp.temporary ?? 0 };
      else delete before.hp;
      undo.sheets!.push(entry);
      const eaten = faithful && kind === 'long' ? eatRation(sheet) : undefined;
      if (eaten) {
        came.push('comeu 1 ração');
        (undo.rations ??= []).push({ ...eaten, characterId: id });
      }
      const { name } = sheet.character;
      if (eaten === null) hungry.push(name);
      const masked = token && maskFor(token);
      parts.push({
        name,
        label: chatName(name, masked),
        ...(masked ? { maskedName: masked } : {}),
        ...(token ? { tokenId: token.id } : {}),
        controllerUserIds: controllersOf(token ?? ({ id: '' } as Token), sheet.character, roles),
        ...restLines(name, came, eaten === null ? [`${name} ficou sem ração.`] : []),
      });
      // The conditions the ended states showed, taken off this character's tokens.
      for (const token of [...edits.tokens]) {
        if (token?.characterId !== id) continue;
        for (const f of ended) {
          const name = stateNameOf(f);
          if (!Array.isArray(token.conditions) || !token.conditions.includes(name)) continue;
          setCondition(edits, token.id, name, false);
          conditions.push({ tokenId: token.id, name });
        }
      }
    }
    if (conditions.length > 0) undo.conditions = conditions;

    const card: ActionCard = {
      kind: 'action',
      actor: { tokenId: parts.find((p) => p.tokenId)?.tokenId ?? '', name: parts.map((p) => p.name).join(', '), userId: requester.userId },
      actionName: kind === 'short' ? 'Descanso curto' : 'Descanso longo',
      mode: 'normal',
      targets: [],
      extraText: parts.map((p) => p.own).join('\n'),
      rest: parts,
      ...(prompts.length > 0 ? { prompts } : {}),
      undo,
    };
    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    const message = await tx.message.create({
      data: { campaignId, userId: requester.userId, type: 'CHARACTER_ACTION', content: `${parts.map((p) => p.label).join(', ')}: ${card.actionName}`, metadata: toJson(card) },
      select: { id: true },
    });
    return { ok: true as const, messageId: message.id, card, hungry, after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
  });

  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  // One whisper for the whole rest, naming everyone who had no ration; a failure to send it never undoes the rest.
  if (outcome.hungry.length > 0) {
    try { await whisperGm(campaignId, `Sem ração no descanso: ${outcome.hungry.join(', ')}.`); } catch (error) { logger.warn('Could not whisper the GM about rations', { err: error, campaignId }); }
  }
  return { ok: true, messageId: outcome.messageId, card: outcome.card };
}
