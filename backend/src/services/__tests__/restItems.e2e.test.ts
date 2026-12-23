/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets are JSON read loosely */
/**
 * What a rest gives back of the campaign library's items: the charges and the
 * once-per-rest uses of their effects, by when each recharges, whether the
 * item is worn or in the backpack, and the undo, which takes back only what
 * the rest gave. Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { undoAction } from '../actionResolver';
import { giveItem } from '../inventory';
import { takeRest } from '../rest';
import type { Viewer } from '../../rules/actions/actionCard';

let gmId: string;
let campaignId: string;
let otherCampaignId: string;
let characterId: string;
let gm: Viewer;

const effect = (id: string, limit: Record<string, unknown>) => ({ id, when: { on: 'always' }, if: [], do: { do: 'note', text: 'Inventada.' }, limit });
/** One effect of each kind of recharge. */
const EFFECTS = [
  effect('curta', { kind: 'charges', max: 3, recharge: 'short' }),
  effect('longa', { kind: 'charges', max: 5, recharge: 'long' }),
  effect('nunca', { kind: 'charges', max: 2, recharge: 'none' }),
  effect('vezCurta', { kind: 'oncePerRest', rest: 'short' }),
  effect('vezLonga', { kind: 'oncePerRest', rest: 'long' }),
];
const SPENT = { curta: 2, longa: 4, nunca: 1, vezCurta: 1, vezLonga: 1 };

async function libraryItem(name: string, over: Record<string, unknown> = {}): Promise<string> {
  const row = await prisma.campaignItem.create({
    data: { campaignId, createdById: gmId, name, kind: 'ring', rarity: 'uncommon', effects: EFFECTS, ...over } as any,
  });
  return row.id;
}

const data = async (): Promise<any> => (await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data;
const entry = async (id: string): Promise<any> => (await data()).inventory.find((i: any) => i.id === id);
async function setInventory(inventory: any[]): Promise<void> {
  const sheet = { name: 'Aldra', class: 'Guerreiro', level: 1, armorClass: 10, hp: { current: 10, maximum: 10, temporary: 0 }, inventory, attacks: [] };
  await prisma.character.update({ where: { id: characterId }, data: { data: sheet } });
}
/** Sets the uses spent of an entry, as playing on would. */
async function spend(id: string, effectUses: Record<string, number>): Promise<void> {
  const sheet = await data();
  sheet.inventory = sheet.inventory.map((i: any) => (i.id === id ? { ...i, effectUses } : i));
  await prisma.character.update({ where: { id: characterId }, data: { data: sheet } });
}

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}
const rest = async (kind: 'short' | 'long') => ok(await takeRest(campaignId, gm, [characterId], kind));
const undo = async (messageId: string) => ok(await undoAction(campaignId, gm, messageId));

beforeAll(async () => {
  gmId = (await createTestUser({ displayName: 'Rest items GM' })).id;
  gm = { role: 'GM', userId: gmId };
  campaignId = (await createTestCampaign(gmId, { name: 'Rest items', gameSystem: 'FIFTH_EDITION' })).id;
  otherCampaignId = (await createTestCampaign(gmId, { name: 'Rest items, another', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  characterId = (await prisma.character.create({ data: { userId: gmId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Aldra', data: {} } })).id;
});

afterAll(async () => {
  await prisma.message.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe('a rest recharges the library items', () => {
  it('a short rest gives back what recharges on one, and nothing else', async () => {
    const ring = await libraryItem('Anel da Maré');
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, slot: 'ring1', campaignItemId: ring, effectUses: SPENT }]);
    const out = await rest('short');
    expect((await entry('anel')).effectUses).toEqual({ longa: 4, nunca: 1, vezLonga: 1 });
    expect(out.card.extraText).toBe('Aldra: Anel da Maré: cargas');
  });

  it('a long rest gives back the short and the long ones, never those that do not recharge', async () => {
    const ring = await libraryItem('Anel da Maré');
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, slot: 'ring1', campaignItemId: ring, effectUses: SPENT }]);
    await rest('long');
    expect((await entry('anel')).effectUses).toEqual({ nunca: 1 });
  });

  it('counts an item in the backpack, one not attuned and one archived, and leaves no empty count', async () => {
    const ring = await libraryItem('Anel guardado', { requiresAttunement: true, archivedAt: new Date() });
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring, effectUses: { curta: 1 } }]);
    const out = await rest('short');
    expect(await entry('anel')).not.toHaveProperty('effectUses');
    expect(out.card.extraText).toContain('Anel guardado: cargas');
  });

  it('names an item once for two copies, and not at all when nothing came back', async () => {
    const ring = await libraryItem('Anel gêmeo');
    const copy = (id: string, effectUses: Record<string, number>) => ({ id, name: 'Anel', quantity: 1, campaignItemId: ring, effectUses });
    await setInventory([copy('a', { curta: 1 }), copy('b', { curta: 3 })]);
    expect((await rest('short')).card.extraText).toBe('Aldra: Anel gêmeo: cargas');
    await setInventory([copy('a', { nunca: 1, longa: 1 })]);
    expect((await rest('short')).card.extraText).toBe('Aldra: nada a recuperar');
  });

  it('drops the count of the charges of the item when no effect shares them any more, without a word, and its undo brings it back', async () => {
    const own = await libraryItem('Cajado mudado');
    const shares = { kind: 'charges', max: 10, recharge: 'none', shared: true };
    const still = await libraryItem('Cajado', { effects: [{ id: 'a', when: { on: 'always' }, if: [], do: { do: 'note', text: 'x' }, limit: shares }] });
    const staff = (id: string, campaignItemId: string) => ({ id, name: 'Cajado', quantity: 1, campaignItemId, effectUses: { '*': 7 } });
    await setInventory([staff('mudado', own), staff('igual', still)]);
    const out = await rest('short');
    expect(await entry('mudado')).not.toHaveProperty('effectUses');
    expect((await entry('igual')).effectUses).toEqual({ '*': 7 });
    expect(out.card.extraText).toBe('Aldra: nada a recuperar');
    await undo(out.messageId);
    expect((await entry('mudado')).effectUses).toEqual({ '*': 7 });
  });

  it("leaves alone another campaign's item and an effect the item no longer has", async () => {
    const ring = await libraryItem('Anel');
    const foreign = await libraryItem('Anel alheio', { campaignId: otherCampaignId });
    await setInventory([
      { id: 'fora', name: 'Anel', quantity: 1, campaignItemId: foreign, effectUses: { curta: 1 } },
      { id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring, effectUses: { sumiu: 1 } },
    ]);
    await rest('long');
    expect((await entry('fora')).effectUses).toEqual({ curta: 1 });
    expect((await entry('anel')).effectUses).toEqual({ sumiu: 1 });
  });
});

