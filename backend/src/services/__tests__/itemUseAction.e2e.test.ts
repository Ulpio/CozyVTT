/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Using a library item from the action list, against the database: what the
 * list offers and why not, healing, damage, conditions and notes, the charges
 * and the potion they spend, the share of the turn, and the undo of it all.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { attuneItem, giveItem } from '../inventory';
import { listActions, resolveAction, rollPendingSave, undoAction, type ActionRequest } from '../actionResolver';
import { takeRest } from '../rest';
import { beginTurn, clearState, flushCombatWrites, getState, setState } from '../../websocket/initiativeState';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';

/** Rolls these numbers in order, whatever the die; throws when asked for more. */
function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('ran out of seeded rolls');
    return values[i++];
  };
}

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}

const onUse = (id: string, action: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  ({ id, when: { on: 'use', cost: 'action' }, if: [], limit: { kind: 'always' }, ...over, do: action });
const charges = (max: number) => ({ kind: 'charges', max, recharge: 'long' });
const cost = (c: string) => ({ when: { on: 'use', cost: c } });
const heal = { do: 'heal', amount: '1d4+1', temporary: false };
const burn = { do: 'extraDamage', dice: '2d6', damageType: 'fire' };
const note = { do: 'note', text: 'A luz se acende' };
const poison = { do: 'applyCondition', condition: 'poisoned', save: { ability: 'con', dc: 13 } };

function sheetWith(inventory: any[], over: Record<string, unknown> = {}): any {
  const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
  return {
    characterName: 'Heroína', class: 'Mago', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: { strength: stat(10), dexterity: stat(10), constitution: stat(10), intelligence: stat(10), wisdom: stat(10), charisma: stat(10) },
    hp: { current: 20, maximum: 40, temporary: 0 },
    attacks: [{ name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente' }],
    inventory,
    ...over,
  };
}

const statBlock = { ac: 13, hpMax: 90, creatureType: 'Morto-vivo Médio', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});
/** The hero stands on column 10: `col` 22 is 60 feet away, 23 is 65. */
const beast = (id: string, col: number, over: Record<string, unknown> = {}) =>
  token({ id, name: `Fera ${id}`, position: { x: col, y: 10 }, type: 'npc', hp: { current: 90, max: 90, temp: 0 }, statBlock, ...over });

let gmId: string;
let p1Id: string;
let p2Id: string;
let campaignId: string;
let mapId: string;
let otherMapId: string;
let heroId: string;
let allyId: string;
let gm: Viewer;
let p1: Viewer;
let p2: Viewer;

async function libraryItem(name: string, effects: unknown[], kind: string, over: Record<string, unknown> = {}): Promise<string> {
  return (await prisma.campaignItem.create({ data: { campaignId, createdById: gmId, name, kind, rarity: 'uncommon', effects, ...over } as any })).id;
}
const wand = async (effects: unknown[], over: Record<string, unknown> = {}) =>
  ({ id: 'wand', name: 'Varinha', quantity: 1, slot: 'main', equipped: true, campaignItemId: await libraryItem('Varinha do Broto', effects, 'staff'), ...over });
const potion = async (effects: unknown[], quantity: number, over: Record<string, unknown> = {}) =>
  ({ id: 'potion', name: 'Poção', quantity, notes: 'na bolsa', campaignItemId: await libraryItem('Poção de Seiva', effects, 'consumable'), ...over });

const setSheet = (id: string, data: any) => prisma.character.update({ where: { id }, data: { data } });
const carry = (...inventory: any[]) => setSheet(heroId, sheetWith(inventory));
const sheetOf = async (id = heroId) => (await prisma.character.findUniqueOrThrow({ where: { id } })).data as any;
const entryOf = async (id: string) => (await sheetOf()).inventory.find((i: any) => i.id === id);
const heroToken = (over: Record<string, unknown> = {}) =>
  token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player', ...over });
const allyToken = (over: Record<string, unknown> = {}) =>
  token({ id: 'ally', name: 'Aliada', position: { x: 9, y: 10 }, characterId: allyId, controlledBy: p2Id, type: 'player', ...over });
const setTokens = (...others: any[]) => prisma.map.update({ where: { id: mapId }, data: { tokens: [heroToken(), ...others] } });
const tokenOf = async (id: string) => ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).find((t) => t.id === id);

const WAND = 'item-use:wand:action';
const POTION = 'item-use:potion:action';
const use = (actionId: string, rng: Rng, over: Partial<ActionRequest> = {}, by: Viewer = p1) =>
  resolveAction(campaignId, by, { mapId, actorTokenId: 'hero', actionId, mode: 'normal', ...over }, rng);
const listed = async () => {
  const out = await listActions(campaignId, p1, mapId, 'hero');
  if ('error' in out) throw new Error(out.error);
  return out.options;
};
const itemsListed = async () => (await listed()).filter((o) => o.group === 'items');
const undo = async (messageId: string) => ok(await undoAction(campaignId, gm, messageId));

const startFight = (first: string) => setState(campaignId, beginTurn({
  active: true, round: 1, currentTokenId: null,
  combatants: ['hero', 'near'].map((tokenId, i) => (
    { tokenId, mapId, name: tokenId, imageUrl: '', initiative: 20 - i, hp: null, type: 'player', disposition: null, characterId: i === 0 ? heroId : null })),
}, first));
const spendOf = () => getState(campaignId).spend.hero;

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2'].map((n) => createTestUser({ displayName: `Item use ${n}` })));
  [gmId, p1Id, p2Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  p2 = { role: 'PLAYER', userId: p2Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Item use', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const character = (userId: string, name: string) =>
    prisma.character.create({ data: { userId, campaignId, gameSystem: 'FIFTH_EDITION', name, data: sheetWith([]) } });
  heroId = (await character(p1Id, 'Heroína')).id;
  allyId = (await character(p2Id, 'Aliada')).id;
  const map = (name: string) => prisma.map.create({
    data: {
      campaignId, name, imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [],
    },
  });
  mapId = (await map('Arena')).id;
  otherMapId = (await map('Porão')).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  clearState(campaignId);
  await setSheet(allyId, sheetWith([]));
  await setTokens(beast('near', 11), allyToken());
});

afterAll(async () => {
  clearState(campaignId);
  await flushCombatWrites();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, p1Id, p2Id]);
  await prisma.$disconnect();
});

