/**
 * The 5e inventory on the server: what each item is (from the compendium
 * entry its `compendiumRef` points at), equipping and stowing items in the
 * body slots, and opening a pack into its items.
 *
 * Equipping holds the character's row like the action resolver's held sheets,
 * so two changes to one character at once both land. The armour class follows
 * by difference (rules/inventory/equip.ts). In a Faithful campaign, during an
 * active fight in which the character has a token, the change is only allowed
 * on that token's turn and costs what the rules say: the first weapon drawn or
 * stowed in a turn is free, each further one and a shield take the action, and
 * body armour is refused. The spend is checked and taken under the campaign's
 * combat lock, inside the row's transaction (row first, then combat, the order
 * the resolver takes them in).
 */

import { randomUUID } from 'crypto';
import logger from '../utils/logger';
import type { CampaignItem, Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../config/database';
import { readTokens, toJson } from '../utils/prisma-json';
import { characterInCampaign, mayReadCharacter } from '../utils/characterCampaign';
import { acAfter, fitsSlot, handFor, planEquip, worn, type EquipSheet, type ItemFacts } from '../rules/inventory/equip';
import { ammoBundleSize, normalizeInventory, wornSlotsForSlug, type InventoryHints, type InventorySlot, type Item, type ItemKind, type SheetLike } from '../utils/inventory';
import { freshSpend, getState, setState, withCombatLock, type TurnSpend } from '../websocket/initiativeState';
import { resendInitiative } from '../websocket/handlers/initiative';
import { REFUSAL_MESSAGES, applySpend, canSpend } from '../utils/turnEconomy';
import type { ActionCard, Viewer } from '../rules/actions/actionCard';
import { SHEET_LIST_MAX } from '../validators/game-systems/sheetLimits';
import type { ArmourFacts } from '../rules/effects/types';
import { enabledBookIds } from '../compendium/campaignBooks';
import { attackRowFor, rangesInFeet, refitAttackRows, withWeaponRow, type AttackRow, type RowBase, type LibraryWeaponData, type LibraryWeaponSheet } from '../rules/inventory/libraryWeapon';
import { MAX_ATTUNED } from '../rules/inventory/libraryFields';
import { ITEM_KINDS, slotsForKind, type LibraryItemKind } from '../utils/itemEffects';
import { GM_ONLY, NO_CHARACTER, noticeRecipient, sendNotice } from './gmNotice';
import { addToStack } from './actionResolver/ammunition';
import { givesLight, syncItemLight } from './itemLight';
import { NOT_YOUR_TOKEN, holdSheets, refuse, writeSheets, type Refusal, type Sheet } from './actionResolver/common';

export const ARMOUR_IN_COMBAT = 'Leva minutos para vestir ou tirar armadura.';
export const NO_PACK_CONTENTS = 'Esse pacote não tem conteúdo conhecido.';
export const ITEM_NOT_FOUND = 'Item não encontrado.';
export const PACK_DOES_NOT_FIT = 'O conteúdo do pacote não cabe na mochila.';
export const WRONG_SLOT = 'Esse item não vai nesse espaço.';
const NOT_FOUND_CHARACTER = 'Personagem não encontrado.';
const NOT_FIFTH_EDITION = 'Só fichas de D&D 5e têm inventário com espaços.';

/** The entry types an inventory item can point at, in the order a slug shared by two is read. */
const ITEM_TYPES = ['weapon', 'armor', 'pack', 'gear', 'tool', 'magicItem'] as const;

interface Entry {
  bookId: string;
  type: string;
  slug: string;
  name: string;
  data: Record<string, unknown>;
}

/** A campaign library item an inventory entry names, with the compendium entries it is built on. */
interface LibraryItem {
  kind: LibraryItemKind;
  /** As the library says now (an entry's own flag is the copy made when it was given). */
  requiresAttunement?: boolean;
  weapon?: Entry;
  armor?: Entry;
}

/** What the compendium says about a set of items, keyed `bookId/slug`. */
interface Known {
  entries: Map<string, Entry>;
  /** `bookId/slug` of every gear entry some weapon of its book fires. */
  ammo: Set<string>;
  /** The library items the inventory names, by id (archived ones included). */
  library: Map<string, LibraryItem>;
}

type Db = PrismaClient | Prisma.TransactionClient;

type Ref = { bookId?: unknown; slug?: unknown } | undefined;

const keyOf = (ref: Ref): string | null =>
  typeof ref?.bookId === 'string' && typeof ref?.slug === 'string' ? `${ref.bookId}/${ref.slug}` : null;

function plain(text: unknown): string {
  return typeof text === 'string' ? text.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() : '';
}

const hasProperty = (entry: Entry | undefined, property: string): boolean =>
  Array.isArray(entry?.data.properties) && (entry!.data.properties as unknown[]).some((p) => plain(p) === property);

const isLibraryKind = (kind: string): kind is LibraryItemKind => (ITEM_KINDS as readonly string[]).includes(kind);

/** What decides how a library item behaves on a body. */
export interface LibraryItemRules {
  id: string;
  kind: string;
  baseWeaponRef: unknown;
  baseArmorRef: unknown;
  requiresAttunement?: boolean;
}

/**
 * The library items of `campaignId` the inventory names, and the compendium
 * weapon or armour each is built on. Another campaign's item, or any item for
 * a character with no campaign, is not read: such an entry is a plain one.
 */
async function lookUpLibrary(items: Item[], campaignId: string | null, db: Db): Promise<Map<string, LibraryItem>> {
  const ids = [...new Set(items.map((i) => i?.campaignItemId).filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0 || !campaignId) return new Map();
  const rows = await db.campaignItem.findMany({
    where: { id: { in: ids }, campaignId },
    select: { id: true, kind: true, baseWeaponRef: true, baseArmorRef: true, requiresAttunement: true },
  });
  return libraryFrom(rows, db);
}

/** Library items as they behave, from their rows. */
async function libraryFrom(rows: LibraryItemRules[], db: Db): Promise<Map<string, LibraryItem>> {
  const library = new Map<string, LibraryItem>();
  const bases: { type: 'weapon' | 'armor'; bookId: string; slug: string }[] = [];
  for (const row of rows) {
    const weapon = row.baseWeaponRef as Ref;
    const armor = row.baseArmorRef as Ref;
    if (keyOf(weapon)) bases.push({ type: 'weapon', bookId: weapon!.bookId as string, slug: weapon!.slug as string });
    if (keyOf(armor)) bases.push({ type: 'armor', bookId: armor!.bookId as string, slug: armor!.slug as string });
  }
  const found = bases.length === 0 ? [] : await db.compendiumEntry.findMany({
    where: { OR: bases },
    select: { bookId: true, type: true, slug: true, name: true, data: true },
  });
  const base = (type: string, ref: Ref): Entry | undefined => {
    const row = found.find((e) => e.type === type && `${e.bookId}/${e.slug}` === keyOf(ref));
    return row ? { ...row, data: (row.data ?? {}) as Record<string, unknown> } : undefined;
  };
  for (const row of rows) {
    library.set(row.id, {
      kind: isLibraryKind(row.kind) ? row.kind : 'other',
      requiresAttunement: row.requiresAttunement,
      weapon: base('weapon', row.baseWeaponRef as Ref),
      armor: base('armor', row.baseArmorRef as Ref),
    });
  }
  return library;
}

/** The entries the items point at, and which gear is ammunition, from any book (turning a book off removes nothing on a sheet). */
async function lookUp(items: Item[], campaignId: string | null, db: Db = prisma): Promise<Known> {
  const entries = new Map<string, Entry>();
  const ammo = new Set<string>();
  const library = await lookUpLibrary(items, campaignId, db);
  const refs = items.map((i) => i?.compendiumRef).filter((r): r is { bookId: string; slug: string } => keyOf(r) !== null);
  if (refs.length === 0) return { entries, ammo, library };
  const rows = await db.compendiumEntry.findMany({
    where: { type: { in: [...ITEM_TYPES] }, OR: refs.map((r) => ({ bookId: r.bookId, slug: r.slug })) },
    select: { bookId: true, type: true, slug: true, name: true, data: true },
  });
  rows.sort((a, b) => ITEM_TYPES.indexOf(a.type as never) - ITEM_TYPES.indexOf(b.type as never));
  for (const row of rows) {
    const key = `${row.bookId}/${row.slug}`;
    if (!entries.has(key)) entries.set(key, { ...row, data: (row.data ?? {}) as Record<string, unknown> });
  }
  const books = [...new Set(refs.map((r) => r.bookId))];
  const weapons = await db.compendiumEntry.findMany({ where: { type: 'weapon', bookId: { in: books } }, select: { bookId: true, data: true } });
  for (const w of weapons) {
    const fires = (w.data as { ammunition?: unknown } | null)?.ammunition;
    if (typeof fires === 'string' && fires) ammo.add(`${w.bookId}/${fires}`);
  }
  return { entries, ammo, library };
}

function libraryOf(known: Known, item: Item): LibraryItem | undefined {
  return typeof item?.campaignItemId === 'string' ? known.library.get(item.campaignItemId) : undefined;
}

/** What a library kind is in the body slots. */
function libraryKind(kind: LibraryItemKind): ItemKind {
  switch (kind) {
    case 'weapon':
    case 'staff':
      return 'weapon';
    case 'armor':
      return 'armor';
    case 'shield':
      return 'shield';
    default:
      return slotsForKind(kind).length > 0 ? 'worn' : 'other';
  }
}

/** The compendium entry whose rules the item follows: a library item's base, else the entry it points at. */
function rulesEntryOf(known: Known, item: Item): Entry | undefined {
  const lib = libraryOf(known, item);
  if (!lib) return entryOf(known, item);
  const kind = libraryKind(lib.kind);
  return kind === 'weapon' ? lib.weapon : kind === 'armor' ? lib.armor : undefined;
}

function entryOf(known: Known, item: Item): Entry | undefined {
  const key = keyOf(item?.compendiumRef);
  return key ? known.entries.get(key) : undefined;
}

const needsAttunement = (entry: Pick<Entry, 'type' | 'data'> | undefined): boolean => entry?.type === 'magicItem' && entry.data.attunement === true;

function kindOf(known: Known, item: Item): ItemKind {
  const lib = libraryOf(known, item);
  if (lib) return libraryKind(lib.kind);
  const entry = entryOf(known, item);
  switch (entry?.type) {
    case 'weapon':
      return 'weapon';
    case 'armor':
      return entry.data.category === 'shield' ? 'shield' : 'armor';
    case 'gear':
      return known.ammo.has(`${entry.bookId}/${entry.slug}`) ? 'ammo' : 'other';
    case 'pack':
      return 'pack';
    case 'magicItem':
      return wornSlotsForSlug(entry.slug).length > 0 ? 'worn' : 'other';
    default:
      return 'other';
  }
}

function hintsFrom(known: Known): InventoryHints {
  return {
    kindOf: (item) => kindOf(known, item),
    twoHanded: (item) => kindOf(known, item) === 'weapon' && hasProperty(rulesEntryOf(known, item), 'duas maos'),
    slotsFor: (item) => {
      const lib = libraryOf(known, item);
      return lib ? (slotsForKind(lib.kind) as InventorySlot[]) : null;
    },
    needsAttunement: (item) => !libraryOf(known, item) && needsAttunement(entryOf(known, item)),
  };
}

/** What equip.ts needs about each item; total, so an unknown item is a plain one-handed thing. */
function factsFrom(known: Known): (item: Item) => ItemFacts {
  return (item) => {
    const kind = kindOf(known, item);
    const entry = rulesEntryOf(known, item);
    const lib = libraryOf(known, item);
    const facts: ItemFacts = {
      kind: kind === 'pack' ? 'other' : kind,
      twoHanded: kind === 'weapon' && hasProperty(entry, 'duas maos'),
      versatile: kind === 'weapon' && hasProperty(entry, 'versatil'),
      ...(kind === 'worn' ? { wornSlots: lib ? slotsForKind(lib.kind) : wornSlotsForSlug(entry?.slug) } : {}),
    };
    const d = entry?.data;
    if (kind === 'armor' && d && (d.category === 'light' || d.category === 'medium' || d.category === 'heavy') && typeof d.baseAc === 'number') {
      facts.armor = {
        category: d.category,
        baseAc: d.baseAc,
        addDex: d.addDex === true,
        ...(typeof d.maxDex === 'number' ? { maxDex: d.maxDex } : {}),
      };
    }
    return facts;
  };
}

/** The body armour and shield worn, for the armour class an item's effect on an ability changes. */
export async function armourWorn(campaignId: string, inventory: Item[], db: Db = prisma): Promise<ArmourFacts> {
  const items = inventory.filter((i) => i?.slot === 'armor' || i?.slot === 'off');
  const { body, shield } = worn(items, factsFrom(await lookUp(items, campaignId, db)));
  return { body, shield };
}

/** The sheet as it is stored: every item with an id and a slot, ammunition in units, attacks linked and their ranges in feet, whatever books are on. */
export async function normalizedSheet<T extends SheetLike>(campaignId: string | null, sheet: T): Promise<T> {
  if (!sheet || typeof sheet !== 'object' || !Array.isArray(sheet.inventory)) return sheet;
  return normalizedWith(await lookUp(sheet.inventory, campaignId), sheet);
}

/** normalizedSheet with what the compendium and the library say already read. */
function normalizedWith<T extends SheetLike>(known: Known, sheet: T): T {
  const next = normalizeInventory(sheet, hintsFrom(known));
  const rows = (next as { attacks?: unknown }).attacks;
  if (!Array.isArray(rows)) return next;
  const items = new Map((next.inventory ?? []).map((i) => [i.id, i]));
  const attacks = rangesInFeet(rows as AttackRow[], (id) => {
    const item = items.get(id);
    const metres = item && libraryOf(known, item)?.weapon?.data.normalRange;
    return typeof metres === 'number' ? metres : undefined;
  });
  return attacks === rows ? next : { ...next, attacks };
}

/** The character, when the requester may change it: the owner or the GM, a 5e sheet of this campaign. */
async function characterToChange(campaignId: string, requester: Viewer, characterId: string): Promise<Refusal | null> {
  if (requester.role === 'SPECTATOR') return refuse(NOT_YOUR_TOKEN);
  const character = await prisma.character.findUnique({ where: { id: characterId } });
  if (!character || !(await characterInCampaign(character, campaignId))) return refuse(NOT_FOUND_CHARACTER);
  if (requester.role !== 'GM' && character.userId !== requester.userId) return refuse(NOT_YOUR_TOKEN);
  if (character.gameSystem !== 'FIFTH_EDITION') return refuse(NOT_FIFTH_EDITION);
  return null;
}

/** The character's tokens in the campaign's fight, read off the maps the combatants stand on. */
async function tokensInFight(campaignId: string, characterId: string): Promise<Set<string>> {
  const state = getState(campaignId);
  const ids = new Set(state.combatants.filter((c) => c.characterId === characterId).map((c) => c.tokenId));
  const mapIds = [...new Set(state.combatants.map((c) => c.mapId).filter(Boolean))];
  if (mapIds.length === 0) return ids;
  const maps = await prisma.map.findMany({ where: { id: { in: mapIds }, campaignId }, select: { tokens: true } });
  for (const map of maps) for (const t of readTokens(map.tokens)) if (t?.characterId === characterId) ids.add(t.id);
  return ids;
}

/** What one equip took from a turn, to give back if the change is then not stored. */
interface FightSpend {
  tokenId: string;
  round: number;
  before: TurnSpend;
}

/**
 * Check and take the Faithful fight's cost of a change. Nothing is charged
 * outside an active fight, or for a character with no token in it.
 */
function chargeFight(
  campaignId: string,
  tokenIds: Set<string>,
  plan: { handMoves: number; shieldMoved: boolean; armorMoved: boolean },
): Promise<{ ok: true; spent?: FightSpend } | Refusal> {
  return withCombatLock(campaignId, (state): { ok: true; spent?: FightSpend } | Refusal => {
    if (!state.active) return { ok: true };
    const mine = state.combatants.filter((c) => tokenIds.has(c.tokenId));
    if (mine.length === 0) return { ok: true };
    const current = mine.find((c) => c.tokenId === state.currentTokenId);
    if (!current) return refuse(REFUSAL_MESSAGES['not-your-turn']);
    if (plan.armorMoved) return refuse(ARMOUR_IN_COMBAT);
    const before = state.spend[current.tokenId] ?? freshSpend();
    const used = before.objectInteractions ?? 0;
    const needsAction = plan.shieldMoved || plan.handMoves > (used === 0 ? 1 : 0);
    if (plan.handMoves === 0 && !needsAction) return { ok: true };
    let next: TurnSpend = { ...before, oncePerTurn: [...before.oncePerTurn] };
    if (needsAction) {
      const check = canSpend(before, 'action', { yourTurn: true });
      if (!check.ok) return refuse(REFUSAL_MESSAGES[check.refusal]);
      next = applySpend(before, 'action', { attacksPerAction: 1 });
    }
    next.objectInteractions = used + plan.handMoves;
    setState(campaignId, { ...state, spend: { ...state.spend, [current.tokenId]: next } });
    return { ok: true, spent: { tokenId: current.tokenId, round: state.round, before } };
  });
}

/** Put a spend back when the change it paid for was not stored, if that turn is still going. */
async function giveBack(campaignId: string, spent: FightSpend): Promise<void> {
  await withCombatLock(campaignId, (state) => {
    if (!state.active || state.round !== spent.round || state.currentTokenId !== spent.tokenId) return;
    setState(campaignId, { ...state, spend: { ...state.spend, [spent.tokenId]: spent.before } });
  });
}

/** Whether `item` may go in a body slot at all: an equippable kind, or a hand-typed item marked equippable. */
function mayGoInASlot(known: Known, item: Item & { equippable?: boolean }): boolean {
  const lib = libraryOf(known, item);
  // A library item goes where its kind is worn; a potion or a trinket goes nowhere.
  if (lib) return slotsForKind(lib.kind).length > 0;
  const kind = kindOf(known, item);
  if (kind === 'pack') return false;
  if (kind !== 'other') return true;
  // A torch, lamp, lantern or candle is carried in a hand to light the way.
  if (givesLight(item)) return true;
  // A magic item whose name says no slot is as unknown as a hand-typed one.
  const entry = entryOf(known, item);
  return (!entry || entry.type === 'magicItem') && item.equippable === true;
}

type Held = Sheet & SheetLike & EquipSheet;

/**
 * Put an inventory item in a body slot, or back in the backpack (`slot`
 * null), as the hand rules allow, with the armour class following and, in a
 * Faithful fight, its cost.
 */
export async function equipItem(
  campaignId: string,
  requester: Viewer,
  characterId: string,
  itemId: string,
  slot: InventorySlot | null,
): Promise<{ ok: true; ac: number; acUnknown: boolean; stowed: string[] } | Refusal> {
  const refused = await characterToChange(campaignId, requester, characterId);
  if (refused) return refused;
  const faithful = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { detailLevel: true } }))?.detailLevel === 'FAITHFUL';
  const tokenIds = faithful ? await tokensInFight(campaignId, characterId) : new Set<string>();

  let spent: FightSpend | undefined;
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const held = await holdSheets(tx, [characterId]);
      const h = held.get(characterId);
      if (!h) return refuse(NOT_FOUND_CHARACTER);
      const known = await lookUp(Array.isArray(h.data.inventory) ? (h.data.inventory as Item[]) : [], campaignId, tx);
      const sheet = normalizedWith(known, h.data as Held);
      const before = (sheet.inventory ?? []) as Item[];
      const target = before.find((i) => i.id === itemId);
      if (!target) return refuse(ITEM_NOT_FOUND);
      if (slot !== null && !mayGoInASlot(known, target)) return refuse(WRONG_SLOT);
      const facts = factsFrom(known);
      const plan = planEquip(before, itemId, slot, facts);
      if (!plan.ok) return refuse(plan.error);
      if (faithful) {
        const charged = await chargeFight(campaignId, tokenIds, plan);
        if (!charged.ok) return charged;
        spent = charged.spent;
      }
      const ac = acAfter(sheet, before, plan.inventory, facts);
      h.data = { ...sheet, inventory: plan.inventory, armorClass: ac.ac } as Sheet;
      h.changed = true;
      await writeSheets(tx, held);
      // The items that left their slot to make room, a shield for a two-handed weapon among them: the player is told.
      const loose = new Set(plan.inventory.filter((i) => i.slot === undefined).map((i) => i.id));
      const stowed = before.filter((i) => i.id !== itemId && i.slot !== undefined && loose.has(i.id)).map((i) => i.name);
      return { ok: true as const, ac: ac.ac, acUnknown: ac.unknown, stowed };
    });
    if (spent) await resendInitiative(campaignId);
    if (outcome.ok) {
      // The hands changed: the character's tokens carry the light they now give. The change stands whether or not it is sent.
      try {
        await syncItemLight(characterId);
      } catch (error) {
        logger.warn('Item light not updated after an equip change; the change stands', { err: error, characterId });
      }
    }
    return outcome;
  } catch (error) {
    if (spent) {
      await giveBack(campaignId, spent);
      await resendInitiative(campaignId);
    }
    throw error;
  }
}

