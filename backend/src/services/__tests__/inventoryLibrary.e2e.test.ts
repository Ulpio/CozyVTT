/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets are JSON read loosely */
/**
 * Inventory entries that point at the campaign's item library
 * (`campaignItemId`): they behave by the library item's kind, through the
 * server's equip and normalise paths. The compendium entries a library item
 * builds on are invented minimal ones under a book of this file's own.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { GameSystem } from '../../game-systems';
import { getBlankTemplate } from '../../utils/character-templates';
import { characterActions } from '../../rules/actions/catalogue';
import { scopeMatches } from '../../rules/effects/conditions';
import { attuneItem, ATTUNE_LIMIT, NO_ATTUNEMENT, equipItem, giveItem, normalizedSheet, ITEM_ARCHIVED, COMPENDIUM_ITEM_NOT_FOUND, GIVE_ONE_OF, ATTACKS_FULL } from '../inventory';
import { catalogueFor } from '../actionResolver/catalogueFor';
import { NOT_YOUR_TOKEN } from '../actionResolver/common';
import { SHEET_LIST_MAX } from '../../validators/game-systems/sheetLimits';
import type { Viewer } from '../../rules/actions/actionCard';

const BOOK = `lib-inv-${randomUUID().slice(0, 8)}`;
const WRONG_SLOT = 'Esse item não vai nesse espaço.';

const ENTRIES: { type: string; slug: string; name: string; data: Record<string, unknown> }[] = [
  {
    type: 'weapon', slug: 'espada-grande', name: 'Espada Grande',
    data: { category: 'martial', range: 'melee', damage: { dice: '2d6', type: 'cortante' }, properties: ['pesada', 'duas mãos'], cost: '1 po', weight: 1 },
  },
  {
    type: 'weapon', slug: 'espada-longa', name: 'Espada Longa',
    data: { category: 'martial', range: 'melee', damage: { dice: '1d8', type: 'cortante' }, versatile: '1d10', properties: ['versátil'], cost: '15 po', weight: 1.5 },
  },
  {
    type: 'weapon', slug: 'espada-curta', name: 'Espada Curta',
    data: { category: 'martial', range: 'melee', damage: { dice: '1d6', type: 'perfurante' }, properties: ['acuidade', 'leve'], cost: '10 po', weight: 1 },
  },
  {
    type: 'weapon', slug: 'arco-longo', name: 'Arco Longo',
    data: { category: 'martial', range: 'ranged', normalRange: 45, longRange: 180, damage: { dice: '1d8', type: 'perfurante' }, properties: ['duas mãos'], cost: '50 po', weight: 1 },
  },
  { type: 'armor', slug: 'batido', name: 'Couro batido', data: { category: 'light', baseAc: 12, addDex: true, stealthDisadvantage: false, cost: '45 po', weight: 6 } },
  { type: 'armor', slug: 'placas', name: 'Placas', data: { category: 'heavy', baseAc: 18, addDex: false, stealthDisadvantage: true, cost: '1500 po', weight: 32 } },
  { type: 'armor', slug: 'couro', name: 'Couro', data: { category: 'light', baseAc: 11, addDex: true, stealthDisadvantage: false, cost: '1 po', weight: 5 } },
];

let gmId: string;
let playerId: string;
let campaignId: string;
let characterId: string;
let player: Viewer;
let gm: Viewer;
let gmEmail: string;
let playerEmail: string;
let otherCampaignId: string;
const app = createTestApp();

/** A user signed in. */
async function signedIn(email: string) {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return agent;
}
/** The GM signed in, for the library routes. */
const gmAgent = () => signedIn(gmEmail);

/** What the library editor sends for an item, `over` changing any field. */
const itemBody = (over: Record<string, unknown> = {}) => ({
  name: 'Item', description: '', kind: 'other', rarity: 'uncommon', requiresAttunement: false, effects: [], ...over,
});

/** A library item of the campaign; `over` sets any other column. */
async function libraryItem(kind: string, over: Record<string, unknown> = {}): Promise<string> {
  const row = await prisma.campaignItem.create({
    data: { campaignId, createdById: gmId, name: `Item ${kind}`, kind, rarity: 'uncommon', ...over } as any,
  });
  return row.id;
}

/** A small 5e sheet: dexterity +2, AC 12 unarmoured, and the given inventory. */
function sheetWith(inventory: any[]): any {
  return {
    name: 'Ladina', class: 'Ladino', level: 1, armorClass: 12,
    stats: { dexterity: { score: 14, modifier: 2 }, constitution: { score: 10, modifier: 0 }, wisdom: { score: 10, modifier: 0 } },
    inventory,
    attacks: [],
  };
}