describe('what the list offers', () => {
  it('a worn item with a use effect, with its uses left, after everything else', async () => {
    const effect = onUse('h', heal, { limit: charges(3) });
    await carry(await wand([effect], { effectUses: { h: 1 } }));
    const options = await listed();
    expect(options[options.length - 1]).toEqual({
      id: WAND, name: 'Varinha do Broto', group: 'items', resolution: 'item', cost: 'action', reach: { kind: 'touch' },
      effects: [{ key: 'item:wand:h', effect, usesLeft: 2 }],
    });
  });

  it('one that cannot be used now, with the reason, and the server refuses it', async () => {
    const effects = [onUse('h', heal, { limit: charges(3) })];
    const asks = await libraryItem('Varinha Fiel', effects, 'staff', { requiresAttunement: true });
    for (const [entry, reason, error] of [
      [await wand(effects, { effectUses: { h: 3 } }), 'charges', 'Sem usos restantes.'],
      [await wand(effects, { slot: undefined, equipped: false }), 'equip', 'Equipe o item antes de usar.'],
      [await wand(effects, { campaignItemId: asks }), 'attune', 'Sintonize o item antes de usar.'],
    ] as const) {
      await carry(entry);
      startFight('hero');
      expect(await itemsListed()).toMatchObject([{ id: WAND, unavailable: reason }]);
      expect(await use(WAND, seq())).toEqual({ ok: false, error });
      expect(spendOf().action).toBe(false);
    }
  });

  it('nothing new for a character with no such item', async () => {
    await carry();
    const before = await listed();
    await carry(
      { id: 'rope', name: 'Corda', quantity: 1 },
      { ...(await wand([{ id: 'ac', when: { on: 'always' }, if: [], limit: { kind: 'always' }, do: { do: 'bonus', to: 'ac', amount: 1 } }])) },
    );
    expect(await listed()).toEqual(before);
    expect(before.map((o) => o.group)).not.toContain('items');
  });
});

describe('a wand that heals', () => {
  it('heals its user, spends one of three charges, and the undo gives both back', async () => {
    await carry(await wand([onUse('h', heal, { limit: charges(3) })]));
    const { card, messageId } = ok(await use(WAND, seq(3)));
    expect(card).toMatchObject({ actionName: 'Varinha do Broto', actor: { tokenId: 'hero' }, targets: [{ tokenId: 'hero', healing: 4, hpBefore: 20, hpAfter: 24 }] });
    expect(card).not.toHaveProperty('itemOptionsUnused');
    expect((await sheetOf()).hp.current).toBe(24);
    expect((await itemsListed())[0].effects![0].usesLeft).toBe(2);
    expect((await undo(messageId)).partial).toBe(false);
    expect((await sheetOf()).hp.current).toBe(20);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
  });

  it('heals a creature it touches, and no one farther', async () => {
    await carry(await wand([onUse('h', heal)]));
    ok(await use(WAND, seq(2), { targetTokenId: 'ally' }));
    expect((await sheetOf(allyId)).hp.current).toBe(23);
    await setTokens(allyToken({ position: { x: 12, y: 10 } }));
    expect(await use(WAND, seq(), { targetTokenId: 'ally' })).toEqual({ ok: false, error: 'Out of range' });
    expect(await use(WAND, seq(), { targetTokenId: 'nobody' })).toEqual({ ok: false, error: 'Invalid target' });
  });

  it('gives temporary hit points to a sheet and to a creature with none, told on the card and undone', async () => {
    await carry(await wand([onUse('t', { do: 'heal', amount: '5', temporary: true })]));
    const own = ok(await use(WAND, seq()));
    expect(own.card.targets[0]).toMatchObject({ temporaryHealing: 5, temp: 5, hpBefore: 20, hpAfter: 20, hpMax: 40 });
    expect(own.card.targets[0]).not.toHaveProperty('healing');
    expect((projectActionCard(own.card, p2) as any).targets[0].temporaryHealing).toBe(5);
    await undo(own.messageId);
    expect((await sheetOf()).hp).toMatchObject({ current: 20, temporary: 0 });
    const other = ok(await use(WAND, seq(), { targetTokenId: 'near' }));
    expect((await tokenOf('near')).hp).toEqual({ current: 90, max: 90, temp: 5 });
    await undo(other.messageId);
    expect((await tokenOf('near')).hp).toEqual({ current: 90, max: 90, temp: 0 });
  });

  it('refuses what a use does not take', async () => {
    await carry(await wand([onUse('h', heal)]));
    expect(await use(WAND, seq(), { area: { anchor: { x: 1, y: 1 } } })).toMatchObject({ ok: false });
    expect(await use(WAND, seq(), { amount: 3 })).toMatchObject({ ok: false });
    expect(await use(WAND, seq(), { itemEffects: ['item:wand:h'] })).toMatchObject({ ok: false });
    expect(await use(WAND, seq(), { targetTokenIds: ['hero', 'ally'] })).toMatchObject({ ok: false });
    expect(await use(WAND, seq(), {}, p2)).toMatchObject({ ok: false, error: 'Not your token' });
  });
});

