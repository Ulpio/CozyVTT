/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Casting the spells an item grants, against the database: the numbers they
 * use, the charges or the scroll they spend in place of a slot, the turn, the
 * concentration, what the effect asks, and the undo of it all. The spells are
 * invented ones under books of this file's own. Requires PostgreSQL at
 * DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listActions, resolveAction, undoAction, type ActionRequest } from '../actionResolver';
import { beginTurn, clearState, flushCombatWrites, getState, setState } from '../../websocket/initiativeState';
import { takeRest } from '../rest';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import type { UndoRecord } from '../../rules/actions/actionCard';
import type { ActiveEffect } from '../../rules/effects/types';
import type { Token } from '../../websocket/shared';
import type { HeldSheet } from '../actionResolver/common';
import { ItemUse } from '../actionResolver/itemUse';

const BOOK = `fx-spell-${randomUUID().slice(0, 8)}`;
const CLOSED = `${BOOK}-off`;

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

const SPELLS: [slug: string, name: string, data: Record<string, unknown>][] = [
  ['dardos', 'Dardos', { mechanics: { autoHit: true, damage: [{ dice: '1d4+1', type: 'energia' }], rays: { count: 3, perSlot: 1 } } }],
  ['onda', 'Onda', { mechanics: { save: 'dex', halfOnSave: true, damage: [{ dice: '2d6', type: 'fogo' }] } }],
  ['raio', 'Raio', { mechanics: { attack: 'ranged', damage: [{ dice: '2d8', type: 'frio' }] } }],
  ['faisca', 'Faísca', { level: 0, mechanics: { attack: 'ranged', damage: [{ dice: '1d10', type: 'fogo' }], scaling: { cantrip: true } } }],
  ['cura', 'Cura', { range: 'Toque', castingTime: '1 minuto', mechanics: { healing: '1d8' } }],
  ['raios', 'Raios', { mechanics: { attack: 'ranged', damage: [{ dice: '2d6', type: 'fogo' }], rays: { count: 2 } } }],
  ['nuvem', 'Nuvem', { mechanics: { save: 'dex', halfOnSave: true, damage: [{ dice: '2d6', type: 'fogo' }], area: { shape: 'esfera', size: '3 metros' } } }],
  ['dreno', 'Dreno', { range: 'Toque', mechanics: { attack: 'melee', damage: [{ dice: '3d6', type: 'necrótico' }], selfHeal: 'half-damage' } }],
  ['elo', 'Elo', { level: 2, range: 'Toque', castingTime: '1 ação bônus', concentration: true }],
  ['favor', 'Favor', { range: 'Pessoal', concentration: true, mechanics: { damage: [{ dice: '1d4', type: 'radiante' }], weaponHit: { dice: '1d4', type: 'radiante' } } }],
];

const grants = (slug: string, over: Record<string, unknown> = {}, action: Record<string, unknown> = {}) => ({
  id: 'g', when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...over,
  do: { do: 'grantSpell', spell: { bookId: BOOK, slug, name: SPELLS.find(([s]) => s === slug)?.[1] ?? slug }, dc: 'wearer', attackBonus: 'wearer', chargeCost: 1, ...action },
});
const charges = (max: number) => ({ limit: { kind: 'charges', max, recharge: 'long' } });
const onUse = (cost: string) => ({ when: { on: 'use', cost } });
const undead = { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] };

const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
/** Level 5, no casting ability, CHA 14: 8 + 3 + 2 is DC 13, and +5 to hit. */
function fighter(inventory: any[], over: Record<string, unknown> = {}): any {
  return {
    characterName: 'Heroína', class: 'Guerreira', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: { strength: stat(10), dexterity: stat(10), constitution: stat(10), intelligence: stat(16), wisdom: stat(10), charisma: stat(14) },
    hp: { current: 20, maximum: 40, temporary: 0 },
    attacks: [{ name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente' }],
    inventory,
    ...over,
  };
}
/** INT 16: DC 14 and +6 to hit; two slots of the first circle. */
const mage = (inventory: any[], over: Record<string, unknown> = {}) => fighter(inventory, {
  class: 'Maga', spellcasting: { ability: 'intelligence', cantrips: [], cantripRefs: [], slots: { '1': { total: 2, expended: 0 } }, spells: [] }, ...over,
});

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});
const beast = (id: string, col: number, over: Record<string, unknown> = {}, creatureType = 'Morto-vivo Médio') =>
  token({
    id, name: `Fera ${id}`, position: { x: col, y: 10 }, type: 'npc', hp: { current: 90, max: 90, temp: 0 },
    statBlock: { ac: 13, hpMax: 90, creatureType, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }, ...over,
  });

let gmId: string;
let p1Id: string;
let campaignId: string;
let mapId: string;
let heroId: string;
let gm: Viewer;
let p1: Viewer;

async function libraryItem(name: string, effects: unknown[], kind: string, over: Record<string, unknown> = {}): Promise<string> {
  return (await prisma.campaignItem.create({ data: { campaignId, createdById: gmId, name, kind, rarity: 'uncommon', effects, ...over } as any })).id;
}
const wand = async (effect: unknown, over: Record<string, unknown> = {}, library: Record<string, unknown> = {}) =>
  ({ id: 'wand', name: 'Varinha', quantity: 1, slot: 'main', equipped: true, campaignItemId: await libraryItem('Varinha do Broto', [effect], 'staff', library), ...over });
const scroll = async (effect: unknown, quantity: number) =>
  ({ id: 'scroll', name: 'Pergaminho', quantity, campaignItemId: await libraryItem('Pergaminho de Casca', [effect], 'consumable') });