async function setInventory(inventory: any[]): Promise<void> {
  await prisma.character.update({ where: { id: characterId }, data: { data: sheetWith(inventory) } });
}
const data = async (): Promise<any> => (await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data;
const item = (sheet: any, id: string) => sheet.inventory.find((i: any) => i.id === id);

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Library inventory ${n}` })));
  [gmId, playerId] = users.map((u) => u.id);
  gmEmail = users[0].email;
  playerEmail = users[1].email;
  gm = { role: 'GM', userId: gmId };
  player = { role: 'PLAYER', userId: playerId };
  campaignId = (await createTestCampaign(gmId, { name: 'Library inventory', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  otherCampaignId = (await createTestCampaign(gmId, { name: 'Library inventory, another', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Library inventory test book', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.createMany({
    data: ENTRIES.map((e) => ({ bookId: BOOK, type: e.type, slug: e.slug, name: e.name, search: e.name.toLowerCase(), text: 'Texto inventado.', data: e.data as object })),
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  characterId = (await prisma.character.create({ data: { userId: playerId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Ladina', data: sheetWith([]) } })).id;
});

beforeEach(async () => {
  await setInventory([]);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('library items in the body slots', () => {
  it('an amulet equips to neck through equipItem, and nowhere else', async () => {
    const amulet = await libraryItem('amulet');
    await setInventory([{ id: 'amu', name: 'Amuleto', quantity: 1, campaignItemId: amulet }]);
    expect(await equipItem(campaignId, player, characterId, 'amu', 'main')).toEqual({ ok: false, error: WRONG_SLOT });
    const out = ok(await equipItem(campaignId, player, characterId, 'amu', 'neck'));
    expect(out).toMatchObject({ ac: 12, acUnknown: false });
    const sheet = await data();
    expect(item(sheet, 'amu')).toMatchObject({ slot: 'neck', equipped: true, campaignItemId: amulet });
  });

  it('after the GM changes the kind to boots, normalising moves it out of neck into the backpack', async () => {
    const amulet = await libraryItem('amulet');
    await setInventory([{ id: 'amu', name: 'Amuleto', quantity: 1, campaignItemId: amulet }]);
    ok(await equipItem(campaignId, gm, characterId, 'amu', 'neck'));
    await prisma.campaignItem.update({ where: { id: amulet }, data: { kind: 'boots' } });
    const sheet = await normalizedSheet(campaignId, await data());
    expect(item(sheet, 'amu').slot).toBeUndefined();
    expect(item(sheet, 'amu').equipped).toBe(false);
    ok(await equipItem(campaignId, player, characterId, 'amu', 'feet'));
    expect(item(await data(), 'amu').slot).toBe('feet');
  });

  it('an entry naming an archived item still equips', async () => {
    const ring = await libraryItem('ring', { archivedAt: new Date() });
    await setInventory([{ id: 'ring', name: 'Anel', quantity: 1, campaignItemId: ring }]);
    ok(await equipItem(campaignId, player, characterId, 'ring', 'ring2'));
    expect(item(await data(), 'ring').slot).toBe('ring2');
  });

  it('an entry naming no row is a plain other item', async () => {
    await setInventory([{ id: 'ghost', name: 'Coisa', quantity: 1, campaignItemId: randomUUID() }]);
    expect(await equipItem(campaignId, player, characterId, 'ghost', 'neck')).toEqual({ ok: false, error: WRONG_SLOT });
    // Not equippable: an unknown item with no compendium entry stays in the backpack, as a hand-typed one does.
    expect(await equipItem(campaignId, player, characterId, 'ghost', 'main')).toEqual({ ok: false, error: WRONG_SLOT });
  });

  it('a library weapon on a two-handed base takes both hands; library armour on a base sets the AC', async () => {
    const sword = await libraryItem('weapon', { baseWeaponRef: { bookId: BOOK, slug: 'espada-grande' } });
    const armour = await libraryItem('armor', { baseArmorRef: { bookId: BOOK, slug: 'couro' } });
    const shield = await libraryItem('shield');
    await setInventory([
      { id: 'sword', name: 'Espada flamejante', quantity: 1, campaignItemId: sword },
      { id: 'armour', name: 'Couro élfico', quantity: 1, campaignItemId: armour },
      { id: 'shield', name: 'Escudo +1', quantity: 1, campaignItemId: shield },
    ]);
    ok(await equipItem(campaignId, player, characterId, 'sword', 'main'));
    expect(item(await data(), 'sword').slot).toBe('both');
    // Leather 11 + dex 2 replaces the unarmoured 10 + dex 2: AC 12 -> 13.
    expect(ok(await equipItem(campaignId, player, characterId, 'armour', 'armor')).ac).toBe(13);
    // The shield bumps the two-handed sword out of the hands and adds 2.
    expect(ok(await equipItem(campaignId, player, characterId, 'shield', 'off')).ac).toBe(15);
    const sheet = await data();
    expect(item(sheet, 'shield').slot).toBe('off');
    expect(item(sheet, 'sword').slot).toBeUndefined();
  });

  it("an entry naming another campaign's item is a plain other item", async () => {
    const foreign = (await prisma.campaignItem.create({ data: { campaignId: otherCampaignId, name: 'Amuleto alheio', kind: 'amulet', rarity: 'rare' } })).id;
    await setInventory([{ id: 'amu', name: 'Amuleto', quantity: 1, campaignItemId: foreign }]);
    expect(await equipItem(campaignId, player, characterId, 'amu', 'neck')).toEqual({ ok: false, error: WRONG_SLOT });
  });
});

describe('the GM changes what a worn library item is', () => {
  it('library armour turned into a ring comes off, and the AC is the unarmoured one again', async () => {
    const armour = await libraryItem('armor', { baseArmorRef: { bookId: BOOK, slug: 'couro' } });
    await setInventory([{ id: 'armour', name: 'Couro élfico', quantity: 1, campaignItemId: armour }]);
    expect(ok(await equipItem(campaignId, player, characterId, 'armour', 'armor')).ac).toBe(13);
    const agent = await gmAgent();
    const put = await agent.put(`/api/campaigns/${campaignId}/items/${armour}`).send(itemBody({ name: 'Couro élfico', kind: 'ring' }));
    expect(put.status).toBe(200);
    const sheet = await data();
    expect(item(sheet, 'armour').slot).toBeUndefined();
    expect(item(sheet, 'armour').equipped).toBe(false);
    expect(sheet.armorClass).toBe(12);
  });

  it('a shield turned into an amulet comes off and takes its +2 with it', async () => {
    const shield = await libraryItem('shield');
    await setInventory([{ id: 'shield', name: 'Escudo +1', quantity: 1, campaignItemId: shield }]);
    expect(ok(await equipItem(campaignId, player, characterId, 'shield', 'off')).ac).toBe(14);
    const agent = await gmAgent();
    expect((await agent.put(`/api/campaigns/${campaignId}/items/${shield}`).send(itemBody({ name: 'Escudo +1', kind: 'amulet' }))).status).toBe(200);
    const sheet = await data();
    expect(item(sheet, 'shield').slot).toBeUndefined();
    expect(sheet.armorClass).toBe(12);
  });

  it('an edit that keeps the kind and base leaves the worn copy on', async () => {
    const armour = await libraryItem('armor', { baseArmorRef: { bookId: BOOK, slug: 'couro' } });
    await setInventory([{ id: 'armour', name: 'Couro élfico', quantity: 1, campaignItemId: armour }]);
    ok(await equipItem(campaignId, player, characterId, 'armour', 'armor'));
    const agent = await gmAgent();
    const put = await agent
      .put(`/api/campaigns/${campaignId}/items/${armour}`)
      .send(itemBody({ name: 'Couro élfico renomeado', kind: 'armor', baseArmorRef: { bookId: BOOK, slug: 'couro' } }));
    expect(put.status).toBe(200);
    const sheet = await data();
    expect(item(sheet, 'armour').slot).toBe('armor');
    expect(sheet.armorClass).toBe(13);
  });
});

describe('the GM changes the base of a library item', () => {
  const ref = (slug: string) => ({ bookId: BOOK, slug });
  const weapon = (slug?: string) => itemBody({ name: 'Lâmina', kind: 'weapon', ...(slug ? { baseWeaponRef: ref(slug) } : {}) });
  /** Edits the item as the GM's editor does. */
  const edit = async (id: string, body: Record<string, unknown>) =>
    expect((await (await gmAgent()).put(`/api/campaigns/${campaignId}/items/${id}`).send(body)).status).toBe(200);
  /** A library weapon on `slug`, given to the character; its entry's id. */
  const given = async (slug?: string) => {
    const id = await libraryItem('weapon', { name: 'Lâmina', ...(slug ? { baseWeaponRef: ref(slug) } : {}) });
    return { id, entryId: ok(await giveItem(campaignId, gm, characterId, { campaignItemId: id }, 1)).itemId };
  };
  const setAttacks = async (change: (rows: any[]) => any[]) => {
    const sheet = await data();
    await prisma.character.update({ where: { id: characterId }, data: { data: { ...sheet, attacks: change(sheet.attacks) } } });
  };

  it('a longsword turned into a shortsword stays in the hand with the new die, and what the player typed stays', async () => {
    const { id, entryId } = await given('espada-longa');
    ok(await equipItem(campaignId, player, characterId, entryId, 'main'));
    await setAttacks((rows) => rows.map((r) => ({
      ...r, name: 'Minha lâmina', notes: 'Herança.', attackBonus: r.attackBonus + 1,
      additionalDamage: [{ label: 'Duas mãos', damageRoll: '1d10', damageType: 'cortante' }, { label: 'Fogo', damageRoll: '1d4' }],
    })));
    await edit(id, weapon('espada-curta'));
    const sheet = await data();
    expect(item(sheet, entryId)).toMatchObject({ slot: 'main', equipped: true });
    // Finesse: the dexterity 14 now counts, beside the +1 typed. Only the longsword's own two-handed line goes.
    expect(sheet.attacks).toEqual([
      { name: 'Minha lâmina', notes: 'Herança.', itemId: entryId, attackBonus: 3, damageRoll: '1d6+2', damageType: 'perfurante', properties: ['acuidade', 'leve'], additionalDamage: [{ label: 'Fogo', damageRoll: '1d4' }] },
    ]);
  });

  it('refreshes the row of a copy in the backpack too', async () => {
    const { id, entryId } = await given('espada-longa');
    await edit(id, weapon('espada-curta'));
    const sheet = await data();
    expect(item(sheet, entryId).slot).toBeUndefined();
    expect(sheet.attacks).toHaveLength(1);
    expect(sheet.attacks[0]).toMatchObject({ itemId: entryId, damageRoll: '1d6+2' });
  });

  it('a sword held in one hand turned into a two-handed one is held in both when the other hand is free', async () => {
    const { id, entryId } = await given('espada-longa');
    ok(await equipItem(campaignId, player, characterId, entryId, 'main'));
    await edit(id, weapon('espada-grande'));
    const sheet = await data();
    expect(item(sheet, entryId)).toMatchObject({ slot: 'both', equipped: true });
    expect(sheet.attacks[0]).toMatchObject({ damageRoll: '2d6' });
  });

  it('and goes to the backpack when something is in the other hand', async () => {
    const { id, entryId } = await given('espada-longa');
    const shield = ok(await giveItem(campaignId, gm, characterId, { campaignItemId: await libraryItem('shield') }, 1)).itemId;
    ok(await equipItem(campaignId, player, characterId, entryId, 'main'));
    ok(await equipItem(campaignId, player, characterId, shield, 'off'));
    await edit(id, weapon('espada-grande'));
    const sheet = await data();
    expect(item(sheet, shield).slot).toBe('off');
    expect(item(sheet, entryId).slot).toBeUndefined();
    expect(item(sheet, entryId).equipped).toBe(false);
    expect(sheet.attacks[0]).toMatchObject({ damageRoll: '2d6' });
  });

  it('renames the copies and their rows with the item, but for a name the player typed', async () => {
    const { id, entryId } = await given('espada-longa');
    const other = ok(await giveItem(campaignId, gm, characterId, { campaignItemId: id }, 1)).itemId;
    const sheet = await data();
    sheet.inventory.find((i: any) => i.id === other).name = 'Presente da avó';
    sheet.attacks.find((a: any) => a.itemId === other).name = 'Golpe da avó';
    sheet.attacks.push({ name: 'Lâmina', attackBonus: 1, itemId: 'outra-coisa' });
    await prisma.character.update({ where: { id: characterId }, data: { data: sheet } });

    await edit(id, { ...weapon('espada-longa'), name: 'Lâmina do Alvorecer' });
    const after = await data();
    expect(item(after, entryId).name).toBe('Lâmina do Alvorecer');
    expect(item(after, other).name).toBe('Presente da avó');
    expect(after.attacks.map((a: any) => a.name)).toEqual(['Lâmina do Alvorecer', 'Golpe da avó', 'Lâmina']);
    expect(after.attacks[0]).toEqual({ ...sheet.attacks[0], name: 'Lâmina do Alvorecer' });

    await edit(id, { ...weapon('espada-curta'), name: 'Ferrão' });
    expect((await data()).attacks[0]).toMatchObject({ name: 'Ferrão', damageRoll: '1d6+2' });
  });

  it('gives a row to a weapon that gains a base, and takes it from one that loses it', async () => {
    const { id, entryId } = await given();
    await setAttacks(() => [{ name: 'Soco', attackBonus: 2 }]);
    await edit(id, weapon('espada-curta'));
    expect((await data()).attacks).toMatchObject([{ name: 'Soco' }, { name: 'Lâmina', itemId: entryId, damageRoll: '1d6+2' }]);
    await edit(id, weapon());
    expect((await data()).attacks).toMatchObject([{ name: 'Soco' }]);
  });

  it('unlinks, and does not delete, a row the player changed when the base goes', async () => {
    const { id } = await given('espada-longa');
    await setAttacks((rows) => rows.map((r) => ({ ...r, name: 'Minha lâmina', damageRoll: '1d8+3' })));
    await edit(id, weapon());
    const { attacks } = await data();
    expect(attacks).toMatchObject([{ name: 'Minha lâmina', damageRoll: '1d8+3', damageType: 'cortante' }]);
    expect(attacks[0]).not.toHaveProperty('itemId');
  });

  it('a shield turned into a one-handed weapon stays in the off hand and takes its +2 with it', async () => {
    const shield = await libraryItem('shield');
    await setInventory([{ id: 'shield', name: 'Escudo', quantity: 1, campaignItemId: shield }]);
    expect(ok(await equipItem(campaignId, player, characterId, 'shield', 'off')).ac).toBe(14);
    await edit(shield, weapon('espada-curta'));
    const sheet = await data();
    expect(item(sheet, 'shield').slot).toBe('off');
    expect(sheet.armorClass).toBe(12);
  });

  it('a weapon in the off hand turned into a shield gives its +2, under armour the books do not know too', async () => {
    const { id, entryId } = await given('espada-curta');
    const unknown = await libraryItem('armor');
    const sheet = await data();
    sheet.inventory.push({ id: 'armour', name: 'Couraça', quantity: 1, campaignItemId: unknown, slot: 'armor', equipped: true });
    await prisma.character.update({ where: { id: characterId }, data: { data: { ...sheet, armorClass: 15 } } });
    ok(await equipItem(campaignId, player, characterId, entryId, 'off'));
    await edit(id, itemBody({ kind: 'shield' }));
    const after = await data();
    expect(item(after, entryId).slot).toBe('off');
    expect(after.armorClass).toBe(17);
  });

  it('two edits at once leave the armour class and the armour of the same base', async () => {
    const armour = await libraryItem('armor', { baseArmorRef: ref('couro') });
    await setInventory([{ id: 'armour', name: 'Couro', quantity: 1, campaignItemId: armour }]);
    ok(await equipItem(campaignId, player, characterId, 'armour', 'armor'));
    const agents = [await gmAgent(), await gmAgent()];
    const put = (n: number, slug: string) => agents[n].put(`/api/campaigns/${campaignId}/items/${armour}`).send(itemBody({ kind: 'armor', baseArmorRef: ref(slug) }));
    for (let round = 0; round < 6; round++) {
      const slugs = round % 2 ? ['couro', 'batido'] : ['batido', 'placas'];
      const done = await Promise.all(slugs.map((slug, n) => put(n, slug)));
      expect(done.map((r) => r.status)).toEqual([200, 200]);
      const { baseArmorRef } = await prisma.campaignItem.findUniqueOrThrow({ where: { id: armour } });
      const expected = { couro: 13, batido: 14, placas: 18 }[(baseArmorRef as { slug: 'couro' | 'batido' | 'placas' }).slug];
      expect((await data()).armorClass).toBe(expected);
    }
  });

  it('a copy given while the base changes has the row of the new base', async () => {
    const agent = await gmAgent();
    for (let round = 0; round < 6; round++) {
      await setInventory([]);
      const id = await libraryItem('weapon', { baseWeaponRef: ref('espada-longa') });
      const [out, put] = await Promise.all([
        giveItem(campaignId, gm, characterId, { campaignItemId: id }, 1),
        agent.put(`/api/campaigns/${campaignId}/items/${id}`).send(weapon('espada-curta')),
      ]);
      ok(out);
      expect(put.status).toBe(200);
      expect((await data()).attacks).toMatchObject([{ damageRoll: '1d6+2' }]);
    }
  });

  it('does not write a sheet the edit leaves as it is', async () => {
    const { id } = await given('espada-longa');
    await setAttacks(() => []);
    // A sheet with no armour class of its own keeps having none.
    const { armorClass: _armorClass, ...sheet } = await data();
    const { updatedAt } = await prisma.character.update({ where: { id: characterId }, data: { data: sheet } });
    await edit(id, weapon('espada-curta'));
    const after = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    expect(after.updatedAt).toEqual(updatedAt);
    expect(after.data).toEqual(sheet);
  });

  it('writes no armour class on a sheet without one when only its attack changes', async () => {
    const { id } = await given('espada-longa');
    const { armorClass: _armorClass, ...sheet } = await data();
    await prisma.character.update({ where: { id: characterId }, data: { data: sheet } });
    await edit(id, weapon('espada-curta'));
    const after = await data();
    expect(after.attacks).toMatchObject([{ damageRoll: '1d6+2' }]);
    expect(after).not.toHaveProperty('armorClass');
  });

  it('a copy given while a long edit holds the item waits for it', async () => {
    const id = await libraryItem('ring');
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => { locked = resolve; });
    const longEdit = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CampaignItem" WHERE id = ${id} FOR UPDATE`;
      locked();
      await new Promise((resolve) => setTimeout(resolve, 6500));
    }, { timeout: 15_000 });
    await holding;
    const out = await giveItem(campaignId, gm, characterId, { campaignItemId: id }, 1).finally(() => longEdit);
    expect(out.ok).toBe(true);
    expect((await data()).inventory).toHaveLength(1);
  }, 20_000);

  it('changes nothing at all when one sheet cannot be changed', async () => {
    const { id, entryId } = await given('espada-longa');
    ok(await equipItem(campaignId, player, characterId, entryId, 'main'));
    const before = await data();
    // An inventory no save would take: it cannot be read as items.
    const broken = await prisma.character.create({
      data: { userId: playerId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Quebrada', data: sheetWith([{ id: 'x', name: 'Lâmina', campaignItemId: id }, null]) },
    });
    try {
      const put = await (await gmAgent()).put(`/api/campaigns/${campaignId}/items/${id}`).send(weapon('espada-grande'));
      expect(put.status).toBe(500);
      expect(await prisma.campaignItem.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'Lâmina', baseWeaponRef: ref('espada-longa') });
      expect(await data()).toEqual(before);
    } finally {
      await prisma.character.delete({ where: { id: broken.id } });
    }
  });

  it('does not bring back a row the player took off', async () => {
    const { id } = await given('espada-longa');
    await setAttacks(() => []);
    await edit(id, weapon('espada-curta'));
    expect((await data()).attacks).toEqual([]);
  });

  it('leather turned into studded leather stays on, and the AC follows', async () => {
    const armour = await libraryItem('armor', { baseArmorRef: ref('couro') });
    await setInventory([{ id: 'armour', name: 'Couro élfico', quantity: 1, campaignItemId: armour }]);
    expect(ok(await equipItem(campaignId, player, characterId, 'armour', 'armor')).ac).toBe(13);
    await edit(armour, itemBody({ kind: 'armor', baseArmorRef: ref('batido') }));
    const sheet = await data();
    expect(item(sheet, 'armour').slot).toBe('armor');
    expect(sheet.armorClass).toBe(14);
  });
});