describe('a use undone after a rest gave it back', () => {
  const rest = async () => ok(await takeRest(campaignId, gm, [heroId], 'long'));
  const daily = { limit: { kind: 'oncePerRest', rest: 'long' } };
  const spent = async () => (await entryOf('wand')).effectUses ?? {};

  it('is not spent again when the rest is undone too', async () => {
    await carry(await wand([onUse('d', note, daily), onUse('c', note, { ...cost('bonus'), limit: { ...charges(5), shared: true } })]));
    const [once, charge] = [ok(await use(WAND, seq())), ok(await use('item-use:wand:bonus', seq()))];
    const { messageId } = await rest();
    expect(await spent()).toEqual({});
    await undo(once.messageId);
    expect((await undo(messageId)).partial).toBe(false);
    // The charge nobody took back is spent again.
    expect(await spent()).toEqual({ '*': 1 });
    await undo(charge.messageId);
    expect(await spent()).toEqual({});
  });

  it('comes off the rest that gave it back, not off a later one', async () => {
    await carry(await wand([onUse('c', note, { limit: charges(5) })]));
    const first = ok(await use(WAND, seq()));
    const gaveItBack = await rest();
    await use(WAND, seq());
    const later = await rest();
    await undo(first.messageId);
    await undo(later.messageId);
    expect(await spent()).toEqual({ c: 1 });
    await undo(gaveItBack.messageId);
    expect(await spent()).toEqual({ c: 1 });
  });
});