describe('undoing the rest', () => {
  it('takes the uses back and keeps an item given in between', async () => {
    const ring = await libraryItem('Anel da Maré');
    const boots = await libraryItem('Botas novas', { kind: 'boots' });
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, slot: 'ring1', campaignItemId: ring, effectUses: SPENT }]);
    const { messageId } = await rest('long');
    ok(await giveItem(campaignId, gm, characterId, { campaignItemId: boots }, 1));
    expect((await undo(messageId)).partial).toBe(false);
    const { inventory } = await data();
    expect(inventory.map((i: any) => i.campaignItemId)).toEqual([ring, boots]);
    expect(inventory[0]).toMatchObject({ slot: 'ring1', effectUses: SPENT });
  });

  it('keeps what was spent since, up to what the effect holds, and says it was partial', async () => {
    const ring = await libraryItem('Anel da Maré');
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring, effectUses: { curta: 2, longa: 1, nunca: 1 } }]);
    const { messageId } = await rest('long');
    await spend('anel', { curta: 2, longa: 1, nunca: 2 });
    expect((await undo(messageId)).partial).toBe(true);
    expect((await entry('anel')).effectUses).toEqual({ curta: 3, longa: 2, nunca: 2 });
  });

  it('leaves alone uses the rest did not give', async () => {
    const ring = await libraryItem('Anel da Maré');
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring, effectUses: { longa: 1 } }]);
    const { messageId } = await rest('short');
    await spend('anel', { longa: 3 });
    expect((await undo(messageId)).partial).toBe(false);
    expect((await entry('anel')).effectUses).toEqual({ longa: 3 });
  });

  it('passes over an entry that has left the inventory, and says it was partial', async () => {
    const ring = await libraryItem('Anel da Maré');
    await setInventory([{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: ring, effectUses: { curta: 1 } }]);
    const { messageId } = await rest('short');
    await setInventory([{ id: 'corda', name: 'Corda', quantity: 1 }]);
    expect((await undo(messageId)).partial).toBe(true);
    expect((await data()).inventory).toEqual([{ id: 'corda', name: 'Corda', quantity: 1 }]);
  });

  it('puts back no more of the charges of the item than it holds since an effect shares them again', async () => {
    const staff = await libraryItem('Cajado mudado');
    await setInventory([{ id: 'cajado', name: 'Cajado', quantity: 1, campaignItemId: staff, effectUses: { '*': 5 } }]);
    const { messageId } = await rest('long');
    await prisma.campaignItem.update({ where: { id: staff }, data: { effects: [effect('a', { kind: 'charges', max: 3, recharge: 'long', shared: true })] as any } });
    await spend('cajado', { '*': 2 });
    expect((await undo(messageId)).partial).toBe(true);
    expect((await entry('cajado')).effectUses).toEqual({ '*': 3 });
  });
});