/** The ids of the items of the campaign's own library that the inventory names; none for a character in no campaign. */
export async function ownLibraryIds(campaignId: string | null, inventory: unknown): Promise<Set<string>> {
  if (!Array.isArray(inventory)) return new Set();
  return new Set((await lookUpLibrary(inventory as Item[], campaignId, prisma)).keys());
}

/** The library items attuned copies in the inventory name that, as the library says now, need no attunement. */
export async function freedFromAttunement(campaignId: string | null, inventory: Item[] | undefined): Promise<Set<string>> {
  if (!Array.isArray(inventory)) return new Set();
  const library = await lookUpLibrary(inventory.filter((i) => i?.attuned === true), campaignId, prisma);
  return new Set([...library].filter(([, lib]) => lib.requiresAttunement === false).map(([id]) => id));
}

export const ATTUNE_LIMIT = 'Você já está sintonizado com três itens.';
export const NO_ATTUNEMENT = 'Esse item não precisa de sintonização.';

/**
 * Attune the character to an inventory item, or end it. An item that needs
 * attunement (the library item says so, for an entry of the campaign's
 * library; else the entry) may be attuned worn or not; three at most.
 * A copy left attuned to a library item that no longer needs it takes no
 * place, and attuning another item ends it, so that the three stay three if
 * the library asks for it again.
 * Ending it always works. Not tied to rests or to a fight.
 */