describe('a potion', () => {
  it('is used from the backpack, one at a time, until it is gone', async () => {
    await carry(await potion([onUse('h', heal, { limit: charges(1) })], 2));
    const [before] = [await entryOf('potion')];
    const first = ok(await use(POTION, seq(1)));
    expect(await entryOf('potion')).toEqual({ ...before, quantity: 1 });
    const second = ok(await use(POTION, seq(1)));
    expect(await entryOf('potion')).toBeUndefined();
    expect(await itemsListed()).toEqual([]);
    expect(await use(POTION, seq())).toEqual({ ok: false, error: 'Esse item acabou.' });
    await undo(second.messageId);
    expect(await entryOf('potion')).toEqual({ ...before, quantity: 1 });
    await undo(first.messageId);
    expect(await entryOf('potion')).toEqual(before);
    expect((await sheetOf()).hp.current).toBe(20);
  });

  it('comes back one for each use undone, whichever is undone first', async () => {
    await carry(await potion([onUse('h', heal)], 2));
    const first = ok(await use(POTION, seq(1)));
    ok(await use(POTION, seq(1)));
    await undo(first.messageId);
    expect((await entryOf('potion')).quantity).toBe(1);
  });

  it('keeps the once-a-rest count of its stack through the last one and its undo', async () => {
    await carry(await potion([onUse('h', heal, { limit: { kind: 'oncePerRest', rest: 'long' } })], 1));
    const { messageId } = ok(await use(POTION, seq(1)));
    expect(await entryOf('potion')).toBeUndefined();
    await undo(messageId);
    expect(await entryOf('potion')).not.toHaveProperty('effectUses');
    expect((await itemsListed())[0]).not.toHaveProperty('unavailable');
  });

  it('comes back beside an entry of its id that is no longer the item of the library', async () => {
    const rest = { limit: { kind: 'oncePerRest', rest: 'long' } };
    const whole = await potion([onUse('h', heal, rest)], 2);
    await carry(whole);
    const { messageId } = ok(await use(POTION, seq(1)));
    const { campaignItemId, effectUses, ...plain } = await entryOf('potion');
    expect([campaignItemId, effectUses]).toEqual([whole.campaignItemId, { h: 1 }]);
    await carry(plain);
    await undo(messageId);
    const [kept, back, ...more] = (await sheetOf()).inventory;
    expect(more).toEqual([]);
    expect(kept).toEqual(plain);
    expect(back).toEqual({ ...whole, id: expect.stringMatching(/^inv-/), quantity: 1 });
    expect(await itemsListed()).toMatchObject([{ id: `item-use:${back.id}:action`, effects: [{ usesLeft: 1 }] }]);
  });

  it('goes back on the stack as it is now, or alone when the stack was deleted', async () => {
    const item = await potion([onUse('h', heal)], 3);
    for (const [now, after] of [[[{ ...item, quantity: 5 }], 6], [[], 1]] as const) {
      await carry(item);
      const { messageId } = ok(await use(POTION, seq(1)));
      await carry(...now);
      await undo(messageId);
      expect((await sheetOf()).inventory).toEqual([{ ...item, quantity: after }]);
    }
  });

  it('comes back beside the same potion given again after the last one', async () => {
    const item = await potion([onUse('h', heal)], 1);
    await carry(item);
    const { messageId } = ok(await use(POTION, seq(1)));
    ok(await giveItem(campaignId, gm, heroId, { campaignItemId: item.campaignItemId }, 1));
    const [given] = (await sheetOf()).inventory;
    await undo(messageId);
    expect((await sheetOf()).inventory).toEqual([given, item]);
    expect(await itemsListed()).toHaveLength(2);
  });

  it('with none left says so', async () => {
    await carry(await potion([onUse('h', heal)], 0));
    expect(await itemsListed()).toMatchObject([{ unavailable: 'quantity' }]);
    expect(await use(POTION, seq())).toEqual({ ok: false, error: 'Esse item acabou.' });
  });

  it('that left the backpack some other way, or was never there, did not run out', async () => {
    await carry(await potion([onUse('h', heal)], 2, { id: 'given' }));
    ok(await use('item-use:given:action', seq(1)));
    await carry();
    const cannot = { ok: false, error: 'This action cannot be resolved' };
    expect(await use('item-use:other:action', seq())).toEqual(cannot);
    expect(await use('item-use:action', seq())).toEqual(cannot);
  });

  it('the last one used twice at once counts once', async () => {
    const item = await potion([onUse('h', heal)], 1);
    await prisma.map.update({ where: { id: otherMapId }, data: { tokens: [heroToken({ id: 'hero-2' })] } });
    // On one map, and from two maps, where only the sheet's own lock stands between them.
    for (const second of [{}, { mapId: otherMapId, actorTokenId: 'hero-2' }]) {
      await carry(item);
      const messages = await prisma.message.count({ where: { campaignId } });
      const both = await Promise.all([use(POTION, seq(3), {}, gm), use(POTION, seq(3), second, gm)]);
      expect(both.filter((o) => o.ok)).toHaveLength(1);
      expect((await sheetOf()).hp.current).toBe(24);
      expect(await entryOf('potion')).toBeUndefined();
      expect(await prisma.message.count({ where: { campaignId } })).toBe(messages + 1);
    }
  });
});

describe('damage and conditions', () => {
  it('burns a creature 60 feet away, and not one at 65', async () => {
    await carry(await wand([onUse('b', burn)]));
    await setTokens(beast('edge', 22), beast('past', 23));
    expect((await itemsListed())[0].reach).toEqual({ kind: 'feet', normal: 60 });
    const { card } = ok(await use(WAND, seq(4, 5), { targetTokenId: 'edge' }));
    expect(card.targets[0]).toMatchObject({ damage: [{ total: 9, type: 'fogo', label: 'Varinha do Broto' }], hpAfter: 81 });
    expect(await use(WAND, seq(), { targetTokenId: 'past' })).toEqual({ ok: false, error: 'Out of range' });
    expect(await use(WAND, seq())).toEqual({ ok: false, error: 'Invalid target' });
  });

  it('goes through the target\'s resistance and asks for its concentration', async () => {
    await carry(await wand([onUse('b', burn)]));
    const cloak = await libraryItem('Manto Úmido', [{ id: 'r', when: { on: 'always' }, if: [], limit: { kind: 'always' }, do: { do: 'damageDefense', defense: 'resistance', damageType: 'fire' } }], 'cloak');
    await setSheet(allyId, sheetWith([{ id: 'cloak', name: 'Manto', quantity: 1, slot: 'cloak', equipped: true, campaignItemId: cloak }], { concentratingOn: { name: 'Teia' } }));
    const { card } = ok(await use(WAND, seq(4, 5), { targetTokenId: 'ally' }));
    expect(card.targets[0]).toMatchObject({ damage: [{ total: 9, taken: { total: 4, reason: 'resistance', label: 'Manto Úmido' } }], hpAfter: 16, concentrationCheckDc: 10 });
  });

  it('a condition with a save: a creature rolls at once, a player when asked, and the undo takes it off', async () => {
    await carry(await wand([onUse('c', poison, { limit: charges(1) })]));
    const { card, messageId } = ok(await use(WAND, seq(5), { targetTokenId: 'near' }));
    expect(card.targets[0]).toMatchObject({ save: { ability: 'con', dc: 13, status: 'rolled', success: false }, conditions: [{ name: 'Poisoned', status: 'applied', label: 'Varinha do Broto' }] });
    expect((await tokenOf('near')).conditions).toEqual(['Poisoned']);
    expect((await entryOf('wand')).effectUses).toEqual({ c: 1 });
    await undo(messageId);
    expect((await tokenOf('near')).conditions).toEqual([]);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');

    const asked = ok(await use(WAND, seq(), { targetTokenId: 'ally' }));
    expect(asked.card.targets[0].save!.status).toBe('pending');
    ok(await rollPendingSave(campaignId, p2, { messageId: asked.messageId, targetTokenId: 'ally', mode: 'normal' }, seq(4)));
    expect((await tokenOf('ally')).conditions).toEqual(['Poisoned']);
  });

  it('heals its user when the same use hurts someone', async () => {
    await carry(await wand([onUse('b', burn), onUse('h', heal)]));
    const { card, messageId } = ok(await use(WAND, seq(1, 1, 2), { targetTokenId: 'near' }));
    expect(card).toMatchObject({ targets: [{ tokenId: 'near', hpAfter: 88 }], itemHealing: [{ label: 'Varinha do Broto', amount: 3, gained: 3 }] });
    await undo(messageId);
    expect([(await sheetOf()).hp.current, (await tokenOf('near')).hp.current]).toEqual([20, 90]);
  });

  it('what a condition of the effect keeps out spends nothing and is named, to the GM alone about a masked target', async () => {
    const ifDragon = { if: [{ is: 'targetCreatureType', creatureType: 'dragon' }] };
    await carry(await wand([onUse('b', burn), onUse('d', burn, { ...ifDragon, limit: charges(1) })]));
    const open = ok(await use(WAND, seq(1, 1), { targetTokenId: 'near' })).card;
    expect(open.itemOptionsUnused).toMatchObject([{ key: 'item:wand:d', itemName: 'Varinha do Broto' }]);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
    await setTokens(beast('near', 11, { obscured: true }));
    const masked = ok(await use(WAND, seq(1, 1), { targetTokenId: 'near' })).card;
    expect(masked.gmItemOptionsUnused).toMatchObject([{ key: 'item:wand:d' }]);
    const read = projectActionCard(masked, p1) as any;
    expect(read).not.toHaveProperty('itemOptionsUnused');
    expect(read.targets[0].damage).toEqual([{ total: 2, breakdown: '' }]);
  });
});