const ring = async (...effects: Record<string, unknown>[]) => ({
  id: 'ring', name: 'Anel', quantity: 1, slot: 'ring1', equipped: true,
  campaignItemId: await libraryItem('Anel de Seiva', effects.map((e, i) => ({ id: `r${i}`, when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...e })), 'ring'),
});

const store = (data: any) => prisma.character.update({ where: { id: heroId }, data: { data } });
const sheetOf = async () => (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any;
const entryOf = async (id: string) => (await sheetOf()).inventory.find((i: any) => i.id === id);
const setTokens = (...others: any[]) => prisma.map.update({
  where: { id: mapId },
  data: { tokens: [token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }), ...others] },
});
const hpOf = async (id: string) => ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).find((t) => t.id === id).hp.current;

const WAND = 'item-spell:wand:g';
const SCROLL = 'item-spell:scroll:g';
const cast = (actionId: string, targets: string[], rng: Rng, over: Partial<ActionRequest> = {}, by: Viewer = p1) =>
  resolveAction(campaignId, by, { mapId, actorTokenId: 'hero', actionId, mode: 'normal', ...(targets.length > 0 ? { targetTokenIds: targets } : {}), ...over }, rng);
const listed = async () => {
  const out = await listActions(campaignId, p1, mapId, 'hero');
  if ('error' in out) throw new Error(out.error);
  return out.options;
};
const spellListed = async () => (await listed()).find((o) => o.id.startsWith('item-spell:'));
const undo = async (messageId: string) => ok(await undoAction(campaignId, gm, messageId));
const startFight = (first = 'hero') => setState(campaignId, beginTurn({
  active: true, round: 1, currentTokenId: null,
  combatants: ['hero', 'near'].map((tokenId, i) => (
    { tokenId, mapId, name: tokenId, imageUrl: '', initiative: 20 - i, hp: null, type: 'player', disposition: null, characterId: i === 0 ? heroId : null })),
}, first));
const spendOf = () => getState(campaignId).spend.hero;

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Item spell ${n}` })));
  [gmId, p1Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Item spell', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  for (const id of [BOOK, CLOSED]) await prisma.compendiumBook.create({ data: { id, name: `Item spell ${id}`, gameSystem: 'FIFTH_EDITION' } });
  const base = { level: 1, school: 'evocação', range: '36 metros', castingTime: '1 ação', concentration: false };
  await prisma.compendiumEntry.createMany({
    data: [BOOK, CLOSED].flatMap((bookId) => SPELLS.map(([slug, name, data]) => (
      { bookId, type: 'spell', slug, name, search: slug, text: 'Inventada.', data: { ...base, ...data } as object }))),
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  heroId = (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Heroína', data: fighter([]) } })).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  clearState(campaignId);
  await setTokens(beast('near', 11), beast('far', 20));
});

afterAll(async () => {
  clearState(campaignId);
  await flushCombatWrites();
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.deleteMany({ where: { id: { in: [BOOK, CLOSED] } } });
  await cleanupUsers([gmId, p1Id]);
  await prisma.$disconnect();
});

describe('what the list offers', () => {
  it('the spell as the book has it, last, with the item it comes from and what it costs', async () => {
    const effect = grants('dardos', charges(3), { chargeCost: 2 });
    await store(fighter([await wand(effect, { effectUses: { g: 1 } })]));
    const options = await listed();
    expect(options[options.length - 1]).toEqual({
      id: WAND, name: 'Dardos', group: 'items', resolution: 'attack', cost: 'action', castingTime: '1 ação', spellLevel: 1, concentration: false,
      damageType: 'energia', school: 'evocação', reach: { kind: 'feet', normal: 120 }, targeting: { kind: 'multi', count: 3, perSlot: 1, distinct: false },
      source: { itemId: 'wand', itemName: 'Varinha do Broto' }, chargeCost: 2, effects: [{ key: 'item:wand:g', effect, usesLeft: 2 }],
    });
  });

  it('no spell of a book the campaign does not use until it does, nor one the book does not have', async () => {
    const refused = { ok: false, error: 'This action cannot be resolved' };
    const darts = ['near', 'near', 'near'];
    await store(fighter([await wand(grants('dardos', {}, { spell: { bookId: BOOK, slug: 'nenhuma', name: 'Nenhuma' } }))]));
    expect(await spellListed()).toBeUndefined();
    expect(await cast(WAND, darts, seq())).toEqual(refused);
    await store(fighter([await wand(grants('dardos', {}, { spell: { bookId: CLOSED, slug: 'dardos', name: 'Dardos' } }))]));
    expect(await spellListed()).toBeUndefined();
    expect(await cast(WAND, darts, seq())).toEqual(refused);
    await prisma.campaignBook.create({ data: { campaignId, bookId: CLOSED } });
    try {
      expect(await spellListed()).toMatchObject({ id: WAND, name: 'Dardos' });
      ok(await cast(WAND, darts, seq(1, 1, 1)));
    } finally {
      await prisma.campaignBook.deleteMany({ where: { campaignId, bookId: CLOSED } });
    }
  });

  it('one that cannot be cast now, with the reason, and the server refuses it', async () => {
    const effect = grants('dardos', charges(3), { chargeCost: 3 });
    for (const [entry, reason, error] of [
      [await wand(effect, { effectUses: { g: 1 } }), 'charges', 'Sem usos restantes.'],
      [await wand(effect, { slot: undefined, equipped: false }), 'equip', 'Equipe o item antes de usar.'],
      [await wand(effect, {}, { requiresAttunement: true }), 'attune', 'Sintonize o item antes de usar.'],
      [await wand({ ...effect, if: [{ is: 'selfHp', band: 'full' }] }), 'conditions', 'As condições do item não valem agora.'],
    ] as const) {
      await store(fighter([entry]));
      startFight();
      expect(await spellListed()).toMatchObject({ id: WAND, unavailable: reason });
      expect(await cast(WAND, ['near', 'near', 'near'], seq())).toEqual({ ok: false, error });
      expect(spendOf().action).toBe(false);
    }
  });
});

describe('what a cast spends', () => {
  it('darts from a wand hit with no slot spent, one charge taken, the card naming the item, and the undo gives it back', async () => {
    await store(mage([await wand(grants('dardos', charges(3)))]));
    const { card, messageId } = ok(await cast(WAND, ['near', 'near', 'far'], seq(1, 2, 3), { slotLevel: 1 }));
    expect(card).toMatchObject({ actionName: 'Dardos (Varinha do Broto)', targets: [{ tokenId: 'near', rays: 2, hpAfter: 85 }, { tokenId: 'far', rays: 1, hpAfter: 86 }] });
    expect(card).not.toHaveProperty('slotLevel');
    expect((await sheetOf()).spellcasting.slots['1'].expended).toBe(0);
    expect((await entryOf('wand')).effectUses).toEqual({ g: 1 });
    expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).content).toBe('Heroína: Dardos (Varinha do Broto)');
    expect((await undo(messageId)).partial).toBe(false);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
    expect([await hpOf('near'), await hpOf('far')]).toEqual([90, 90]);
  });

  it('several charges at once, given back at once', async () => {
    await store(fighter([await wand(grants('raio', charges(5), { chargeCost: 3 }), { effectUses: { g: 2 } })]));
    const { messageId } = ok(await cast(WAND, ['near'], seq(15, 1, 1)));
    expect((await entryOf('wand')).effectUses).toEqual({ g: 5 });
    expect((await spellListed())!.unavailable).toBe('charges');
    await undo(messageId);
    expect((await entryOf('wand')).effectUses).toEqual({ g: 2 });
  });

  it('nothing for a free one, and its one use for one cast once a rest', async () => {
    await store(fighter([await wand(grants('raio', {}, { chargeCost: 0 }))]));
    ok(await cast(WAND, ['near'], seq(2)));
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
    await store(fighter([await wand(grants('raio', { limit: { kind: 'oncePerRest', rest: 'long' } }, { chargeCost: 4 }))]));
    ok(await cast(WAND, ['near'], seq(2)));
    expect((await entryOf('wand')).effectUses).toEqual({ g: 1 });
    expect(await cast(WAND, ['near'], seq())).toEqual({ ok: false, error: 'Sem usos restantes.' });
  });

  it('a scroll from the backpack, the last one leaving it, and the undo brings it back', async () => {
    await store(fighter([await scroll(grants('raio', charges(1)), 2)]));
    ok(await cast(SCROLL, ['near'], seq(2)));
    expect(await entryOf('scroll')).toMatchObject({ quantity: 1 });
    const { messageId } = ok(await cast(SCROLL, ['near'], seq(2)));
    expect(await entryOf('scroll')).toBeUndefined();
    expect(await cast(SCROLL, ['near'], seq())).toEqual({ ok: false, error: 'Esse item acabou.' });
    await undo(messageId);
    expect(await entryOf('scroll')).toMatchObject({ quantity: 1 });
  });

  it('the last scroll read twice at once is read once', async () => {
    await store(fighter([await scroll(grants('raio'), 1)]));
    const outs = await Promise.all([cast(SCROLL, ['near'], () => 2), cast(SCROLL, ['near'], () => 2)]);
    expect(outs.filter((o) => o.ok)).toHaveLength(1);
    expect(await entryOf('scroll')).toBeUndefined();
  });

  it('two casts at once of three charges each, with five left: one goes', async () => {
    await store(fighter([await wand(grants('raio', charges(5), { chargeCost: 3 }))]));
    const outs = await Promise.all([cast(WAND, ['near'], () => 2), cast(WAND, ['near'], () => 2)]);
    expect(outs.filter((o) => !o.ok)).toEqual([{ ok: false, error: 'Sem usos restantes.' }]);
    expect((await entryOf('wand')).effectUses).toEqual({ g: 3 });
  });

  it('an item taken away, put away or edited while the cast waits its turn casts nothing', async () => {
    const effect = grants('raio', charges(5));
    const item = await wand(effect);
    const cannot = 'This action cannot be resolved';
    for (const [change, error] of [
      [(db: any) => db.character.update({ where: { id: heroId }, data: { data: fighter([]) } }), cannot],
      [(db: any) => db.character.update({ where: { id: heroId }, data: { data: fighter([{ ...item, slot: undefined, equipped: false }]) } }), 'Equipe o item antes de usar.'],
      [(db: any) => db.campaignItem.update({ where: { id: item.campaignItemId }, data: { effects: [grants('raio', charges(5), { attackBonus: 9 })] as any } }), cannot],
      [(db: any) => db.campaignItem.update({ where: { id: item.campaignItemId }, data: { effects: [] } }), cannot],
    ] as const) {
      await prisma.campaignItem.update({ where: { id: item.campaignItemId }, data: { effects: [effect] as any } });
      await store(fighter([item]));
      let waiting: ReturnType<typeof cast> | undefined;
      // The map is held until the cast, its option already read, waits for it.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
        waiting = cast(WAND, ['near'], seq());
        for (let i = 0; ; i++) {
          const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_locks l JOIN pg_database d ON d.oid = l.database
            WHERE l.locktype = 'advisory' AND NOT l.granted AND d.datname = current_database()`;
          if (n > 0) break;
          if (i > 100) throw new Error('the cast never came to wait');
          await new Promise((r) => setTimeout(r, 20));
        }
        await change(tx);
      });
      expect(await waiting).toEqual({ ok: false, error });
      expect(await hpOf('near')).toBe(90);
    }
  });

  it('an item no slot takes casts from the backpack and stays there', async () => {
    const orb = { id: 'wand', name: 'Orbe', quantity: 1, campaignItemId: await libraryItem('Orbe', [grants('raio', charges(2))], 'other') };
    await store(fighter([orb]));
    ok(await cast(WAND, ['near'], seq(2)));
    expect(await entryOf('wand')).toMatchObject({ quantity: 1, effectUses: { g: 1 } });
  });
});