export async function attuneItem(
  campaignId: string,
  requester: Viewer,
  characterId: string,
  itemId: string,
  attuned: boolean,
): Promise<{ ok: true } | Refusal> {
  const refused = await characterToChange(campaignId, requester, characterId);
  if (refused) return refused;
  return prisma.$transaction(async (tx) => {
    const held = await holdSheets(tx, [characterId]);
    const h = held.get(characterId);
    if (!h) return refuse(NOT_FOUND_CHARACTER);
    const known = await lookUp(Array.isArray(h.data.inventory) ? (h.data.inventory as Item[]) : [], campaignId, tx);
    const sheet = normalizedWith(known, h.data as Held);
    const inventory = (sheet.inventory ?? []) as Item[];
    const target = inventory.find((i) => i.id === itemId);
    if (!target) return refuse(ITEM_NOT_FOUND);
    const freed = (i: Item): boolean => i.attuned === true && libraryOf(known, i)?.requiresAttunement === false;
    if (attuned) {
      if (target.attuned === true) return { ok: true as const };
      // A library entry needs it if the library item does now; any other, if its compendium entry or its copy says so.
      const needs = libraryOf(known, target)?.requiresAttunement ?? (target.requiresAttunement === true || needsAttunement(entryOf(known, target)));
      if (!needs) return refuse(NO_ATTUNEMENT);
      if (inventory.filter((i) => i.id !== itemId && i.attuned === true && !freed(i)).length >= MAX_ATTUNED) return refuse(ATTUNE_LIMIT);
    } else if (target.attuned !== true) {
      return { ok: true as const };
    }
    h.data = { ...sheet, inventory: inventory.map((i) => (i.id === itemId ? { ...i, attuned } : attuned && freed(i) ? { ...i, attuned: false } : i)) } as Sheet;
    h.changed = true;
    await writeSheets(tx, held);
    return { ok: true as const };
  });
}