describe('an effect that asks about a masked target', () => {
  const ifUndead = { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] };
  const mend = { do: 'heal', amount: '5', temporary: false };
  const shield = { do: 'heal', amount: '4', temporary: true };
  const weaken = (dc: number) => ({ do: 'applyCondition', condition: 'poisoned', save: { ability: 'con', dc } });
  const prone = { do: 'applyCondition', condition: 'prone' };
  const masked = (creatureType: string, over: Record<string, unknown> = {}) =>
    beast('near', 11, { obscured: true, hp: { current: 90, max: 90, temp: 0 }, statBlock: { ...statBlock, creatureType }, ...over });
  /** The cards of the same use on an undead and on a beast. */
  const onBoth = async (effects: unknown[], rolls: [number[], number[]], over: Record<string, unknown> = {}) => {
    const item = await wand(effects);
    const cards = [];
    for (const [i, creatureType] of ['Morto-vivo Médio', 'Fera Média'].entries()) {
      await carry(item);
      await setTokens(masked(creatureType, over));
      cards.push(ok(await use(WAND, seq(...rolls[i]), { targetTokenId: 'near' })).card);
    }
    return cards;
  };

  it.each([
    ['damage', [onUse('b', burn, ifUndead)], [[4, 5], []], {}],
    ['damage beside damage kept out by its distance', [onUse('b', burn, ifUndead), onUse('f', burn, { if: [{ is: 'targetWithin', feet: 1 }] })], [[4, 5], []], {}],
    ['damage beside the user\'s own healing', [onUse('b', burn, ifUndead), onUse('h', mend)], [[4, 5], []], {}],
    ['healing', [onUse('h', mend, ifUndead)], [[], []], { hp: { current: 50, max: 90, temp: 0 } }],
    ['healing back to whole', [onUse('h', mend, ifUndead)], [[], []], { hp: { current: 86, max: 90, temp: 0 } }],
    ['temporary hit points beside plain healing', [onUse('t', shield, ifUndead), onUse('h', mend)], [[], []], {}],
    ['a note', [onUse('n', note, ifUndead), onUse('h', mend)], [[], []], {}],
    ['a condition', [onUse('c', prone, ifUndead)], [[], []], {}],
    ['a condition with a save', [onUse('c', weaken(13), ifUndead)], [[5], []], {}],
    ['a condition whose save comes before a plain one\'s', [onUse('c', weaken(15), ifUndead), onUse('p', weaken(13))], [[5], [5]], {}],
  ] as [string, unknown[], [number[], number[]], Record<string, unknown>][])('reads the same to players whether it applied or not: %s', async (_name, effects, rolls, over) => {
    const [met, unmet] = await onBoth(effects, rolls, over);
    // When a save was rolled is the clock's alone.
    const read = (card: typeof met, viewer: Viewer) => JSON.stringify(projectActionCard(card, viewer)).replace(/"rolledAt":"[^"]+"/, '');
    for (const viewer of [p1, p2]) expect(read(met, viewer)).toBe(read(unmet, viewer));
  });

  it('beside a plain one is one total, and the GM reads every line', async () => {
    const [met, unmet] = await onBoth([onUse('b', burn), onUse('d', burn, ifUndead)], [[1, 1, 2, 2], [1, 1]]);
    expect((projectActionCard(met, p1) as any).targets[0].damage).toEqual([{ total: 6, breakdown: '' }]);
    expect((projectActionCard(unmet, p1) as any).targets[0].damage).toEqual([{ total: 2, breakdown: '' }]);
    expect((projectActionCard(met, gm) as any).targets[0].damage).toHaveLength(2);
  });

  it('is read by the player who controls the target', async () => {
    const [burnt] = await onBoth([onUse('b', burn, ifUndead)], [[4, 5], []], { controlledBy: p2Id });
    expect((projectActionCard(burnt, p2) as any).targets[0]).toMatchObject({ damage: [{ total: 9, type: 'fogo' }], state: 'wounded' });
    expect((projectActionCard(burnt, p1) as any).targets[0]).not.toHaveProperty('damage');
    const [mended] = await onBoth([onUse('h', mend, ifUndead)], [[], []], { controlledBy: p2Id });
    expect((projectActionCard(mended, p2) as any).targets[0].healing).toBe(5);
    expect((projectActionCard(mended, p1) as any).targets[0]).not.toHaveProperty('healing');
  });

  it('does not tell that the target was concentrating', async () => {
    await carry(await wand([onUse('b', burn, { if: [{ is: 'targetConcentrating' }] })]));
    const cards = [];
    for (const [over, rolls] of [[{ concentratingOn: { name: 'Teia' } }, [4, 5]], [{}, []]] as const) {
      await setSheet(allyId, sheetWith([], over));
      await setTokens(allyToken({ obscured: true, controlledBy: undefined }));
      cards.push(ok(await use(WAND, seq(...rolls), { targetTokenId: 'ally' })).card);
    }
    expect(cards[0].targets[0].concentrationCheckDc).toBe(10);
    expect(projectActionCard(cards[0], p1)).toEqual(projectActionCard(cards[1], p1));
  });

  it('spends its charge whether or not it applied, told to the GM, and the undo gives it back', async () => {
    const item = await wand([onUse('b', burn, { ...ifUndead, limit: charges(2) })]);
    for (const [creatureType, rolls] of [['Morto-vivo Médio', [4, 5]], ['Fera Média', []]] as const) {
      await carry(item);
      await setTokens(masked(creatureType));
      const { card, messageId } = ok(await use(WAND, seq(...rolls), { targetTokenId: 'near' }));
      expect((await entryOf('wand')).effectUses).toEqual({ b: 1 });
      expect(card).not.toHaveProperty('itemOptionsUnused');
      if (rolls.length > 0) expect(card).not.toHaveProperty('gmItemOptionsUnused');
      else expect(card.gmItemOptionsUnused).toMatchObject([{ key: 'item:wand:b', spent: true, unmet: true }]);
      await undo(messageId);
      expect(await entryOf('wand')).not.toHaveProperty('effectUses');
      expect((await tokenOf('near')).hp.current).toBe(90);
    }
  });

  it('spends its charge when another condition\'s save kept it from being asked for', async () => {
    const [met, unmet] = await onBoth([onUse('c', weaken(15), { ...ifUndead, limit: charges(2) }), onUse('p', weaken(13))], [[5], [5]]);
    for (const card of [met, unmet]) expect(card.undo.effectUses).toMatchObject([{ effectId: 'c', amount: 1 }]);
    expect(met.targets[0].conditions).toMatchObject([{ status: 'applied' }, { status: 'other-save', labelGmOnly: true }]);
  });

  it('does not tell by an undo that left hit points changed since', async () => {
    await carry(await wand([onUse('b', burn, ifUndead)]));
    const cards = [];
    for (const [creatureType, rolls] of [['Morto-vivo Médio', [4, 5]], ['Fera Média', []]] as const) {
      await setTokens(masked(creatureType));
      const { messageId } = ok(await use(WAND, seq(...rolls), { targetTokenId: 'near' }));
      await setTokens(masked(creatureType, { hp: { current: 40, max: 90, temp: 0 } }));
      cards.push((await undo(messageId)).card);
    }
    expect(cards.map((c) => c.undoPartial)).toEqual([true, undefined]);
    for (const card of cards) expect(projectActionCard(card, p1)).not.toHaveProperty('undoPartial');
  });

  it('makes its once-a-turn mark whether or not it applied', async () => {
    await carry(await wand([onUse('b', burn, { ...ifUndead, limit: { kind: 'oncePerTurn' } }), onUse('p', prone)]));
    await setTokens(masked('Fera Média'));
    startFight('hero');
    const { messageId } = ok(await use(WAND, seq(), { targetTokenId: 'near' }));
    expect(spendOf().oncePerTurn).toEqual(['item:wand:b']);
    await undo(messageId);
    expect(spendOf().oncePerTurn).toEqual([]);
  });
});

