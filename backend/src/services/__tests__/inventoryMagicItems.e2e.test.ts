/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets are JSON read loosely */
/**
 * Magic items of the compendium on a sheet: attunement as their entry says,
 * the body slot their name says, and a pack that would overfill the backpack.
 * The entries are invented minimal ones under a book of this file's own.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { attuneItem, ATTUNE_LIMIT, BACKPACK_FULL, equipItem, giveItem, NO_ATTUNEMENT, normalizedSheet, openPack, PACK_DOES_NOT_FIT, WRONG_SLOT } from '../inventory';
import { SHEET_LIST_MAX } from '../../validators/game-systems/sheetLimits';
import type { Viewer } from '../../rules/actions/actionCard';

const BOOK = `magic-inv-${randomUUID().slice(0, 8)}`;
const ref = (slug: string) => ({ bookId: BOOK, slug });
const wonder = (slug: string, name: string, attunement: boolean, category = 'Item maravilhoso') =>
  ({ type: 'magicItem', slug, name, data: { category, rarity: 'raro', attunement } as Record<string, unknown> });

const ENTRIES = [
  wonder('anel-de-protecao', 'Anel de Proteção', true, 'Anel'),
  wonder('anel-de-evasao', 'Anel de Evasão', true, 'Anel'),
  wonder('anel-de-natacao', 'Anel de Natação', false, 'Anel'),
  wonder('manto-elfico', 'Manto Élfico', true),
  wonder('pedra-da-boa-sorte', 'Pedra da Boa Sorte', true),
  wonder('pocao-de-voo', 'Poção de Voo', false, 'Poção'),
  { type: 'gear', slug: 'tocha', name: 'Tocha', data: { weight: 0.5 } },
  { type: 'pack', slug: 'pacote-novo', name: 'Pacote Novo', data: { items: [{ ref: { type: 'gear', slug: 'tocha' }, quantity: 3 }, { name: 'Pederneira', quantity: 1 }] } },
];

let gmId: string;
let playerId: string;
let campaignId: string;
let characterId: string;
let player: Viewer;
let gm: Viewer;

const sheetWith = (inventory: any[]): any => ({ name: 'Maga', level: 1, armorClass: 10, inventory, attacks: [] });
const setInventory = (inventory: any[]) => prisma.character.update({ where: { id: characterId }, data: { data: sheetWith(inventory) } });
const bag = async (): Promise<any[]> => ((await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data as any).inventory;
const item = async (id: string) => (await bag()).find((i) => i.id === id);
/** An entry as given before magic items were read: a name and a reference, nothing else. */
const old = (id: string, slug: string, extra: Record<string, unknown> = {}) => ({ id, name: slug, quantity: 1, compendiumRef: ref(slug), ...extra });