const sameRef = (a: unknown, b: unknown): boolean => keyOf(a as Ref) === keyOf(b as Ref);

/** Whether an edit changed what decides where the item goes and what it gives the armour class. */
function libraryRulesChanged(before: Omit<LibraryItemRules, 'id'>, after: Omit<LibraryItemRules, 'id'>): boolean {
  return before.kind !== after.kind || !sameRef(before.baseWeaponRef, after.baseWeaponRef) || !sameRef(before.baseArmorRef, after.baseArmorRef);
}

/** What an attack row takes from a book weapon; undefined when the entry has no damage to roll. */
function weaponData(data: unknown): LibraryWeaponData | undefined {
  const d = (data ?? null) as Partial<LibraryWeaponData> | null;
  if (!d?.damage || typeof d.damage.dice !== 'string') return undefined;
  return { ...d, damage: d.damage, properties: Array.isArray(d.properties) ? d.properties : [] };
}

/**
 * The attack rows with one for the weapon of the books `item` is
 * (rules/inventory/libraryWeapon.ts); undefined when nothing changes: any
 * other entry, or a weapon that has its row.
 */
function rowsWithWeapon(rows: unknown, item: Item, entry: Entry | undefined, items: Item[], sheet: unknown): AttackRow[] | undefined {
  if (entry?.type !== 'weapon') return undefined;
  const before = Array.isArray(rows) ? (rows as AttackRow[]) : [];
  const ids = new Set(items.map((i) => i.id).filter((id): id is string => !!id));
  const after = withWeaponRow(before, { id: item.id as string, name: item.name }, entry, entry.data, weaponData(entry.data), sheet as LibraryWeaponSheet, ids);
  return after === before ? undefined : after;
}

/** How long an edit may run and wait to start, in ms: it holds every sheet of the campaign that carries the item. */
const EDIT_TIMEOUT_MS = 30_000;
const EDIT_MAX_WAIT_MS = 10_000;
/** How long giving an item may run: it may wait for a whole edit of that item first. */
const GIVE_TIMEOUT_MS = EDIT_TIMEOUT_MS + 5_000;

/** The characters of the campaign with a copy of the library item in their inventory. */
function carriersOf(campaignId: string, campaignItemId: string): Prisma.CharacterWhereInput {
  return { campaignId, data: { path: ['inventory'], array_contains: [{ campaignItemId }] } };
}