describe('an item of another kind', () => {
  const other = async (effects: unknown[], over: Record<string, unknown> = {}) =>
    ({ id: 'horn', name: 'Trompa', quantity: 1, campaignItemId: await libraryItem('Trompa de Musgo', effects, 'other', over) });
  const HORN = 'item-use:horn:action';

  it('is used from the backpack, spends its charges and stays there', async () => {
    await carry(await other([onUse('h', heal, { limit: charges(1) })]));
    expect((await itemsListed())[0]).not.toHaveProperty('unavailable');
    const { messageId } = ok(await use(HORN, seq(3)));
    expect(await entryOf('horn')).toMatchObject({ quantity: 1, effectUses: { h: 1 } });
    expect(await use(HORN, seq())).toEqual({ ok: false, error: 'Sem usos restantes.' });
    await undo(messageId);
    expect(await entryOf('horn')).not.toHaveProperty('effectUses');
  });

  it('asks for attunement when the library does, which the backpack allows', async () => {
    await carry(await other([onUse('h', heal)], { requiresAttunement: true }));
    expect(await use(HORN, seq())).toEqual({ ok: false, error: 'Sintonize o item antes de usar.' });
    expect(await attuneItem(campaignId, p1, heroId, 'horn', true)).toEqual({ ok: true });
    ok(await use(HORN, seq(3)));
  });

  it('keeps its always-on effects off', async () => {
    const ward = { id: 'r', when: { on: 'always' }, if: [], limit: { kind: 'always' }, do: { do: 'damageDefense', defense: 'immunity', damageType: 'fire' } };
    await carry(await wand([onUse('b', burn)]), await other([onUse('h', heal), ward]));
    const { card } = ok(await use(WAND, seq(1, 1), { targetTokenId: 'hero' }));
    expect(card.targets[0]).toMatchObject({ hpAfter: 18 });
    expect(card.targets[0].damage![0]).not.toHaveProperty('taken');
  });
});