describe('the numbers', () => {
  it('a fixed DC and a fixed attack bonus are the ones used, whatever the wearer has', async () => {
    const better = await ring({ do: { do: 'bonus', to: 'spellDc', amount: 1 } }, { do: { do: 'bonus', to: 'spellAttack', amount: 1 } });
    await store(mage([await wand(grants('onda', {}, { dc: 15 })), better]));
    expect((await spellListed())!.saveDc).toBe(15);
    const { card } = ok(await cast(WAND, ['near'], seq(3, 3, 14)));
    expect(card.save).toEqual({ ability: 'dex', dc: 15, halfOnSave: true });
    expect(card.targets[0].save).toMatchObject({ dc: 15, success: false });
    await store(mage([await wand(grants('raio', {}, { attackBonus: 9 })), better]));
    const shot = ok(await cast(WAND, ['near'], seq(4, 1, 1))).card.targets[0];
    expect(shot.attack).toMatchObject({ total: 13, hit: true });
    expect(shot).not.toHaveProperty('modifiers');
  });

  it("a mage's own are hers with her items counted, and the card names them", async () => {
    await store(mage([await wand(grants('onda')), await ring({ do: { do: 'bonus', to: 'spellDc', amount: 1 } })]));
    const { card } = ok(await cast(WAND, ['near'], seq(3, 3, 14)));
    expect(card.save).toMatchObject({ dc: 15, modifiers: [{ label: 'Anel de Seiva', value: 1 }] });
    await store(mage([await wand(grants('raio')), await ring({ do: { do: 'bonus', to: 'spellAttack', amount: 1 } })]));
    const shot = ok(await cast(WAND, ['near'], seq(6, 1, 1))).card.targets[0];
    expect(shot).toMatchObject({ attack: { total: 13, hit: true }, modifiers: [{ label: 'Anel de Seiva', value: 1, on: 'attack' }] });
  });

  it('someone who does not cast uses proficiency and Charisma, and the card names the item', async () => {
    await store(fighter([await wand(grants('onda', charges(3)))]));
    const { card } = ok(await cast(WAND, ['near'], seq(3, 3, 12)));
    expect(card).toMatchObject({ actionName: 'Onda (Varinha do Broto)', save: { dc: 13 } });
    expect(card.targets[0].save).toMatchObject({ total: 12, success: false });
    expect(await sheetOf()).not.toHaveProperty('spellcasting');
    // Neither number written on the effect: the wearer's too. A raised Charisma is named.
    const raised = await ring({ do: { do: 'ability', ability: 'cha', mode: 'set', value: 18 } });
    await store(fighter([await wand(grants('raio', {}, { attackBonus: undefined })), raised]));
    const shot = ok(await cast(WAND, ['near'], seq(6, 1, 1))).card.targets[0];
    expect(shot).toMatchObject({ attack: { total: 13, hit: true }, modifiers: [{ label: 'Anel de Seiva', value: 2, on: 'attack' }] });
  });

  it("what someone who does not cast wears for spells counts for the wearer's numbers, not for fixed ones, and is named", async () => {
    const worn = await ring(
      { do: { do: 'bonus', to: 'spellDc', amount: 1 } },
      { do: { do: 'bonus', to: 'spellAttack', amount: 2 } },
      { if: [{ is: 'selfHp', band: 'full' }], do: { do: 'bonus', to: 'spellDc', amount: 5 } },
    );
    await store(fighter([await wand(grants('onda')), worn]));
    expect((await spellListed())!.saveDc).toBe(14);
    const { card } = ok(await cast(WAND, ['near'], seq(3, 3, 13)));
    expect(card.save).toEqual({ ability: 'dex', dc: 14, halfOnSave: true, modifiers: [{ label: 'Anel de Seiva', value: 1 }] });
    await store(fighter([await wand(grants('raio')), worn]));
    expect(ok(await cast(WAND, ['near'], seq(6, 1, 1))).card.targets[0]).toMatchObject({
      attack: { total: 13, hit: true }, modifiers: [{ label: 'Anel de Seiva', value: 2, on: 'attack' }],
    });
    await store(fighter([await wand(grants('onda', {}, { dc: 15 })), worn]));
    expect(ok(await cast(WAND, ['near'], seq(3, 3, 13))).card.save).toEqual({ ability: 'dex', dc: 15, halfOnSave: true });
    // Cantrips written down, but no ability: still no caster, and nothing counted twice.
    await store(fighter([await wand(grants('onda')), worn], { spellcasting: { cantrips: ['Luz'], slots: {}, spells: [] } }));
    expect((await spellListed())!.saveDc).toBe(14);
  });

  it('a cantrip grows with the level of who casts it', async () => {
    await store(fighter([await wand(grants('faisca'))]));
    expect(ok(await cast(WAND, ['near'], seq(15, 4, 6))).card.targets[0].damage).toMatchObject([{ total: 10, type: 'fogo' }]);
  });

  it('what other items do on a cast counts, at the level the item casts', async () => {
    const onCast = (over = {}) => ({ when: { on: 'castSpell', ...over } });
    await store(fighter([
      await wand(grants('onda', {}, { dc: 15 })),
      await ring(
        { ...onCast({ damageType: 'fire' }), do: { do: 'bonus', to: 'damage', amount: 2 } },
        { ...onCast(), ...charges(2), do: { do: 'bonus', to: 'spellDc', amount: 1 } },
        { ...onCast({ minLevel: 2 }), ...charges(2), do: { do: 'heal', amount: '3', temporary: false } },
      ),
    ]));
    expect((await spellListed())!.itemOptions!.map((o) => o.key)).toEqual(['item:ring:r1']);
    const { card } = ok(await cast(WAND, ['near'], seq(3, 3, 15), { itemEffects: ['item:ring:r1'] }));
    expect(card.save).toMatchObject({ dc: 16, modifiers: [{ label: 'Anel de Seiva', value: 1 }] });
    expect(card.damageRoll![0].total).toBe(8);
    expect((await entryOf('ring')).effectUses).toEqual({ r1: 1 });
  });
});