describe('giving a library item', () => {
  it('refuses a weapon whose attack row would make the list longer than a sheet may save', async () => {
    const sword = await libraryItem('weapon', { baseWeaponRef: { bookId: BOOK, slug: 'espada-longa' } });
    const attacks = Array.from({ length: SHEET_LIST_MAX - 1 }, (_, n) => ({ name: `Ataque ${n}`, attackBonus: 0 }));
    await prisma.character.update({ where: { id: characterId }, data: { data: { ...sheetWith([]), attacks } } });
    expect(await giveItem(campaignId, gm, characterId, { campaignItemId: sword }, 2)).toEqual({ ok: false, error: ATTACKS_FULL });
    expect((await data()).inventory).toHaveLength(0);
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: sword }, 1));
    expect((await data()).attacks).toHaveLength(SHEET_LIST_MAX);
  });

  it('adds an entry copied from the item, one per unit for a non-stackable kind', async () => {
    const amulet = await libraryItem('amulet', { name: 'Amuleto do Norte', weight: 0.5, requiresAttunement: true });
    const out = ok(await giveItem(campaignId, gm, characterId, { campaignItemId: amulet }, 2));
    expect(out.itemId).toBeTruthy();
    const inv = (await data()).inventory;
    expect(inv).toHaveLength(2);
    for (const i of inv) expect(i).toMatchObject({ name: 'Amuleto do Norte', weight: 0.5, requiresAttunement: true, campaignItemId: amulet, quantity: 1 });
    expect(inv[0].id).not.toBe(inv[1].id);
  });

  it('stacks a consumable on the entry of the same item', async () => {
    const potion = await libraryItem('consumable', { name: 'Poção' });
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: potion }, 2));
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: potion }, 3));
    const inv = (await data()).inventory;
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ campaignItemId: potion, quantity: 5 });
  });

  it('a staff with a base attacks as a weapon does, and "with this weapon" is that attack', async () => {
    const only = { id: 'only', when: { on: 'hit', scope: 'thisWeapon' }, if: [], do: { do: 'bonus', to: 'damage', amount: 2 }, limit: { kind: 'always' } };
    const staff = await libraryItem('staff', { name: 'Cajado do Musgo', baseWeaponRef: { bookId: BOOK, slug: 'espada-longa' }, effects: [only] });
    const { itemId } = ok(await giveItem(campaignId, gm, characterId, { campaignItemId: staff }, 1));
    ok(await equipItem(campaignId, player, characterId, itemId, 'main'));
    const sheet = await data();
    expect(sheet.attacks).toEqual([expect.objectContaining({ name: 'Cajado do Musgo', damageRoll: '1d8', itemId })]);
    const spec = characterActions(sheet, new Map(), new Map()).find((s) => s.option.id === 'attack:0');
    expect(scopeMatches('thisWeapon', { itemId, itemName: '', effectId: 'only' }, spec?.attack)).toBe(true);
    await setInventory([]);
    const plain = await libraryItem('staff', { name: 'Cajado Liso' });
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: plain }, 1));
    expect((await data()).attacks).toEqual([]);
  });

  it('a weapon with a base also gets one attack row linked by itemId, and never stacks', async () => {
    const sword = await libraryItem('weapon', { name: 'Lâmina Viva', baseWeaponRef: { bookId: BOOK, slug: 'espada-longa' } });
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: sword }, 1));
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: sword }, 1));
    const sheet = await data();
    expect(sheet.inventory).toHaveLength(2);
    expect(sheet.attacks).toHaveLength(2);
    for (const inv of sheet.inventory) {
      const row = sheet.attacks.find((a: any) => a.itemId === inv.id);
      // dexterity 14, strength absent: strength modifier 0.
      expect(row).toMatchObject({ name: 'Lâmina Viva', damageRoll: '1d8', damageType: 'cortante' });
    }
  });

  it('refuses an archived item, another campaign\'s item, and an id together with a name', async () => {
    const old = await libraryItem('amulet', { archivedAt: new Date() });
    expect(await giveItem(campaignId, gm, characterId, { campaignItemId: old }, 1)).toEqual({ ok: false, error: ITEM_ARCHIVED });
    const foreign = (await prisma.campaignItem.create({ data: { campaignId: otherCampaignId, name: 'Alheio', kind: 'amulet', rarity: 'rare' } })).id;
    expect(await giveItem(campaignId, gm, characterId, { campaignItemId: foreign }, 1)).toEqual({ ok: false, error: COMPENDIUM_ITEM_NOT_FOUND });
    const fine = await libraryItem('amulet');
    expect(await giveItem(campaignId, gm, characterId, { campaignItemId: fine, name: 'X' } as any, 1)).toEqual({ ok: false, error: GIVE_ONE_OF });
    expect((await data()).inventory).toHaveLength(0);
  });
});