describe('what happens together', () => {
  it('a note needs no target, and takes none', async () => {
    await carry(await wand([onUse('n', note)]));
    expect((await itemsListed())[0]).not.toHaveProperty('reach');
    expect(ok(await use(WAND, seq())).card).toMatchObject({ targets: [], notes: ['Varinha do Broto: A luz se acende'] });
    expect(await use(WAND, seq(), { targetTokenId: 'near' })).toEqual({ ok: false, error: 'Invalid target' });
  });

  it('healing and a note of one cost are one card; another cost is another option', async () => {
    await carry(await wand([onUse('h', heal), onUse('n', note), onUse('b', note, cost('bonus'))]));
    expect((await itemsListed()).map((o) => o.id)).toEqual([WAND, 'item-use:wand:bonus']);
    expect(ok(await use(WAND, seq(1))).card).toMatchObject({ targets: [{ healing: 2 }], notes: ['Varinha do Broto: A luz se acende'] });
  });

  it('one with no charges left does not happen, and the card says which', async () => {
    await carry(await wand([onUse('h', heal, { limit: charges(1) }), onUse('n', note)], { effectUses: { h: 1 } }));
    const { card } = ok(await use(WAND, seq()));
    expect(card).toMatchObject({ notes: ['Varinha do Broto: A luz se acende'], itemOptionsUnused: [{ key: 'item:wand:h', itemName: 'Varinha do Broto', noUses: true }] });
    expect((await entryOf('wand')).effectUses).toEqual({ h: 1 });
  });
});

describe('the turn', () => {
  it('takes the action, is refused with it spent, and the undo gives it back', async () => {
    await carry(await potion([onUse('h', heal)], 2));
    startFight('hero');
    const { messageId } = ok(await use(POTION, seq(1)));
    expect(spendOf().action).toBe(true);
    expect(await use(POTION, seq())).toEqual({ ok: false, error: 'Você já usou a ação neste turno.' });
    expect((await entryOf('potion')).quantity).toBe(1);
    await undo(messageId);
    expect(spendOf().action).toBe(false);
  });

  it('a reaction is used on someone else\'s turn, an action is not', async () => {
    await carry(await wand([onUse('h', heal, cost('reaction')), onUse('n', note)]));
    startFight('near');
    ok(await use('item-use:wand:reaction', seq(1)));
    expect(spendOf().reaction).toBe(true);
    expect(await use('item-use:wand:reaction', seq())).toEqual({ ok: false, error: 'Você já usou a reação.' });
    expect(await use(WAND, seq())).toEqual({ ok: false, error: 'Não é a sua vez.' });
  });

  it('a once-a-turn effect happens once, the rest of the use again, and the undo takes the mark back', async () => {
    const once = { limit: { kind: 'oncePerTurn' } };
    await carry(await wand([onUse('h', heal, { ...cost('bonus'), ...once }), onUse('n', note, cost('bonus'))]));
    startFight('hero');
    const again = () => setState(campaignId, { ...getState(campaignId), spend: { ...getState(campaignId).spend, hero: { ...spendOf(), bonus: false } } });
    const { messageId } = ok(await use('item-use:wand:bonus', seq(1)));
    expect(spendOf().oncePerTurn).toEqual(['item:wand:h']);
    again();
    const second = ok(await use('item-use:wand:bonus', seq())).card;
    expect(second).toMatchObject({ targets: [{ hpBefore: 22, hpAfter: 22 }], itemOptionsUnused: [{ key: 'item:wand:h', noUses: true }] });
    await undo(messageId);
    expect(spendOf().oncePerTurn).toEqual([]);

    await carry(await wand([onUse('h', heal, { ...cost('bonus'), ...once })]));
    startFight('hero');
    ok(await use('item-use:wand:bonus', seq(1)));
    again();
    expect(await use('item-use:wand:bonus', seq())).toEqual({ ok: false, error: 'Uma vez por turno.' });
    expect(spendOf().bonus).toBe(false);
  });
});