/** Whether any character of the campaign has a copy of the library item. */
export async function isCarried(campaignId: string, campaignItemId: string): Promise<boolean> {
  return (await prisma.character.findFirst({ where: carriersOf(campaignId, campaignItemId), select: { id: true } })) !== null;
}

/**
 * Whether a player may read a library item: a character of the campaign whose
 * sheet they may read has a copy of it. The GM reads the whole library.
 */
export async function mayReadLibraryItem(campaignId: string, campaignItemId: string, userId: string): Promise<boolean> {
  const carriers = await prisma.character.findMany({ where: carriersOf(campaignId, campaignItemId), select: { userId: true, campaignId: true }, distinct: ['userId'] });
  for (const carrier of carriers) if (await mayReadCharacter(carrier, userId)) return true;
  return false;
}

/**
 * Edit a library item and, when its name, kind or base changes, fit every copy
 * of it to what it is now, all or nothing. The item's row is locked first and read
 * under the lock, so of two edits the second starts from what the first left,
 * and so does a copy given meanwhile (giveItem). Returns the item and the
 * characters whose sheets changed; null when the campaign has no such item.
 */
export async function editLibraryItem(
  campaignId: string,
  itemId: string,
  data: Prisma.CampaignItemUpdateInput,
): Promise<{ item: CampaignItem; changed: string[] } | null> {
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CampaignItem" WHERE id = ${itemId} AND "campaignId" = ${campaignId} FOR UPDATE`;
    const before = await tx.campaignItem.findFirst({ where: { id: itemId, campaignId } });
    if (!before) return null;
    const item = await tx.campaignItem.update({ where: { id: itemId }, data });
    return { item, changed: before.name !== item.name || libraryRulesChanged(before, item) ? await refitLibraryCopies(tx, before, item) : [] };
  }, { timeout: EDIT_TIMEOUT_MS, maxWait: EDIT_MAX_WAIT_MS });
  for (const id of outcome?.changed ?? []) {
    try {
      await syncItemLight(id);
    } catch (error) {
      logger.warn('Item light not updated after a library item changed; the change stands', { err: error, characterId: id });
    }
  }
  return outcome;
}

/**
 * Fit the copies of a library item to what it is now (`after`; it was
 * `before`): a copy in a body slot stays there if what it is now may be there,
 * moves to the hand (or both) it now takes when nothing else is held, and goes
 * back to the backpack if not. The armour class follows by difference, and the
 * attack rows of the copies follow the base weapon. A copy and its attack row
 * still named as the item was are renamed with it.
 * A sheet none of this changes is not written, so a page with it open can
 * still save it. Returns the characters changed.
 */
async function refitLibraryCopies(tx: Prisma.TransactionClient, before: CampaignItem, after: CampaignItem): Promise<string[]> {
  const { id: libraryId, campaignId } = after;
  const carriers = await tx.character.findMany({ where: { ...carriersOf(campaignId, libraryId), gameSystem: 'FIFTH_EDITION' }, select: { id: true } });
  if (carriers.length === 0) return [];
  const held = await holdSheets(tx, carriers.map((c) => c.id));
  // Read once for every sheet: what an item is does not depend on who carries it.
  const nowKnown = await lookUp([...held.values()].flatMap((h) => (Array.isArray(h.data.inventory) ? (h.data.inventory as Item[]) : [])), campaignId, tx);
  const was = (await libraryFrom([before], tx)).get(libraryId)!;
  const known: Known = { ...nowKnown, library: new Map(nowKnown.library).set(libraryId, was) };
  const facts = factsFrom(known);
  const nowFacts = factsFrom(nowKnown);
  const baseChanged = !sameRef(before.baseWeaponRef, after.baseWeaponRef);
  const base = (ref: unknown, entry: Entry | undefined): RowBase => (keyOf(ref as Ref) === null ? 'none' : (weaponData(entry?.data) ?? 'unknown'));
  const oldBase = base(before.baseWeaponRef, was.weapon);
  const newBase = base(after.baseWeaponRef, nowKnown.library.get(libraryId)?.weapon);

  for (const h of held.values()) {
    const sheet = normalizedWith(known, h.data as Held);
    const inventory = (sheet.inventory ?? []) as Item[];
    const copies = inventory.filter((i) => i.campaignItemId === libraryId);
    // It left the campaign, or the copy left it, before its row was held.
    if (copies.length === 0 || h.character.campaignId !== campaignId) continue;
    const renamed = <T extends { name: string }>(what: T): T => (before.name !== after.name && what.name === before.name ? { ...what, name: after.name } : what);
    const next = inventory.map((copy) => {
      if (copy.campaignItemId !== libraryId) return copy;
      const i = renamed(copy);
      if (i.slot === undefined) return i;
      if (mayGoInASlot(nowKnown, i) && fitsSlot(nowFacts(i), i.slot)) return i;
      const hand = handFor(nowFacts(i), i.slot);
      const alone = !inventory.some((o) => o !== copy && (o.slot === 'main' || o.slot === 'off' || o.slot === 'both'));
      if (hand && hand !== i.slot && alone && mayGoInASlot(nowKnown, i)) return { ...i, slot: hand };
      const stowed: Item = { ...i, equipped: false };
      delete stowed.slot;
      return stowed;
    });
    const { ac } = acAfter(sheet, inventory, next, facts, nowFacts);
    const rows = (sheet.attacks ?? []) as AttackRow[];
    const copyIds = new Set(copies.map((c) => c.id));
    const named = rows.map((row) => (row?.itemId !== undefined && copyIds.has(row.itemId) ? renamed(row) : row));
    const attacks = !baseChanged ? named : refitAttackRows(named, copies.map(renamed), oldBase, newBase, h.data as LibraryWeaponSheet, SHEET_LIST_MAX);
    const acChanged = ac !== (sheet.armorClass ?? 10);
    const attacksChanged = JSON.stringify(attacks) !== JSON.stringify(rows);
    if (!acChanged && !attacksChanged && next.every((i, n) => i === inventory[n])) continue;
    h.data = { ...sheet, inventory: next, ...(acChanged ? { armorClass: ac } : {}), ...(attacksChanged ? { attacks } : {}) } as Sheet;
    h.changed = true;
  }
  return (await writeSheets(tx, held)).map((c) => c.id);
}

type PackItem = { ref: { type: string; slug: string }; quantity: number } | { name: string; quantity: number };
type StoredItem = Item & { weight?: number };

/** A new item id no item of the list has. */
function newId(taken: Set<string>): string {
  let id = `inv-${randomUUID().slice(0, 8)}`;
  while (taken.has(id)) id = `inv-${randomUUID().slice(0, 8)}`;
  taken.add(id);
  return id;
}

/**
 * Open one pack of the inventory: it is replaced by its items (one of a
 * stack of packs is opened), each added to an item of the same compendium
 * entry, or of the same name when typed by hand, if the inventory has one. A
 * weapon comes with its attack row.
 */