describe('the range of a library weapon', () => {
  const bowBase = { baseWeaponRef: { bookId: BOOK, slug: 'arco-longo' } };
  /** How far the bar lets the row be used, in feet. */
  const reachOf = async () => (await catalogueFor(campaignId, {} as any, await data(), [])).find((s) => s.option.id === 'attack:0')?.option.reach;
  const held = (id: string, row: Record<string, unknown>) =>
    prisma.character.update({
      where: { id: characterId },
      data: { data: { ...sheetWith([{ id: 'bow', name: 'Arco élfico', quantity: 1, slot: 'both', equipped: true, campaignItemId: id }]), attacks: [{ name: 'Arco élfico', itemId: 'bow', attackBonus: 4, damageRoll: '1d8+2', ...row }] } },
    });

  it('is given in feet, and shoots that far', async () => {
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: await libraryItem('weapon', bowBase) }, 1));
    const sheet = await data();
    expect(sheet.attacks[0].range).toBe(150);
    ok(await equipItem(campaignId, player, characterId, sheet.inventory[0].id, 'both'));
    expect(await reachOf()).toEqual({ kind: 'feet', normal: 150, long: 600 });
  });

  it('is read right on a row saved in metres, and stored in feet when the sheet is next saved', async () => {
    await held(await libraryItem('weapon', bowBase), { range: 45 });
    expect(await reachOf()).toEqual({ kind: 'feet', normal: 150, long: 600 });
    const saved = await normalizedSheet(campaignId, await data());
    expect(saved.attacks[0].range).toBe(150);
    expect((await normalizedSheet(campaignId, saved)).attacks[0].range).toBe(150);
  });

  it('is what was typed on the sheet, which keeps feet', async () => {
    // 60 typed in feet; 30 typed in metres is kept as 100.
    for (const range of [60, 100]) {
      await held(await libraryItem('weapon', bowBase), { range });
      expect(await reachOf()).toEqual({ kind: 'feet', normal: range });
    }
  });

  it('follows a new base on a row saved in metres', async () => {
    const id = await libraryItem('weapon', bowBase);
    await held(id, { range: 45 });
    const answer = await (await gmAgent()).put(`/api/campaigns/${campaignId}/items/${id}`).send(itemBody({ name: 'Item weapon', kind: 'weapon', baseWeaponRef: { bookId: BOOK, slug: 'espada-curta' } }));
    expect(answer.status).toBe(200);
    expect((await data()).attacks[0]).not.toHaveProperty('range');
  });
});