describe('other shapes of spell', () => {
  it('an area from an item catches who is in it, and only those the effect is for', async () => {
    await setTokens(beast('near', 15), beast('far', 16, {}, 'Humanoide Médio'), beast('out', 30));
    await store(fighter([await wand(grants('nuvem', { ...undead, ...charges(3) }, { dc: 15 }))]));
    const { card, messageId } = ok(await cast(WAND, [], seq(3, 3, 2), { area: { anchor: { x: 800, y: 4475 } } }));
    expect(card.targets.map((t) => [t.tokenId, t.hpAfter])).toEqual([['near', 84], ['far', 90]]);
    expect(card.targets[1]).not.toHaveProperty('save');
    expect((await entryOf('wand')).effectUses).toEqual({ g: 1 });
    await undo(messageId);
    expect(await hpOf('near')).toBe(90);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
  });

  it('a draining touch heals its caster by half, and a masked target that may not be drained keeps that off the card', async () => {
    await store(fighter([await wand(grants('dreno', charges(3)))]));
    const { card, messageId } = ok(await cast(WAND, ['near'], seq(15, 4, 4, 4)));
    expect(card).toMatchObject({ selfHealing: 6, targets: [{ hpAfter: 78 }] });
    expect((await sheetOf()).hp.current).toBe(26);
    await undo(messageId);
    expect((await sheetOf()).hp.current).toBe(20);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
    await setTokens(beast('near', 11, { obscured: true }));
    await store(fighter([await wand(grants('dreno', undead))]));
    const masked = ok(await cast(WAND, ['near'], seq(15, 4, 4, 4))).card;
    expect(masked.selfHealing).toBe(6);
    expect(projectActionCard(masked, p1)).not.toHaveProperty('selfHealing');
  });

  it('a spell from the item of an obscured caster is named to the others without the item', async () => {
    await store(fighter([await wand(grants('dreno', charges(3)))]));
    const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: (tokens as any[]).map((t: any) => (t.id === 'hero' ? { ...t, obscured: true } : t)) } });
    const { card, messageId } = ok(await cast(WAND, ['near'], seq(15, 4, 4, 4)));
    expect(card.actionName).toMatch(/^Dreno \(.+\)$/);
    expect(projectActionCard(card, p1)).toMatchObject({ actionName: card.actionName });
    expect(projectActionCard(card, { role: 'PLAYER', userId: 'other' })).toMatchObject({ actionName: 'Dreno' });
    expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).content).toMatch(/^Algo.*: Dreno$/);
  });
});

