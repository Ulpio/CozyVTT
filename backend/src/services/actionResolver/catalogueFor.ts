/**
 * What a token can do, read from the stored data only: a character's sheet
 * with the spells and weapons it points at in the campaign's books, the
 * features of its class and subclass there and the library items it can use,
 * with the spells they grant from those books, or an NPC's stat block. Nothing
 * the client sends reaches this.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../config/database';
import { enabledBookIds } from '../../compendium/campaignBooks';
import {
  characterActions,
  heldSpellAction,
  itemSpellAction,
  itemUseAction,
  npcActions,
  type CompendiumSpell,
  type CompendiumWeapon,
  type ResolvedActionSpec,
} from '../../rules/actions/catalogue';
import { actorFeatures, classEntryFor, withFeatures, type ActorFeature, type CompendiumClass, type CompendiumSubclass } from '../../rules/actions/features';
import { concentrationRiders } from '../../rules/actions/concentrationDamage';
import { itemSpellOptions, itemUseOptions } from '../../rules/effects/itemActions';
import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import { normalizedSheet } from '../inventory';
import type { NpcStatBlockInput } from '../../validators/statBlock';
import type { ActiveEffect } from '../../rules/effects/types';
import type { Token } from '../../websocket/shared';
import { carriedLibrary, factsOf } from './itemEffects';

type Db = PrismaClient | Prisma.TransactionClient;
type Ref = { bookId?: unknown; slug?: unknown } | undefined | null;

/** Every `bookId/slug` pointer a sheet's attacks, cantrips and spells hold. */
function sheetRefs(sheet: FifthEditionCharacterData): { bookId: string; slug: string }[] {
  const refs: Ref[] = [
    ...(sheet?.attacks ?? []).map((a) => a?.compendiumRef),
    ...(sheet?.spellcasting?.cantripRefs ?? []).map((c) => c?.compendiumRef),
    ...(sheet?.spellcasting?.spells ?? []).map((s) => s?.compendiumRef),
  ];
  return refs.filter((r): r is { bookId: string; slug: string } => typeof r?.bookId === 'string' && typeof r?.slug === 'string');
}

/** The book weapon each carried copy of a library item is built on, by inventory id. */
function baseWeapons(sheet: FifthEditionCharacterData, library: Awaited<ReturnType<typeof carriedLibrary>>): Map<string, { bookId: string; slug: string }> {
  const bases = new Map<string, { bookId: string; slug: string }>();
  for (const { id, campaignItemId } of sheet.inventory ?? []) {
    const ref = campaignItemId ? (library.get(campaignItemId)?.baseWeaponRef as Ref) : undefined;
    if (id && typeof ref?.bookId === 'string' && typeof ref.slug === 'string') bases.set(id, { bookId: ref.bookId, slug: ref.slug });
  }
  return bases;
}

/** The spells and weapons a sheet points at, and those of `others`, from the books the campaign uses, keyed `bookId/slug`. */
async function compendiumFor(campaignId: string, sheet: FifthEditionCharacterData, others: { bookId: string; slug: string }[]) {
  const spells = new Map<string, CompendiumSpell>();
  const weapons = new Map<string, CompendiumWeapon>();
  const refs = [...sheetRefs(sheet), ...others];
  const gear = new Map<string, string>();
  if (refs.length === 0) return { spells, weapons, gear };
  const enabled = new Set(await enabledBookIds(campaignId));
  const wanted = refs.filter((r) => enabled.has(r.bookId));
  if (wanted.length === 0) return { spells, weapons, gear };
  const rows = await prisma.compendiumEntry.findMany({
    where: {
      type: { in: ['spell', 'weapon'] },
      OR: wanted.map((r) => ({ bookId: r.bookId, slug: r.slug })),
    },
    select: { bookId: true, type: true, slug: true, name: true, text: true, data: true },
  });
  for (const row of rows) {
    const key = `${row.bookId}/${row.slug}`;
    const entry = { slug: row.slug, name: row.name, text: row.text, data: row.data as Prisma.JsonObject };
    if (row.type === 'spell') spells.set(key, entry as unknown as CompendiumSpell);
    else weapons.set(key, entry as unknown as CompendiumWeapon);
  }
  // The names of the gear the weapons fire, from their own book.
  const fired = [...weapons].flatMap(([k, w]) => (typeof w.data.ammunition === 'string' && w.data.ammunition ? [{ bookId: k.slice(0, k.indexOf('/')), slug: w.data.ammunition }] : []));
  if (fired.length > 0) {
    const rows = await prisma.compendiumEntry.findMany({
      where: { type: 'gear', OR: fired },
      select: { bookId: true, slug: true, name: true },
    });
    for (const row of rows) gear.set(`${row.bookId}/${row.slug}`, row.name);
  }
  return { spells, weapons, gear };
}