describe('attuning', () => {
  const needs = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, quantity: 1, requiresAttunement: true, ...extra });

  it('the owner attunes an item that needs it, equipped or not, and may unattune it', async () => {
    await setInventory([needs('ring')]);
    expect(await attuneItem(campaignId, player, characterId, 'ring', true)).toEqual({ ok: true });
    expect(item(await data(), 'ring').attuned).toBe(true);
    expect(await attuneItem(campaignId, player, characterId, 'ring', true)).toEqual({ ok: true });
    expect(await attuneItem(campaignId, player, characterId, 'ring', false)).toEqual({ ok: true });
    expect(item(await data(), 'ring').attuned).toBeFalsy();
  });

  it('refuses a fourth item, but the three stay and attuning one again is a no-op', async () => {
    await setInventory([needs('a', { attuned: true }), needs('b', { attuned: true }), needs('c', { attuned: true }), needs('d')]);
    expect(await attuneItem(campaignId, player, characterId, 'd', true)).toEqual({ ok: false, error: ATTUNE_LIMIT });
    expect(item(await data(), 'd').attuned).toBeFalsy();
    expect(await attuneItem(campaignId, player, characterId, 'a', true)).toEqual({ ok: true });
    expect(await attuneItem(campaignId, player, characterId, 'a', false)).toEqual({ ok: true });
    expect(await attuneItem(campaignId, player, characterId, 'd', true)).toEqual({ ok: true });
  });

  it('unattuning works even for an item that no longer needs attunement', async () => {
    await setInventory([{ id: 'old', name: 'old', quantity: 1, attuned: true }]);
    expect(await attuneItem(campaignId, player, characterId, 'old', false)).toEqual({ ok: true });
    expect(item(await data(), 'old').attuned).toBeFalsy();
  });

  it('refuses an item that does not need attunement, and one that is not there', async () => {
    await setInventory([{ id: 'rope', name: 'rope', quantity: 1 }]);
    expect(await attuneItem(campaignId, player, characterId, 'rope', true)).toEqual({ ok: false, error: NO_ATTUNEMENT });
    expect((await attuneItem(campaignId, player, characterId, 'ghost', true)).ok).toBe(false);
  });

  it('reads whether a library entry needs attunement from the live item, not the copy made when given', async () => {
    const ring = await libraryItem('ring', { requiresAttunement: false });
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring }]);
    // The GM now makes the item need attunement: the old copy can be attuned.
    await prisma.campaignItem.update({ where: { id: ring }, data: { requiresAttunement: true } });
    expect(await attuneItem(campaignId, player, characterId, 'anel', true)).toEqual({ ok: true });
    expect(item(await data(), 'anel').attuned).toBe(true);
  });

  it('a library entry whose item no longer needs attunement is refused even if its copy says it does', async () => {
    const ring = await libraryItem('ring', { requiresAttunement: false });
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring, requiresAttunement: true }]);
    expect(await attuneItem(campaignId, player, characterId, 'anel', true)).toEqual({ ok: false, error: NO_ATTUNEMENT });
  });

  it('a library entry whose item is missing or in another campaign follows its own flag', async () => {
    const foreign = (await prisma.campaignItem.create({ data: { campaignId: otherCampaignId, name: 'Alheio', kind: 'ring', rarity: 'rare', requiresAttunement: false } })).id;
    await setInventory([
      { id: 'a', name: 'a', quantity: 1, campaignItemId: randomUUID(), requiresAttunement: true },
      { id: 'b', name: 'b', quantity: 1, campaignItemId: foreign, requiresAttunement: true },
    ]);
    expect(await attuneItem(campaignId, player, characterId, 'a', true)).toEqual({ ok: true });
    expect(await attuneItem(campaignId, player, characterId, 'b', true)).toEqual({ ok: true });
  });

  it('a copy whose item no longer needs attunement stops counting toward the three', async () => {
    const amulet = await libraryItem('amulet', { requiresAttunement: true });
    await setInventory([needs('amu', { campaignItemId: amulet, attuned: true }), needs('b', { attuned: true }), needs('c', { attuned: true }), needs('boots'), needs('fifth')]);
    expect(await attuneItem(campaignId, player, characterId, 'boots', true)).toEqual({ ok: false, error: ATTUNE_LIMIT });
    const put = await (await gmAgent()).put(`/api/campaigns/${campaignId}/items/${amulet}`).send(itemBody({ kind: 'amulet', requiresAttunement: false }));
    expect(put.status).toBe(200);
    expect(await attuneItem(campaignId, player, characterId, 'boots', true)).toEqual({ ok: true });
    // The attunement it no longer needs ends, so asking for it again later leaves three, not four.
    expect(item(await data(), 'amu').attuned).toBe(false);
    expect(await attuneItem(campaignId, player, characterId, 'fifth', true)).toEqual({ ok: false, error: ATTUNE_LIMIT });
  });

  it('another player is refused, and the GM may attune anyone\'s item', async () => {
    await setInventory([needs('ring')]);
    const other: Viewer = { role: 'PLAYER', userId: randomUUID() };
    expect(await attuneItem(campaignId, other, characterId, 'ring', true)).toEqual({ ok: false, error: NOT_YOUR_TOKEN });
    expect(item(await data(), 'ring').attuned).toBeFalsy();
    expect(await attuneItem(campaignId, gm, characterId, 'ring', true)).toEqual({ ok: true });
    expect(item(await data(), 'ring').attuned).toBe(true);
  });
});