describe('concentration', () => {
  const before = { name: 'Outra', compendiumRef: { bookId: BOOK, slug: 'outra' } };

  it('asks before replacing another, spending nothing until told to, and the undo gives the other back', async () => {
    await store(fighter([await wand(grants('elo', charges(3)))], { concentratingOn: before }));
    startFight();
    expect(await cast(WAND, [], seq())).toMatchObject({ ok: false, code: 'needs-concentration-confirm' });
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
    expect(spendOf().bonus).toBe(false);
    const { card, messageId } = ok(await cast(WAND, [], seq(), { replaceConcentration: true }));
    expect(card).toMatchObject({ actionName: 'Elo (Varinha do Broto)', extraText: 'Inventada.' });
    expect((await sheetOf()).concentratingOn).toMatchObject({ name: 'Elo', compendiumRef: { bookId: BOOK, slug: 'elo' } });
    await undo(messageId);
    expect((await sheetOf()).concentratingOn).toEqual(before);
    expect(await entryOf('wand')).not.toHaveProperty('effectUses');
    expect(spendOf().bonus).toBe(false);
  });

  it('on a spell that adds to weapon hits goes on after the scroll is gone', async () => {
    await store(fighter([await scroll(grants('favor'), 1)]));
    ok(await cast(SCROLL, [], seq()));
    expect(await entryOf('scroll')).toBeUndefined();
    const { card } = ok(await cast('attack:0', ['near'], seq(15, 2, 3)));
    expect(card.targets[0].damage).toMatchObject([{ total: 4 }, { total: 3, label: 'Favor', type: 'radiante' }]);
    // It is held, not known: nothing to cast again.
    expect((await listed()).filter((o) => o.name === 'Favor')).toEqual([]);
    expect(await cast(`spell:${BOOK}/favor`, [], seq())).toEqual({ ok: false, error: 'This action cannot be resolved' });
  });
});