/**
 * The compendium class and subclass a sheet is of, from the campaign's books:
 * the ones its origin points at, else the class named as the sheet's class.
 */
async function classEntriesFor(campaignId: string, sheet: FifthEditionCharacterData, db: Db): Promise<{ classEntry: CompendiumClass | null; subclassEntry: CompendiumSubclass | null }> {
  const none = { classEntry: null, subclassEntry: null };
  const enabled = await enabledBookIds(campaignId, db);
  if (enabled.length === 0) return none;
  const select = { bookId: true, slug: true, name: true, data: true } as const;
  const classRef = sheet?.origin?.class;
  const classes = await db.compendiumEntry.findMany({
    where: classRef ? { type: 'class', bookId: classRef.bookId, slug: classRef.slug } : { type: 'class', bookId: { in: enabled } },
    select,
  });
  const classEntry = classEntryFor(sheet, classes.filter((c) => enabled.includes(c.bookId)) as unknown as CompendiumClass[]);
  if (!classEntry) return none;
  const subRef = sheet?.origin?.subclass;
  if (!subRef || !enabled.includes(subRef.bookId)) return { classEntry, subclassEntry: null };
  const subclasses = await db.compendiumEntry.findMany({ where: { type: 'subclass', bookId: subRef.bookId, slug: subRef.slug }, select });
  const subclassEntry = (subclasses.find((s) => s.bookId === subRef.bookId && s.slug === subRef.slug) ?? null) as unknown as CompendiumSubclass | null;
  return { classEntry, subclassEntry };
}

/** The class and subclass features a character has at its level, from the campaign's books. */
export async function featuresFor(campaignId: string, sheet: FifthEditionCharacterData, db: Db = prisma): Promise<ActorFeature[]> {
  const { classEntry, subclassEntry } = await classEntriesFor(campaignId, sheet, db);
  return actorFeatures(sheet, classEntry, subclassEntry);
}

/**
 * A character's actions when `sheet` is given (with its `features`, read here
 * when the caller has not, and the item effects `active` on it), else the token's stat block's, else none.
 */
export async function catalogueFor(
  campaignId: string,
  token: Token,
  sheet: FifthEditionCharacterData | null,
  known?: ActorFeature[],
  active: ActiveEffect[] = [],
): Promise<ResolvedActionSpec[]> {
  if (sheet) {
    // A sheet an older client saved has no slots yet: the bar reads it as the server stores it.
    const stored = await normalizedSheet(campaignId, sheet);
    const library = await carriedLibrary(campaignId, stored);
    const [uses, granted] = library.size > 0 ? [itemUseOptions(stored.inventory ?? [], library), itemSpellOptions(stored.inventory ?? [], library)] : [[], []];
    const bases = baseWeapons(stored, library);
    const on = stored.concentratingOn;
    const held = on?.fromItem ? on.compendiumRef : undefined;
    const [{ spells, weapons, gear }, features] = await Promise.all([
      compendiumFor(campaignId, stored, [...granted.map((g) => g.grant.spell), ...(held ? [held] : []), ...bases.values()]), known ?? featuresFor(campaignId, stored),
    ]);
    const entryOf = (ref: { bookId: string; slug: string }) => spells.get(`${ref.bookId}/${ref.slug}`);
    const specs = characterActions(stored, spells, weapons, gear, bases);
    // A spell held from an item goes on though the item is put away or used up.
    const heldEntry = held && entryOf(held);
    if (held && heldEntry && !specs.some((s) => s.option.id === `spell:${held.bookId}/${held.slug}`)) specs.push(heldSpellAction(held, heldEntry, stored));
    const self = factsOf(token, stored as Parameters<typeof factsOf>[1]);
    return [
      ...withFeatures(specs, [...features, ...concentrationRiders(specs, stored)], stored),
      ...uses.map(itemUseAction),
      ...granted.flatMap((g) => {
        const entry = entryOf(g.grant.spell);
        return entry ? [itemSpellAction(g, entry, stored, self, active)] : [];
      }),
    ];
  }
  if (token.statBlock && typeof token.statBlock === 'object') return npcActions(token.statBlock as unknown as NpcStatBlockInput, token.rechargeSpent ?? []);
  return [];
}