describe('saving the sheet', () => {
  /** The fixture sheet with what the 5e schema asks of a whole sheet. */
  const whole = (inventory: any[]) => {
    const sheet = sheetWith(inventory);
    const score = { score: 10, modifier: 0 };
    return { ...sheet, characterName: 'Ladina', race: 'Humana', proficiencyBonus: 2, stats: { strength: score, intelligence: score, charisma: score, ...sheet.stats } };
  };
  const save = async (who: 'player' | 'gm', inventory: any[]) =>
    (await signedIn(who === 'gm' ? gmEmail : playerEmail)).put(`/api/characters/${characterId}`).send({ data: whole(inventory) });
  const needs = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, quantity: 1, requiresAttunement: true, ...extra });

  it("a player's save lowers a library item's quantity and never raises it; the GM's does", async () => {
    const id = await libraryItem('potion', { kind: 'consumable' });
    const potion = (quantity: number, over: Record<string, unknown> = {}) => ({ id: 'p', name: 'Poção', quantity, campaignItemId: id, ...over });
    const quantities = async () => (await data()).inventory.map((i: any) => [i.quantity, i.campaignItemId === id]);
    await setInventory([potion(1)]);
    expect((await save('player', [potion(50), potion(50), { id: 'rope', name: 'Corda', quantity: 9 }])).status).toBe(200);
    expect(await quantities()).toEqual([[1, true], [50, false], [9, false]]);
    expect((await save('gm', [potion(5)])).status).toBe(200);
    expect(await quantities()).toEqual([[5, true]]);
    expect((await save('player', [potion(2)])).status).toBe(200);
    expect((await save('player', [potion(5)])).status).toBe(200);
    expect(await quantities()).toEqual([[2, true]]);
  });

  it('a save of the sheet as it is keeps the library item, its uses, attunement and the worn slot', async () => {
    const amulet = await libraryItem('amulet', { requiresAttunement: true });
    const worn = { id: 'amu', name: 'Amuleto', quantity: 1, slot: 'neck', campaignItemId: amulet, requiresAttunement: true, attuned: true, effectUses: { fx: 1 } };
    await setInventory([worn]);
    for (const who of ['player', 'gm'] as const) {
      const res = await save(who, (await data()).inventory);
      expect(res.status).toBe(200);
      expect(item(await data(), 'amu')).toMatchObject(worn);
    }
  });

  it('a player cannot change the library fields of a library entry, nor make an entry a library one', async () => {
    const amulet = await libraryItem('amulet', { requiresAttunement: true });
    const other = await libraryItem('ring');
    const worn = { id: 'amu', name: 'Amuleto', quantity: 1, slot: 'neck', campaignItemId: amulet, requiresAttunement: true, attuned: true, effectUses: { fx: 1 } };
    await setInventory([worn]);
    const res = await save('player', [
      { ...worn, campaignItemId: other, requiresAttunement: false, attuned: false, effectUses: { fx: 0 } },
      { id: 'new', name: 'Novo', quantity: 1, campaignItemId: amulet, effectUses: { fx: 0 } },
    ]);
    expect(res.status).toBe(200);
    const sheet = await data();
    expect(item(sheet, 'amu')).toMatchObject(worn);
    expect(item(sheet, 'new').campaignItemId).toBeUndefined();
    expect(item(sheet, 'new').effectUses).toBeUndefined();
  });

  it('a player cannot attune a fourth item by saving the sheet', async () => {
    const before = [needs('a', { attuned: true }), needs('b', { attuned: true }), needs('c', { attuned: true }), needs('d')];
    await setInventory(before);
    const res = await save('player', [...before.slice(0, 3), needs('d', { attuned: true })]);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(ATTUNE_LIMIT);
    expect(item(await data(), 'd').attuned).toBeFalsy();
  });

  it('a copy whose item no longer needs attunement does not count toward the three on a save', async () => {
    const amulet = await libraryItem('amulet', { requiresAttunement: false });
    const freed = needs('amu', { campaignItemId: amulet, attuned: true });
    await setInventory([freed, needs('b', { attuned: true }), needs('c', { attuned: true }), needs('d')]);
    for (const who of ['player', 'gm'] as const) {
      expect((await save(who, [freed, ...['b', 'c', 'd'].map((id) => needs(id, { attuned: true }))])).status).toBe(200);
      // Its attunement ends with the save: three are stored attuned, never four.
      expect(((await data()).inventory as any[]).filter((i) => i.attuned).map((i) => i.id)).toEqual(['b', 'c', 'd']);
      expect((await save(who, [freed, ...['b', 'c', 'd', 'e'].map((id) => needs(id, { attuned: true }))])).status).toBe(400);
    }
  });

  it('a sheet saved while an item needed no attunement can still be saved when it needs it again', async () => {
    for (const who of ['player', 'gm'] as const) {
      const amulet = await libraryItem('amulet', { requiresAttunement: true });
      await setInventory([needs('amu', { campaignItemId: amulet, attuned: true }), ...['b', 'c'].map((id) => needs(id, { attuned: true })), needs('d')]);
      const setNeeds = (requiresAttunement: boolean) => prisma.campaignItem.update({ where: { id: amulet }, data: { requiresAttunement } });
      await setNeeds(false);
      expect((await save(who, ((await data()).inventory as any[]).map((i) => (i.id === 'd' ? { ...i, attuned: true } : i)))).status).toBe(200);
      await setNeeds(true);
      expect((await save(who, (await data()).inventory)).status).toBe(200);
      expect(((await data()).inventory as any[]).filter((i) => i.attuned)).toHaveLength(3);
    }
  });

  it('the GM may change the library fields, but not leave four items attuned', async () => {
    const amulet = await libraryItem('amulet', { requiresAttunement: true });
    await setInventory([{ id: 'amu', name: 'Amuleto', quantity: 1, campaignItemId: amulet, requiresAttunement: true, attuned: true, effectUses: { fx: 1 } }]);
    const changed = await save('gm', [{ id: 'amu', name: 'Amuleto', quantity: 1, campaignItemId: amulet, requiresAttunement: true, attuned: false, effectUses: { fx: 0 } }]);
    expect(changed.status).toBe(200);
    expect(item(await data(), 'amu')).toMatchObject({ attuned: false, effectUses: { fx: 0 } });

    const four = await save('gm', ['a', 'b', 'c', 'd'].map((id) => needs(id, { attuned: true })));
    expect(four.status).toBe(400);
    expect(four.body.message).toBe(ATTUNE_LIMIT);
    expect(item(await data(), 'a')).toBeUndefined();
  });
});