describe('the turn', () => {
  it("costs what the use says, else the spell's casting time", async () => {
    await store(fighter([await wand(grants('cura', onUse('bonus')))]));
    startFight();
    const option = (await spellListed())!;
    expect(option.cost).toBe('bonus');
    expect(option).not.toHaveProperty('combatUnavailable');
    ok(await cast(WAND, ['hero'], seq(5)));
    expect(spendOf()).toMatchObject({ action: false, bonus: true });
    expect(await cast(WAND, ['hero'], seq())).toEqual({ ok: false, error: 'Você já usou a ação bônus neste turno.' });

    await store(fighter([await wand(grants('cura'))]));
    startFight();
    expect(await cast(WAND, ['hero'], seq())).toEqual({ ok: false, error: 'Leva tempo demais para conjurar em combate.' });
    startFight('near');
    await store(fighter([await wand(grants('raio', onUse('reaction')))]));
    const { messageId } = ok(await cast(WAND, ['near'], seq(2)));
    expect(spendOf().reaction).toBe(true);
    await undo(messageId);
    expect(spendOf().reaction).toBe(false);
  });

  it('once a turn is once a turn, and the undo takes the mark back', async () => {
    await store(fighter([await wand(grants('raio', { ...onUse('bonus'), limit: { kind: 'oncePerTurn' } }))]));
    startFight();
    const { messageId } = ok(await cast(WAND, ['near'], seq(2)));
    expect(spendOf().oncePerTurn).toEqual(['item:wand:g']);
    expect(await cast(WAND, ['near'], seq())).toEqual({ ok: false, error: 'Uma vez por turno.' });
    await undo(messageId);
    expect(spendOf().oncePerTurn).toEqual([]);
  });
});