export async function openPack(campaignId: string, requester: Viewer, characterId: string, itemId: string): Promise<{ ok: true } | Refusal> {
  const refused = await characterToChange(campaignId, requester, characterId);
  if (refused) return refused;

  return prisma.$transaction(async (tx) => {
    const held = await holdSheets(tx, [characterId]);
    const h = held.get(characterId);
    if (!h) return refuse(NOT_FOUND_CHARACTER);
    const known = await lookUp(Array.isArray(h.data.inventory) ? (h.data.inventory as Item[]) : [], campaignId, tx);
    const sheet = normalizedWith(known, h.data as Held);
    const items = ((sheet.inventory ?? []) as StoredItem[]).map((i) => ({ ...i }));
    const pack = items.find((i) => i.id === itemId);
    if (!pack) return refuse(ITEM_NOT_FOUND);
    const entry = entryOf(known, pack);
    const contents = entry?.type === 'pack' && Array.isArray(entry.data.items) ? (entry.data.items as PackItem[]) : [];
    if (!entry || contents.length === 0) return refuse(NO_PACK_CONTENTS);
    const book = entry.bookId;

    const refs = contents.flatMap((c) => ('ref' in c ? [{ bookId: book, slug: c.ref.slug }] : []));
    const inside = await lookUp(refs.map((r) => ({ name: r.slug, compendiumRef: r })), null, tx);

    if ((pack.quantity ?? 1) > 1) pack.quantity = (pack.quantity ?? 1) - 1;
    else items.splice(items.indexOf(pack), 1);

    const taken = new Set(items.map((i) => i.id).filter((id): id is string => !!id));
    let attacks: AttackRow[] | undefined;
    for (const content of contents) {
      if ('ref' in content) {
        const key = `${book}/${content.ref.slug}`;
        const found = inside.entries.get(key);
        let name = found?.name ?? content.ref.slug;
        let quantity = content.quantity;
        const bundle = inside.ammo.has(key) ? ammoBundleSize(name) : null;
        if (bundle) {
          name = name.replace(/\s*\(\d+\)\s*$/, '');
          quantity *= bundle;
        }
        // Never onto a library item: how many there are of it is the GM's to raise.
        const same = items.find((i) => !i.campaignItemId && keyOf(i.compendiumRef) === key);
        if (same) {
          same.quantity = (same.quantity ?? 1) + quantity;
          attacks = rowsWithWeapon(attacks ?? sheet.attacks, same, found, items, h.data) ?? attacks;
          continue;
        }
        // The books weigh in kilograms, the sheet in pounds (as the guided creation stores it); a bundle's weight is shared by its units.
        const kg = found?.data.weight;
        items.push({
          id: newId(taken),
          name,
          quantity,
          ...(typeof kg === 'number' ? { weight: (kg * 2) / (bundle ?? 1) } : {}),
          compendiumRef: { bookId: book, slug: content.ref.slug },
        });
        attacks = rowsWithWeapon(attacks ?? sheet.attacks, items[items.length - 1], found, items, h.data) ?? attacks;
      } else {
        const same = items.find((i) => !i.campaignItemId && !keyOf(i.compendiumRef) && plain(i.name) === plain(content.name));
        if (same) same.quantity = (same.quantity ?? 1) + content.quantity;
        else items.push({ id: newId(taken), name: content.name, quantity: content.quantity });
      }
    }
    // A longer list is a sheet no save would take. `items` is a copy: nothing has changed yet.
    if (items.length > SHEET_LIST_MAX) return refuse(PACK_DOES_NOT_FIT);
    if (attacks && attacks.length > SHEET_LIST_MAX) return refuse(ATTACKS_FULL);

    h.data = { ...sheet, inventory: items, ...(attacks ? { attacks } : {}) } as Sheet;
    h.changed = true;
    await writeSheets(tx, held);
    return { ok: true as const };
  });
}

export const COMPENDIUM_ITEM_NOT_FOUND = 'Item não encontrado no compêndio.';
export const GIVE_QUANTITY = 'A quantidade precisa ser um número inteiro de 1 a 999.';
export const GIVE_NAME = 'O nome do item precisa ter de 1 a 120 caracteres.';
export const GIVE_NOTES = 'A anotação do item pode ter até 500 caracteres.';
export const BACKPACK_FULL = 'A mochila está cheia.';
export const ATTACKS_FULL = 'A lista de ataques da ficha está cheia.';
export const GIVE_ONE_OF = 'Escolha um item do compêndio ou digite um nome, não os dois.';
export const ITEM_ARCHIVED = 'Esse item foi arquivado.';

/** The kinds of library item that stack on one entry; every other is one entry per unit. */
const STACKABLE_KINDS: string[] = ['consumable', 'ammo', 'other'];

/** The entry types the GM may give from the compendium, in the order a slug shared by two is read. */
const GIVABLE_TYPES = ['weapon', 'armor', 'gear', 'tool', 'pack', 'magicItem'] as const;

export type GiveTarget = { ref: { bookId: string; slug: string } } | { name: string; notes?: string } | { campaignItemId: string };

/**
 * Give a character an item, into the backpack (no slot): from the compendium
 * (an entry of a book the campaign uses: it takes the entry's name, weight in
 * pounds and `compendiumRef`; ammunition bundles become units) or typed free.
 * It adds to a stack of the same entry already in the backpack (or the ammo
 * slot) and never to a weapon or armour held in a hand or body slot. A weapon
 * comes with its attack row, unless the sheet has one for it. The row
 * is held like the other inventory changes. Then the owner, when a player at
 * the table, gets the "Você recebeu" notice; the item stands whether or not it
 * could be sent.
 */