describe('the item of an obscured user', () => {
  const told = async (messageId: string, card: Parameters<typeof projectActionCard>[0], viewer: Viewer) =>
    JSON.stringify([projectActionCard(card, viewer), (await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).content]);
  const obscure = (...others: any[]) => prisma.map.update({ where: { id: mapId }, data: { tokens: [heroToken({ obscured: true }), ...others] } });

  it('is named to the GM and its own player, and to nobody else, on the card or in the line', async () => {
    await carry(await wand([onUse('b', burn), onUse('c', { do: 'applyCondition', condition: 'prone' })]));
    await obscure(beast('near', 11), allyToken());
    const { card, messageId } = ok(await use(WAND, seq(4, 5), { targetTokenId: 'near' }));
    expect(projectActionCard(card, gm)).toMatchObject({ actionName: 'Varinha do Broto', targets: [{ damage: [{ label: 'Varinha do Broto' }] }] });
    expect(projectActionCard(card, p1)).toMatchObject({ actionName: 'Varinha do Broto', targets: [{ damage: [{ label: 'Varinha do Broto' }] }] });
    const other = projectActionCard(card, p2) as any;
    expect(other).toMatchObject({ actionName: 'Um item', targets: [{ damage: [{ total: 9, type: 'fogo' }], conditions: [{ name: 'Prone', status: 'applied' }] }] });
    expect(await told(messageId, card, p2)).not.toMatch(/Varinha|Heroína|unnamed/);
  });

  it('is not told by an attack with a library weapon, and is by one with another', async () => {
    const blade = { ...(await wand([])), name: 'Lâmina do Broto', campaignItemId: await libraryItem('Lâmina do Broto', [], 'weapon') };
    const rows = [
      { name: 'Lâmina do Broto', attackBonus: 5, damageRoll: '1d8+2', damageType: 'cortante', itemId: 'wand' },
      { name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente', itemId: 'club' },
    ];
    await setSheet(heroId, sheetWith([blade, { id: 'club', name: 'Clava', quantity: 1, slot: 'off', equipped: true }], { attacks: rows }));
    await obscure(beast('near', 11), allyToken());
    const { card, messageId } = ok(await use('attack:0', seq(15, 4), { targetTokenId: 'near' }));
    expect([gm, p1, p2].map((v) => projectActionCard(card, v).actionName)).toEqual(['Lâmina do Broto', 'Lâmina do Broto', 'Um item']);
    expect(await told(messageId, card, p2)).not.toMatch(/Lâmina/);
    const plain = ok(await use('attack:1', seq(15, 4), { targetTokenId: 'near' }));
    expect(await told(plain.messageId, plain.card, p2)).toContain('Algo → Fera near: Clava');
  });

  it('is named to every player who runs its token, the owner of its character and the one it is lent to', async () => {
    await carry(await wand([onUse('b', burn)]));
    await prisma.map.update({ where: { id: mapId }, data: { tokens: [heroToken({ obscured: true, controlledBy: p2Id }), beast('near', 11)] } });
    const { card } = ok(await use(WAND, seq(4, 5), { targetTokenId: 'near' }, p2));
    for (const viewer of [p1, p2]) expect(projectActionCard(card, viewer)).toMatchObject({ actionName: 'Varinha do Broto', targets: [{ damage: [{ label: 'Varinha do Broto' }] }] });
    const stranger = projectActionCard(card, { role: 'PLAYER', userId: 'someone' });
    expect(stranger.actionName).toBe('Um item');
    expect(JSON.stringify(stranger)).not.toMatch(/Varinha|namedTo/);
    // A card from before the players were written on it names it to its actor's own.
    const { namedToUserIds: _, ...old } = card as typeof card & { namedToUserIds?: string[] };
    expect([p1, p2].map((v) => projectActionCard(old, v).actionName)).toEqual(['Varinha do Broto', 'Um item']);
  });

  it('stays on the card of one that is not', async () => {
    await carry(await wand([onUse('b', burn)]));
    const { card, messageId } = ok(await use(WAND, seq(4, 5), { targetTokenId: 'near' }));
    expect(projectActionCard(card, p2)).toMatchObject({ actionName: 'Varinha do Broto', targets: [{ damage: [{ label: 'Varinha do Broto' }] }] });
    expect(await told(messageId, card, p2)).toContain('Heroína: Varinha do Broto');
  });
});