describe('what the effect asks of the target', () => {
  it('reaches no farther than the effect says', async () => {
    await store(fighter([await wand(grants('raio', { if: [{ is: 'targetWithin', feet: 30 }] }))]));
    expect((await spellListed())!.reach).toEqual({ kind: 'feet', normal: 30 });
    expect(await cast(WAND, ['far'], seq())).toEqual({ ok: false, error: 'Out of range' });
    ok(await cast(WAND, ['near'], seq(2)));
  });

  it('the spell does nothing to one that does not meet it, is spent, and the card says so', async () => {
    await setTokens(beast('near', 11, {}, 'Humanoide Médio'), beast('far', 20));
    await store(fighter([await wand(grants('dardos', { ...undead, ...charges(5) }))]));
    const mixed = ok(await cast(WAND, ['near', 'far', 'far'], seq(1, 1))).card;
    expect(mixed.targets).toMatchObject([{ tokenId: 'near', hpAfter: 90, hpMax: 90 }, { tokenId: 'far', hpAfter: 86 }]);
    expect(mixed).not.toHaveProperty('itemOptionsUnused');
    const none = ok(await cast(WAND, ['near', 'near', 'near'], seq())).card;
    expect(none.targets[0]).not.toHaveProperty('damage');
    expect(none.itemOptionsUnused).toMatchObject([{ key: 'item:wand:g', itemName: 'Varinha do Broto', spent: true, unmet: true }]);
    expect((await entryOf('wand')).effectUses).toEqual({ g: 2 });
  });

  it.each([
    ['a save', 'onda', seq.bind(null, 3, 3, 2), seq.bind(null, 3, 3)],
    ['an attack that hits', 'raio', seq.bind(null, 15, 3, 3), seq.bind(null)],
    ['darts', 'dardos', seq.bind(null, 1, 1, 1), seq.bind(null)],
  ] as const)('of a masked one, %s: the card of its player and the uses left are the same either way', async (_what, slug, met, unmet) => {
    const told: unknown[] = [];
    for (const [creatureType, rng] of [['Morto-vivo Médio', met], ['Humanoide Médio', unmet]] as const) {
      clearState(campaignId);
      await setTokens(beast('near', 11, { obscured: true }, creatureType));
      const onHit = { when: { on: 'hit', scope: 'any' } };
      await store(fighter([
        await wand(grants(slug, { ...undead, ...charges(3) })),
        await ring({ ...onHit, do: { do: 'note', text: 'Range' } }, { ...charges(3), do: { do: 'note', text: 'Estala' } }),
      ]));
      const options = (await spellListed())!.itemOptions?.map((o) => o.key);
      const { card } = ok(await cast(WAND, slug === 'dardos' ? ['near', 'near', 'near'] : ['near'], rng(), options ? { itemEffects: options } : {}));
      expect(card.targets[0].hpAfter < 90).toBe(creatureType.startsWith('Morto'));
      const seen = projectActionCard(card, p1) as any;
      expect(seen.targets).toEqual([{ tokenId: 'near', isCharacter: false, maskedName: 'something' }]);
      expect(seen).not.toHaveProperty('itemOptionsUnused');
      told.push({ seen, uses: (await sheetOf()).inventory.map((i: any) => i.effectUses ?? null) });
      if (!creatureType.startsWith('Morto')) expect(card.gmItemOptionsUnused).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'item:wand:g', unmet: true })]));
    }
    expect(told[0]).toEqual(told[1]);
  });

  it('a spell that names no target is cast all the same, and its text stands', async () => {
    for (const asked of [{ is: 'targetWithin', feet: 30 }, undead.if[0]]) {
      await store(fighter([await wand(grants('elo', { if: [asked], ...charges(3) }))]));
      expect(await spellListed()).not.toHaveProperty('unavailable');
      const { card } = ok(await cast(WAND, [], seq()));
      expect(card).toMatchObject({ extraText: 'Inventada.', targets: [] });
      expect(card).not.toHaveProperty('itemOptionsUnused');
      expect((await entryOf('wand')).effectUses).toEqual({ g: 1 });
    }
    // What it asks of the wearer still counts.
    await store(fighter([await wand(grants('elo', { if: [{ is: 'targetWithin', feet: 30 }, { is: 'selfHp', band: 'full' }] }))]));
    expect((await spellListed())!.unavailable).toBe('conditions');
  });

  it('the roll mode is asked when the attack is rolled, items counted; a spell with no roll does not ask', async () => {
    const lucky = { if: [{ is: 'rollMode', mode: 'advantage' }], ...charges(5) };
    await store(fighter([await wand(grants('raio', lucky))]));
    expect(await spellListed()).not.toHaveProperty('unavailable');
    expect(ok(await cast(WAND, ['near'], seq(15, 4, 1, 1), { mode: 'advantage' })).card.targets[0]).toMatchObject({ attack: { hit: true }, hpAfter: 88 });
    const flat = ok(await cast(WAND, ['near'], seq())).card;
    expect(flat.targets[0]).not.toHaveProperty('attack');
    expect(flat.itemOptionsUnused).toMatchObject([{ key: 'item:wand:g', spent: true, unmet: true }]);
    await store(fighter([await wand(grants('raio', lucky)), await ring({ do: { do: 'rollMode', mode: 'advantage', on: 'attack' } })]));
    expect(ok(await cast(WAND, ['near'], seq(15, 4, 1, 1))).card.targets[0].attack).toMatchObject({ hit: true });
    for (const [slug, targets, rng] of [['onda', ['near'], seq(3, 3, 2)], ['dardos', ['near', 'near', 'near'], seq(1, 1, 1)]] as const) {
      await store(fighter([await wand(grants(slug, lucky))]));
      expect(ok(await cast(WAND, [...targets], rng)).card.targets[0].hpAfter).toBeLessThan(90);
    }
  });

  it('a roll mode an item gives by asking about a masked target tells nothing on the card', async () => {
    const told: unknown[] = [];
    for (const [creatureType, rng] of [['Morto-vivo Médio', seq(15, 4, 3, 3)], ['Humanoide Médio', seq()]] as const) {
      await setTokens(beast('near', 11, { obscured: true }, creatureType));
      await store(fighter([
        await wand(grants('raio', { if: [{ is: 'rollMode', mode: 'advantage' }] })),
        await ring({ ...undead, do: { do: 'rollMode', mode: 'advantage', on: 'attack' } }),
      ]));
      const { card } = ok(await cast(WAND, ['near'], rng));
      expect(card.targets[0].hpAfter < 90).toBe(creatureType.startsWith('Morto'));
      told.push(projectActionCard(card, p1));
    }
    expect(told[0]).toEqual(told[1]);
  });

  it.each([
    ['darts', 'dardos', [1, 1, 1], [1, 1]],
    ['rays', 'raios', [15, 1, 1, 15, 1, 1], [15, 1, 1]],
  ] as const)('%s at a masked target and then a visible one: what comes once goes to the visible one, met or not', async (_what, slug, met, unmet) => {
    const told: unknown[] = [];
    for (const [creatureType, rolls] of [['Morto-vivo Médio', met], ['Humanoide Médio', unmet]] as const) {
      await setTokens(beast('near', 11, { obscured: true }, creatureType), beast('far', 20));
      await store(fighter([
        await wand(grants(slug, { ...undead, ...charges(3) })),
        await ring({ when: { on: 'castSpell' }, do: { do: 'bonus', to: 'damage', amount: 2 } }, { when: { on: 'attack', scope: 'any' }, ...charges(3), do: { do: 'bonus', to: 'damage', amount: 4 } }),
      ]));
      const options = (await spellListed())!.itemOptions?.map((o) => o.key);
      const targets = slug === 'dardos' ? ['near', 'far', 'far'] : ['near', 'far'];
      const { card } = ok(await cast(WAND, targets, seq(...rolls), options ? { itemEffects: options } : {}));
      expect(card.targets.map((t) => t.tokenId)).toEqual(['near', 'far']);
      expect(card.targets[0].hpAfter < 90).toBe(creatureType.startsWith('Morto'));
      expect(card.targets[1].hpAfter).toBe(slug === 'dardos' ? 84 : 82);
      told.push({ seen: projectActionCard(card, p1), uses: (await sheetOf()).inventory.map((i: any) => i.effectUses ?? null) });
    }
    expect(told[0]).toEqual(told[1]);
  });

  it('with every target masked, what comes once still lands on the one the spell reaches', async () => {
    await setTokens(beast('near', 11, { obscured: true }, 'Humanoide Médio'), beast('far', 20, { obscured: true }));
    await store(fighter([await wand(grants('dardos', undead)), await ring({ when: { on: 'castSpell' }, do: { do: 'bonus', to: 'damage', amount: 2 } })]));
    const { card } = ok(await cast(WAND, ['near', 'far', 'far'], seq(1, 1)));
    expect(card.targets.map((t) => t.hpAfter)).toEqual([90, 84]);
  });

  it('of a masked one, a partial undo tells nothing either', async () => {
    await setTokens(beast('near', 11, { obscured: true }));
    await store(fighter([await wand(grants('raio', undead))]));
    const { messageId } = ok(await cast(WAND, ['near'], seq(15, 3, 3)));
    await setTokens(beast('near', 11, { obscured: true, hp: { current: 50, max: 90, temp: 0 } }));
    const { card, partial } = await undo(messageId);
    expect(partial).toBe(true);
    expect(projectActionCard(card, p1)).not.toHaveProperty('undoPartial');
  });
});