describe('a sheet that arrives whole, not through a save', () => {
  const blank = getBlankTemplate(GameSystem.FIFTH_EDITION).data;
  const gift = (id: string, campaignItemId: string) => ({ id, name: 'Anel', quantity: 1, campaignItemId, requiresAttunement: true, attuned: true, effectUses: { fx: 1 } });
  const plain = (id: string) => ({ id, name: 'Anel', quantity: 1, requiresAttunement: true });
  const ring = (inCampaign = campaignId) => libraryItem('ring', { requiresAttunement: true, campaignId: inCampaign });
  const create = async (email: string, into: string | null, inventory: any[]) =>
    (await signedIn(email)).post('/api/characters').send({ name: 'Cópia', gameSystem: 'FIFTH_EDITION', ...(into ? { campaignId: into } : {}), data: { ...blank, inventory } });
  const inventoryOf = async (id: string) => ((await prisma.character.findUniqueOrThrow({ where: { id } })).data as any).inventory;
  const assign = async (email: string, id: string, to: string | null) =>
    expect((await (await signedIn(email)).post(`/api/characters/${id}/assign`).send({ campaignId: to })).status).toBe(200);

  afterAll(async () => { await prisma.character.deleteMany({ where: { userId: { in: [gmId, playerId] }, id: { not: characterId } } }); });

  it('a player creates one with plain items, in the campaign or in none', async () => {
    const id = await ring();
    for (const into of [campaignId, null]) {
      const made = await create(playerEmail, into, [gift('a', id)]);
      expect(made.status).toBe(201);
      const [entry] = await inventoryOf(made.body.character.id);
      expect(entry).toMatchObject({ id: 'a', name: 'Anel', requiresAttunement: true });
      for (const field of ['campaignItemId', 'attuned', 'effectUses']) expect(entry).not.toHaveProperty(field);
    }
  });

  it('nobody creates one attuned to four items', async () => {
    const four = ['a', 'b', 'c', 'd'].map((n) => ({ ...plain(n), attuned: true }));
    for (const email of [playerEmail, gmEmail]) {
      const made = await create(email, campaignId, four);
      expect([made.status, made.body.message]).toEqual([400, ATTUNE_LIMIT]);
    }
  });

  it("the GM's keeps the links to the campaign's own library, and to no other", async () => {
    const [own, foreign] = [await ring(), await ring(otherCampaignId)];
    const made = await create(gmEmail, campaignId, [gift('a', own), gift('b', foreign)]);
    expect(made.status).toBe(201);
    const [a, b] = await inventoryOf(made.body.character.id);
    expect(a).toMatchObject(gift('a', own));
    expect(b).not.toHaveProperty('campaignItemId');
    expect(b).not.toHaveProperty('attuned');
  });

  it("a player's copy has plain items, and the campaign's GM's keeps the links", async () => {
    const id = await ring();
    const copyOf = async (email: string, userId: string) => {
      const made = await prisma.character.create({ data: { userId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Dona', data: { ...blank, inventory: [gift('a', id)] } as any } });
      const copied = await (await signedIn(email)).post(`/api/characters/${made.id}/copy`).send({});
      expect(copied.status).toBe(201);
      await assign(email, copied.body.character.id, campaignId);
      return (await inventoryOf(copied.body.character.id))[0];
    };
    const own = await copyOf(playerEmail, playerId);
    expect(own).toMatchObject(plain('a'));
    for (const field of ['campaignItemId', 'attuned', 'effectUses']) expect(own).not.toHaveProperty(field);
    expect(await copyOf(gmEmail, gmId)).toMatchObject(gift('a', id));
  });

  it('a character that leaves and comes back has what the GM gave it as it was', async () => {
    const id = await ring();
    await setInventory([gift('a', id)]);
    await assign(playerEmail, characterId, null);
    // Saved while in no campaign, it neither loses the link nor wins back the use.
    const saved = await (await signedIn(playerEmail)).put(`/api/characters/${characterId}`).send({ data: { ...blank, inventory: [{ ...gift('a', id), effectUses: {} }] } });
    expect(saved.status).toBe(200);
    await assign(playerEmail, characterId, campaignId);
    expect((await data()).inventory[0]).toMatchObject(gift('a', id));
  });

  it("in a campaign of their own, a player cannot write another campaign's library into a sheet they then bring", async () => {
    const mine = (await createTestCampaign(playerId, { name: 'Library inventory, mine', gameSystem: 'FIFTH_EDITION' })).id;
    await prisma.campaignMembership.create({ data: { userId: playerId, campaignId: mine, role: 'GM', characterIds: [] } });
    try {
      const id = await ring();
      const made = await create(playerEmail, mine, [gift('a', id)]);
      const made2 = made.body.character.id as string;
      const save = async (inventory: any[]) => {
        const answer = await (await signedIn(playerEmail)).put(`/api/characters/${made2}`).send({ data: { ...blank, inventory } });
        expect(answer.status).toBe(200);
      };
      await save([gift('a', id)]);
      expect((await inventoryOf(made2))[0]).not.toHaveProperty('campaignItemId');
      // Nor give back the uses of one the other GM did give.
      await prisma.character.update({ where: { id: made2 }, data: { data: { ...blank, inventory: [gift('a', id)] } as any } });
      await save([{ ...gift('a', id), effectUses: {} }]);
      expect((await inventoryOf(made2))[0]).toMatchObject(gift('a', id));
      // Their own library they write as any GM does.
      const own = await ring(mine);
      await save([gift('c', own)]);
      await save([{ ...gift('c', own), effectUses: { fx: 0 } }]);
      expect((await inventoryOf(made2))[0]).toMatchObject({ campaignItemId: own, effectUses: { fx: 0 } });
    } finally {
      await cleanupCampaigns([mine]);
    }
  });
});