export async function giveItem(
  campaignId: string,
  requester: Viewer,
  characterId: string,
  item: GiveTarget,
  quantity: number,
): Promise<{ ok: true; itemId: string; noticeSent: boolean } | Refusal> {
  if (requester.role !== 'GM') return refuse(GM_ONLY);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) return refuse(GIVE_QUANTITY);

  const fromLibrary = 'campaignItemId' in item;
  if (fromLibrary && ('name' in item || 'ref' in item)) return refuse(GIVE_ONE_OF);
  if (fromLibrary && typeof (item as { campaignItemId: unknown }).campaignItemId !== 'string') return refuse(COMPENDIUM_ITEM_NOT_FOUND);

  let free: { name: string; notes?: string } | null = null;
  if (!fromLibrary && 'name' in item) {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (name.length < 1 || name.length > 120) return refuse(GIVE_NAME);
    const notes = typeof item.notes === 'string' ? item.notes.trim() : '';
    if (item.notes !== undefined && typeof item.notes !== 'string') return refuse(GIVE_NOTES);
    if (notes.length > 500) return refuse(GIVE_NOTES);
    free = { name, ...(notes ? { notes } : {}) };
  }

  const character = await prisma.character.findUnique({ where: { id: characterId } });
  // Naming the campaign is enough: an owner who left still has a character the GM may fill (and no notice then).
  if (!character || character.campaignId !== campaignId) return refuse(NO_CHARACTER);
  if (character.gameSystem !== 'FIFTH_EDITION') return refuse(NOT_FIFTH_EDITION);

  let entry: Entry | undefined;
  if (!free && !fromLibrary) {
    const wanted = (item as { ref: { bookId: unknown; slug: unknown } }).ref;
    const key = keyOf(wanted);
    if (!key) return refuse(COMPENDIUM_ITEM_NOT_FOUND);
    const books = await enabledBookIds(campaignId);
    if (!books.includes(wanted.bookId as string)) return refuse(COMPENDIUM_ITEM_NOT_FOUND);
    const rows = await prisma.compendiumEntry.findMany({
      where: { bookId: wanted.bookId as string, slug: wanted.slug as string, type: { in: [...GIVABLE_TYPES] } },
      select: { bookId: true, type: true, slug: true, name: true, data: true },
    });
    rows.sort((a, b) => GIVABLE_TYPES.indexOf(a.type as never) - GIVABLE_TYPES.indexOf(b.type as never));
    if (!rows[0]) return refuse(COMPENDIUM_ITEM_NOT_FOUND);
    entry = { ...rows[0], data: (rows[0].data ?? {}) as Record<string, unknown> };
  }

  const outcome = await prisma.$transaction(async (tx) => {
    let library: { id: string; name: string; kind: string; weight: number | null; requiresAttunement: boolean } | undefined;
    let libraryWeapon: LibraryWeaponData | undefined;
    if (fromLibrary) {
      const wanted = (item as { campaignItemId: string }).campaignItemId;
      // Locked before the sheet, as editLibraryItem does: an edit waits for this copy, or this reads what it left.
      await tx.$queryRaw`SELECT id FROM "CampaignItem" WHERE id = ${wanted} AND "campaignId" = ${campaignId} FOR SHARE`;
      const row = await tx.campaignItem.findFirst({ where: { id: wanted, campaignId } });
      if (!row) return refuse(COMPENDIUM_ITEM_NOT_FOUND);
      if (row.archivedAt) return refuse(ITEM_ARCHIVED);
      library = row;
      const base = row.baseWeaponRef as Ref;
      if (keyOf(base)) {
        const weapon = await tx.compendiumEntry.findFirst({
          where: { bookId: base!.bookId as string, slug: base!.slug as string, type: 'weapon' },
          select: { data: true },
        });
        libraryWeapon = weaponData(weapon?.data);
      }
    }
    const held = await holdSheets(tx, [characterId]);
    const h = held.get(characterId);
    if (!h) return refuse(NO_CHARACTER);
    const known = await lookUp(Array.isArray(h.data.inventory) ? (h.data.inventory as Item[]) : [], campaignId, tx);
    const sheet = normalizedWith(known, h.data as Held);
    const items = ((sheet.inventory ?? []) as StoredItem[]).map((i) => ({ ...i }));
    const taken = new Set(items.map((i) => i.id).filter((id): id is string => !!id));

    let given: { id: string; name: string; quantity: number; ref?: { bookId: string; slug: string } };
    let attacks: unknown[] | undefined;
    if (library) {
      const trait = {
        name: library.name,
        ...(typeof library.weight === 'number' ? { weight: library.weight } : {}),
        ...(library.requiresAttunement ? { requiresAttunement: true } : {}),
        campaignItemId: library.id,
      };
      const same = STACKABLE_KINDS.includes(library.kind) ? items.find((i) => i.campaignItemId === library!.id && i.slot === undefined) : undefined;
      if (same) {
        same.quantity = (same.quantity ?? 1) + quantity;
        given = { id: same.id as string, name: library.name, quantity };
      } else {
        const stacks = STACKABLE_KINDS.includes(library.kind);
        const added = stacks ? 1 : quantity;
        if (items.length + added > SHEET_LIST_MAX) return refuse(BACKPACK_FULL);
        const rows = Array.isArray(sheet.attacks) ? [...(sheet.attacks as unknown[])] : [];
        if (libraryWeapon && rows.length + added > SHEET_LIST_MAX) return refuse(ATTACKS_FULL);
        let id = '';
        for (let n = 0; n < added; n++) {
          id = newId(taken);
          items.push({ id, ...trait, quantity: stacks ? quantity : 1 } as StoredItem);
          if (libraryWeapon) rows.push(attackRowFor({ id, name: library.name }, libraryWeapon, h.data as LibraryWeaponSheet));
        }
        if (libraryWeapon) attacks = rows;
        given = { id, name: library.name, quantity };
      }
    } else if (entry) {
      const key = `${entry.bookId}/${entry.slug}`;
      const isAmmo = (await lookUp([{ name: entry.name, compendiumRef: { bookId: entry.bookId, slug: entry.slug } }], null, tx)).ammo.has(key);
      const bundle = isAmmo ? ammoBundleSize(entry.name) : null;
      const name = bundle ? entry.name.replace(/\s*\(\d+\)\s*$/, '') : entry.name;
      const units = bundle ? quantity * bundle : quantity;
      const attunement = needsAttunement(entry);
      // Each one is worn or attuned to on its own, as a library ring is.
      const apart = attunement || (entry.type === 'magicItem' && wornSlotsForSlug(entry.slug).length > 0);
      const same = apart ? undefined : items.find((i) => keyOf(i.compendiumRef) === key && i.slot === undefined) ?? items.find((i) => keyOf(i.compendiumRef) === key && i.slot === 'ammo');
      if (same) {
        same.quantity = (same.quantity ?? 1) + units;
        attacks = rowsWithWeapon(sheet.attacks, same, entry, items, h.data);
        given = { id: same.id as string, name, quantity: units, ref: { bookId: entry.bookId, slug: entry.slug } };
      } else {
        const added = apart ? units : 1;
        if (items.length + added > SHEET_LIST_MAX) return refuse(BACKPACK_FULL);
        const kg = entry.data.weight;
        let id = '';
        for (let n = 0; n < added; n++) {
          id = newId(taken);
          items.push({
            id,
            name,
            quantity: apart ? 1 : units,
            ...(typeof kg === 'number' ? { weight: (kg * 2) / (bundle ?? 1) } : {}),
            ...(attunement ? { requiresAttunement: true } : {}),
            compendiumRef: { bookId: entry.bookId, slug: entry.slug },
          });
        }
        attacks = rowsWithWeapon(sheet.attacks, items[items.length - 1], entry, items, h.data);
        given = { id, name, quantity: units, ref: { bookId: entry.bookId, slug: entry.slug } };
      }
      if (attacks && attacks.length > SHEET_LIST_MAX) return refuse(ATTACKS_FULL);
    } else {
      if (items.length >= SHEET_LIST_MAX) return refuse(BACKPACK_FULL);
      const id = newId(taken);
      items.push({ id, name: free!.name, quantity, ...(free!.notes ? { notes: free!.notes } : {}) } as StoredItem);
      given = { id, name: free!.name, quantity };
    }

    h.data = { ...sheet, inventory: items, ...(attacks ? { attacks } : {}) } as Sheet;
    h.changed = true;
    await writeSheets(tx, held);
    return { ok: true as const, given };
  }, { timeout: GIVE_TIMEOUT_MS, maxWait: EDIT_MAX_WAIT_MS });
  if (!outcome.ok) return outcome;
  const { given } = outcome;

  let noticeSent = false;
  if ((await noticeRecipient(campaignId, characterId)) !== null) {
    const text = given.quantity === 1 ? `Você recebeu: ${given.name}` : `Você recebeu: ${given.name} ×${given.quantity}`;
    // The item is stored; a notice that cannot be sent does not take it back.
    try {
      noticeSent = (await sendNotice(campaignId, requester, characterId, text, { name: given.name, quantity: given.quantity, ...(given.ref ? { compendiumRef: given.ref } : {}) })).ok;
    } catch {
      noticeSent = false;
    }
  }
  return { ok: true, itemId: given.id, noticeSent };
}