describe('charges the effects of an item share', () => {
  const pool = (max: number, recharge = 'long') => ({ limit: { kind: 'charges', max, recharge, shared: true } });
  /** A staff with a spell for one charge and one for three, damage on a hit and a use of two effects, all from its ten. */
  const effectsOf = (max: number) => [
    { ...grants('raio', pool(max)), id: 'bolt' },
    { ...grants('dardos', pool(max), { chargeCost: 3 }), id: 'darts' },
    { id: 'hit', when: { on: 'attack', scope: 'any' }, if: [], do: { do: 'extraDamage', dice: '1d6', damageType: 'fire' }, ...pool(max) },
    { id: 'more', when: { on: 'attack', scope: 'any' }, if: [], do: { do: 'bonus', to: 'damage', amount: 1 }, ...pool(max) },
    { id: 'mend', when: { on: 'use', cost: 'bonus' }, if: [], do: { do: 'heal', amount: '2', temporary: false }, ...pool(max) },
    { id: 'ward', when: { on: 'use', cost: 'bonus' }, if: [], do: { do: 'heal', amount: '3', temporary: true }, ...pool(max) },
    { ...grants('onda', charges(1)), id: 'own' },
  ];
  const staff = async (spent = 0, max = 10) => ({
    id: 'staff', name: 'Cajado', quantity: 1, slot: 'main', equipped: true, campaignItemId: await libraryItem('Cajado das Dez Folhas', effectsOf(max), 'staff'),
    ...(spent > 0 ? { effectUses: { '*': spent } } : {}),
  });
  const uses = async () => (await entryOf('staff')).effectUses;
  const spell = (id: string, targets: string[], rolls: number[], over: Partial<ActionRequest> = {}) => cast(`item-spell:staff:${id}`, targets, seq(...rolls), over);
  const swing = (rolls: number[], itemEffects: string[]) => resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal', itemEffects }, seq(...rolls));
  const mend = () => resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'item-use:staff:bonus', mode: 'normal' }, seq());
  const NONE = { ok: false, error: 'Sem usos restantes.' };

  it('go down together, whatever spends them, and the undo of each gives back its own', async () => {
    await store(fighter([await staff()]));
    const left = async () => Object.fromEntries((await listed()).flatMap((o) => o.effects ?? []).map((e) => [e.key.split(':')[2], e.usesLeft]));
    const darts = ok(await spell('darts', ['near', 'near', 'near'], [1, 1, 1]));
    expect(await uses()).toEqual({ '*': 3 });
    expect(await left()).toEqual({ bolt: 7, darts: 7, mend: 7, ward: 7, own: 1 });
    ok(await spell('bolt', ['near'], [2]));
    ok(await swing([15, 1, 1], ['item:staff:hit', 'item:staff:more']));
    expect(await uses()).toEqual({ '*': 6 });
    // One use is one charge, whatever it does.
    const { card, messageId } = ok(await mend());
    expect(card.targets[0]).toMatchObject({ healing: 2, temporaryHealing: 3 });
    expect(await uses()).toEqual({ '*': 7 });
    ok(await spell('own', ['near'], [1, 1, 20]));
    expect(await uses()).toEqual({ '*': 7, own: 1 });
    await undo(messageId);
    await undo(darts.messageId);
    expect(await uses()).toEqual({ '*': 3, own: 1 });
  });

  it('are refused when too few are left, for one cost and for several in one action', async () => {
    await store(fighter([await staff(8)]));
    expect((await listed()).find((o) => o.id === 'item-spell:staff:darts')).toMatchObject({ unavailable: 'charges', chargeCost: 3 });
    expect(await spell('darts', ['near', 'near', 'near'], [])).toEqual(NONE);
    await store(fighter([await staff(9)]));
    expect(await swing([], ['item:staff:hit', 'item:staff:more'])).toEqual(NONE);
    // The spell's own cost counts with what is chosen for its attack.
    expect(await spell('bolt', ['near'], [], { itemEffects: ['item:staff:hit'] })).toEqual(NONE);
    expect(await uses()).toEqual({ '*': 9 });
    ok(await swing([15, 1, 1], ['item:staff:hit']));
    expect(await uses()).toEqual({ '*': 10 });
    expect(await spell('bolt', ['near'], [])).toEqual(NONE);
    expect(await mend()).toEqual(NONE);
  });

  it('two spells at once with charges for one of them: one goes', async () => {
    await store(fighter([await staff(5)]));
    const darts = () => cast('item-spell:staff:darts', ['near', 'near', 'near'], () => 2);
    const outs = await Promise.all([darts(), darts()]);
    expect(outs.filter((o) => !o.ok)).toEqual([NONE]);
    expect(await uses()).toEqual({ '*': 8 });
  });

  it('follow the size as the library has it now, and come back with the rest and its undo', async () => {
    const item = await staff(9);
    await store(fighter([item]));
    const resize = (max: number) => prisma.campaignItem.update({ where: { id: item.campaignItemId }, data: { effects: effectsOf(max) as any } });
    const boltLeft = async () => (await listed()).find((o) => o.id === 'item-spell:staff:bolt')!.effects![0].usesLeft;
    await resize(5);
    expect(await boltLeft()).toBe(0);
    await resize(12);
    expect(await boltLeft()).toBe(3);
    const rested = ok(await takeRest(campaignId, gm, [heroId], 'long'));
    expect(await uses()).toBeUndefined();
    ok(await spell('bolt', ['near'], [2]));
    await undo((rested as any).messageId);
    expect(await uses()).toEqual({ '*': 10 });
  });
});

it('effects of one item that fire at the same moment take one of the charges they share, and those of another item one of its own', () => {
  const limit = { kind: 'charges', max: 2, recharge: 'long', shared: true } as const;
  const fired = (itemId: string, id: string) => ({
    source: { itemId, itemName: itemId, effectId: id }, usesLeft: 1,
    effect: { id, when: { on: 'turnStart' }, if: [], do: { do: 'heal', amount: '1', temporary: false }, limit },
  }) as ActiveEffect;
  const effects = [fired('staff', 'a'), fired('staff', 'b'), fired('ring', 'c')];
  const held = { character: { id: 'c' }, data: { inventory: [{ id: 'staff', effectUses: { '*': 1 } }, { id: 'ring', effectUses: { '*': 1 } }] } };
  const undo: UndoRecord = {} as UndoRecord;
  new ItemUse(held as unknown as HeldSheet, { id: 't' } as unknown as Token, effects, undo, effects).spend(effects.map((e) => e.source));
  expect(held.data.inventory.map((i) => i.effectUses['*'])).toEqual([2, 2]);
  expect(undo.effectUses).toHaveLength(2);
});