beforeAll(async () => {
  [gmId, playerId] = (await Promise.all(['GM', 'P'].map((n) => createTestUser({ displayName: `Magic inventory ${n}` })))).map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  player = { role: 'PLAYER', userId: playerId };
  campaignId = (await createTestCampaign(gmId, { name: 'Magic inventory', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Magic inventory test book', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.createMany({
    data: ENTRIES.map((e) => ({ bookId: BOOK, type: e.type, slug: e.slug, name: e.name, search: e.name.toLowerCase(), text: 'Texto inventado.', data: e.data as object })),
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  characterId = (await prisma.character.create({ data: { userId: playerId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Maga', data: sheetWith([]) } })).id;
});

beforeEach(async () => {
  await setInventory([]);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('a magic item of the compendium', () => {
  it('given by the GM, says it needs attunement and can be attuned', async () => {
    const out = await giveItem(campaignId, gm, characterId, { ref: ref('anel-de-protecao') }, 1);
    if (!out.ok) throw new Error(out.error);
    expect(await item(out.itemId)).toMatchObject({ requiresAttunement: true, compendiumRef: ref('anel-de-protecao') });
    expect(await attuneItem(campaignId, player, characterId, out.itemId, true)).toEqual({ ok: true });
    expect((await item(out.itemId)).attuned).toBe(true);
  });

  it('already on a sheet, can be attuned and put on, whatever its copy says', async () => {
    await setInventory([old('ring', 'anel-de-evasao'), old('cloak', 'manto-elfico')]);
    expect(await attuneItem(campaignId, player, characterId, 'ring', true)).toEqual({ ok: true });
    expect(await equipItem(campaignId, player, characterId, 'ring', 'ring2')).toMatchObject({ ok: true, ac: 10 });
    expect(await equipItem(campaignId, player, characterId, 'cloak', 'cloak')).toMatchObject({ ok: true });
    expect(await item('ring')).toMatchObject({ slot: 'ring2', equipped: true, attuned: true });
    expect(await item('cloak')).toMatchObject({ slot: 'cloak', requiresAttunement: true });
  });

  it('is marked as needing attunement when its sheet is normalised, which every server start does', async () => {
    const sheet = await normalizedSheet(campaignId, sheetWith([old('ring', 'anel-de-evasao'), old('swim', 'anel-de-natacao'), old('no', 'anel-de-evasao', { requiresAttunement: false })]));
    const by = (id: string) => sheet.inventory.find((i: any) => i.id === id);
    expect(by('ring').requiresAttunement).toBe(true);
    expect(by('swim').requiresAttunement).toBeUndefined();
    // What the player chose on the sheet stays.
    expect(by('no').requiresAttunement).toBe(false);
    expect(await normalizedSheet(campaignId, sheet)).toEqual(sheet);
  });

  it('counts toward the three', async () => {
    const attuned = (id: string) => ({ id, name: id, quantity: 1, requiresAttunement: true, attuned: true });
    await setInventory([attuned('a'), attuned('b'), old('ring', 'anel-de-evasao', { attuned: true }), old('stone', 'pedra-da-boa-sorte')]);
    expect(await attuneItem(campaignId, player, characterId, 'stone', true)).toEqual({ ok: false, error: ATTUNE_LIMIT });
  });

  it('that needs no attunement is refused it, and still goes on its finger', async () => {
    await setInventory([old('swim', 'anel-de-natacao')]);
    expect(await attuneItem(campaignId, player, characterId, 'swim', true)).toEqual({ ok: false, error: NO_ATTUNEMENT });
    expect(await equipItem(campaignId, player, characterId, 'swim', 'ring1')).toMatchObject({ ok: true });
  });

  it('goes nowhere but its own slot, and one whose name says no slot goes nowhere', async () => {
    await setInventory([old('ring', 'anel-de-evasao'), old('stone', 'pedra-da-boa-sorte')]);
    for (const slot of ['main', 'neck', 'cloak'] as const) {
      expect(await equipItem(campaignId, player, characterId, 'ring', slot)).toEqual({ ok: false, error: WRONG_SLOT });
    }
    for (const slot of ['main', 'neck', 'ring1'] as const) {
      expect(await equipItem(campaignId, player, characterId, 'stone', slot)).toEqual({ ok: false, error: WRONG_SLOT });
    }
  });

  it('marked equippable on the sheet by hand still goes in a hand, as before', async () => {
    await setInventory([old('stone', 'pedra-da-boa-sorte', { equippable: true })]);
    expect(await equipItem(campaignId, player, characterId, 'stone', 'main')).toMatchObject({ ok: true });
  });

  it('that is worn or attuned is one entry per unit; a potion stacks', async () => {
    expect(await giveItem(campaignId, gm, characterId, { ref: ref('anel-de-protecao') }, 1)).toMatchObject({ ok: true });
    expect(await giveItem(campaignId, gm, characterId, { ref: ref('anel-de-protecao') }, 2)).toMatchObject({ ok: true });
    expect(await giveItem(campaignId, gm, characterId, { ref: ref('pocao-de-voo') }, 2)).toMatchObject({ ok: true });
    expect(await giveItem(campaignId, gm, characterId, { ref: ref('pocao-de-voo') }, 1)).toMatchObject({ ok: true });
    const items = await bag();
    expect(items.map((i) => [i.name, i.quantity])).toEqual([['Anel de Proteção', 1], ['Anel de Proteção', 1], ['Anel de Proteção', 1], ['Poção de Voo', 3]]);
    expect(new Set(items.map((i) => i.id)).size).toBe(4);
    expect(await giveItem(campaignId, gm, characterId, { ref: ref('anel-de-protecao') }, 999)).toEqual({ ok: false, error: BACKPACK_FULL });
    expect(await bag()).toEqual(items);
  });
});

describe('opening a pack in a nearly full backpack', () => {
  const filler = (count: number) => Array.from({ length: count }, (_, n) => ({ id: `f${n}`, name: `Item ${n}`, quantity: 1 }));

  it('is refused when the contents would pass the sheet limit, and changes nothing', async () => {
    const full = [...filler(SHEET_LIST_MAX - 1), old('pack', 'pacote-novo')];
    await setInventory(full);
    expect(await openPack(campaignId, player, characterId, 'pack')).toEqual({ ok: false, error: PACK_DOES_NOT_FIT });
    expect(await bag()).toEqual(full);
  });

  it('opens when the contents exactly fit', async () => {
    await setInventory([...filler(SHEET_LIST_MAX - 2), old('pack', 'pacote-novo')]);
    expect(await openPack(campaignId, player, characterId, 'pack')).toEqual({ ok: true });
    expect(await bag()).toHaveLength(SHEET_LIST_MAX);
  });
});