export const NO_RECOVERY_IN_COMBAT = 'Não dá para recolher munição durante o combate.';

/** One of each of the book's kinds of ammunition; any other keeps its label. */
const ONE_OF: Record<string, string> = {
  flechas: 'flecha',
  virotes: 'virote',
  'balas de funda': 'bala de funda',
  'agulhas de zarabatana': 'agulha de zarabatana',
};

/** "3 flechas", "1 flecha". */
export function ammoAmount(amount: number, label: string): string {
  return `${amount} ${amount === 1 ? (ONE_OF[label] ?? label) : label}`;
}

/** "3 flechas" or "3 flechas e 1 virote", the way the line names what came back. */
function listed(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/**
 * After the fight, pick up half of what was shot (`floor(n / 2)` of each
 * kind): it goes back to its stack, which is created if it is gone, the
 * count is cleared, and a chat line says so. Refused while a fight is on.
 * The GM may undo the card, which puts the stacks and the count back as they
 * were.
 */
export async function recoverAmmo(
  campaignId: string,
  requester: Viewer,
  characterId: string,
): Promise<{ ok: true; recovered: Record<string, number>; messageId?: string; card?: ActionCard } | Refusal> {
  const refused = await characterToChange(campaignId, requester, characterId);
  if (refused) return refused;
  if (getState(campaignId).active) return refuse(NO_RECOVERY_IN_COMBAT);

  const outcome = await prisma.$transaction(async (tx) => {
    const held = await holdSheets(tx, [characterId]);
    const h = held.get(characterId);
    if (!h) return refuse(NOT_FOUND_CHARACTER);
    const counts = (h.data as { ammoToRecover?: Record<string, number> }).ammoToRecover ?? {};
    const live = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
    const dropZeros = () => {
      if (Object.keys(live).length === Object.keys(counts).length) return false;
      if (Object.keys(live).length > 0) (h.data as { ammoToRecover?: Record<string, number> }).ammoToRecover = live;
      else delete (h.data as { ammoToRecover?: unknown }).ammoToRecover;
      h.changed = true;
      return true;
    };
    const nothing = async () => {
      if (dropZeros()) await writeSheets(tx, held);
      return { ok: true as const, recovered: {} as Record<string, number> };
    };
    if (!Object.values(live).some((n) => Math.floor(n / 2) > 0)) return nothing();

    const items = (Array.isArray(h.data.inventory) ? h.data.inventory : []) as Item[];
    const attacks = (Array.isArray(h.data.attacks) ? h.data.attacks : []) as { compendiumRef?: { bookId: string } }[];
    const books = [...new Set([...items, ...attacks].map((i) => i?.compendiumRef?.bookId).filter((b): b is string => typeof b === 'string'))];
    const gear = books.length > 0
      ? await tx.compendiumEntry.findMany({ where: { type: 'gear', slug: { in: Object.keys(live) }, bookId: { in: books } }, select: { bookId: true, slug: true, name: true } })
      : [];

    const recovered: Record<string, number> = {};
    const back: NonNullable<ActionCard['undo']['ammoRecovered']>['back'] = [];
    const parts: string[] = [];
    const kept: Record<string, number> = {};
    for (const [slug, shot] of Object.entries(live)) {
      const amount = Math.floor(shot / 2);
      const stack = items.find((i) => i.compendiumRef?.slug === slug);
      const entry = gear.find((g) => g.slug === slug);
      const ref = stack?.compendiumRef ?? (entry ? { bookId: entry.bookId, slug } : books[0] ? { bookId: books[0], slug } : undefined);
      // Nothing to put it on: it stays counted, to be picked up once there is.
      if (!ref) { kept[slug] = shot; continue; }
      if (amount <= 0) { back.push({ slug, itemId: stack?.id ?? '', amount: 0, shot }); continue; }
      const label = (stack?.name ?? entry?.name ?? slug.replace(/-\d+$/, '').replace(/-/g, ' ')).replace(/\s*\(\d+\)\s*$/, '').toLowerCase();
      const itemId = addToStack(h.data, slug, label, ref, amount, stack?.id);
      back.push({ slug, itemId, amount, shot });
      recovered[slug] = amount;
      parts.push(ammoAmount(amount, label));
    }
    if (parts.length === 0) return nothing();
    if (Object.keys(kept).length > 0) (h.data as { ammoToRecover?: Record<string, number> }).ammoToRecover = kept;
    else delete (h.data as { ammoToRecover?: unknown }).ammoToRecover;
    h.changed = true;
    await writeSheets(tx, held);

    const name = h.character.name;
    const sentence = `${name} recolhe ${listed(parts)}.`;
    const card: ActionCard = {
      kind: 'action',
      actor: { tokenId: '', name, userId: requester.userId },
      actionName: 'Recolher munição',
      mode: 'normal',
      targets: [],
      extraText: sentence,
      undo: { hp: [], ammoRecovered: { characterId, back } },
    };
    const message = await tx.message.create({
      data: { campaignId, userId: requester.userId, type: 'CHARACTER_ACTION', content: sentence, metadata: toJson(card) },
      select: { id: true },
    });
    return { ok: true as const, recovered, messageId: message.id, card };
  });
  if (!outcome.ok) return outcome;
  const { messageId, card, recovered } = outcome as { recovered: Record<string, number>; messageId?: string; card?: ActionCard };
  return { ok: true, recovered, ...(messageId ? { messageId, card } : {}) };
}
