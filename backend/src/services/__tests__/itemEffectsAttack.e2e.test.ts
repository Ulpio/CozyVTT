/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Item effects on attack rolls and damage, against the database: bonuses that
 * hang on the target, extra dice, advantage and critical range, the armour
 * class of a target that wears items, the effects a player chooses with the
 * uses they spend, and the undo that gives those back. The compendium entries
 * are invented minimal ones under a book of this file's own. Requires
 * PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listActions, resolveAction, undoAction, type ActionRequest } from '../actionResolver';
import { beginTurn, clearState, flushCombatWrites, getState, setState } from '../../websocket/initiativeState';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import { ActionRequestSchema } from '../../validators/actions';

const BOOK = `fx-atk-${randomUUID().slice(0, 8)}`;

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

const effect = (id: string, action: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  ({ id, when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...over, do: action });
const charges = (max: number) => ({ kind: 'charges', max, recharge: 'long' });
const damage = (amount: number) => ({ do: 'bonus', to: 'damage', amount });
const attackBonus = (amount: number) => ({ do: 'bonus', to: 'attack', amount });
const fire = { do: 'extraDamage', dice: '1d6', damageType: 'fire' };
const advantage = { do: 'rollMode', mode: 'advantage', on: 'attack' };
const concentrating = [{ is: 'targetConcentrating' }];

/** Rows: 0 the library sword in hand, 1 a club, 2 a bow (range 80/320), 3 a cantrip typed as a row with no book entry, 4 a net. */
function sheetWith(inventory: any[]): any {
  const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
  return {
    characterName: 'Heroína', class: 'Mago', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: { strength: stat(14), dexterity: stat(14), constitution: stat(12), intelligence: stat(16), wisdom: stat(10), charisma: stat(10) },
    hp: { current: 40, maximum: 40, temporary: 0 },
    attacks: [
      { name: 'Lâmina', attackBonus: 5, damageRoll: '1d8+2', damageType: 'cortante', itemId: 'sword' },
      { name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente' },
      { name: 'Arco', attackBonus: 5, damageRoll: '1d8+2', damageType: 'perfurante', compendiumRef: { bookId: BOOK, slug: 'arco' } },
      { name: 'Faísca', attackBonus: 6, damageRoll: '1d10', damageType: 'elétrico', range: 60 },
      { name: 'Rede', attackBonus: 5, damageRoll: '', damageType: '', compendiumRef: { bookId: BOOK, slug: 'rede' } },
    ],
    spellcasting: {
      ability: 'intelligence', cantrips: ['Faísca'], cantripRefs: [],
      slots: { '1': { total: 4, expended: 0 } },
      spells: [{ level: 1, name: 'Raios', prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug: 'raios' } }],
    },
    inventory,
  };
}

const statBlock = {
  ac: 13, hpMax: 90, creatureType: 'Morto-vivo Médio',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  actions: [{ name: 'Garra', description: 'Ataque Corpo-a-Corpo com Arma: +5 para atingir, alcance 1,5 m, um alvo. Acerto: 7 (1d8 + 3) de dano cortante.' }],
};
const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});
const beast = (id: string, col: number, over: Record<string, unknown> = {}) =>
  token({ id, name: `Fera ${id}`, position: { x: col, y: 10 }, type: 'npc', hp: { current: 90, max: 90, temp: 0 }, statBlock, ...over });

let gmId: string;
let p1Id: string;
let p2Id: string;
let campaignId: string;
let mapId: string;
let heroId: string;
let allyId: string;
let gm: Viewer;
let p1: Viewer;
let p2: Viewer;

async function libraryItem(name: string, effects: unknown[], kind = 'ring'): Promise<string> {
  return (await prisma.campaignItem.create({ data: { campaignId, createdById: gmId, name, kind, rarity: 'uncommon', effects } as any })).id;
}
/** The library sword in the main hand, whose attack row is 0. */
const sword = async (...effects: unknown[]) =>
  ({ id: 'sword', name: 'Lâmina', quantity: 1, slot: 'main', equipped: true, campaignItemId: await libraryItem('Lâmina da Vigília', effects, 'weapon') });
const ring = async (name: string, ...effects: unknown[]) =>
  ({ id: `ring-${name}`, name, quantity: 1, slot: 'ring1', equipped: true, campaignItemId: await libraryItem(name, effects) });

const setSheet = (id: string, data: any) => prisma.character.update({ where: { id }, data: { data } });
const wear = async (...inventory: any[]) => { await setSheet(heroId, sheetWith(inventory)); };
const uses = async (itemId = 'sword') =>
  ((await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any).inventory.find((i: any) => i.id === itemId)?.effectUses;

async function setTokens(...others: any[]) {
  await prisma.map.update({
    where: { id: mapId },
    data: { tokens: [token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }), ...others] },
  });
}
const allyToken = (over: Record<string, unknown> = {}) =>
  token({ id: 'ally', name: 'Aliada', position: { x: 9, y: 10 }, characterId: allyId, controlledBy: p2Id, type: 'player', ...over });

const swing = (rng: Rng, over: Partial<ActionRequest> = {}) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal', ...over }, rng);
const target = async (rng: Rng, over: Partial<ActionRequest> = {}) => ok(await swing(rng, over)).card.targets[0];
const total = (t: { damage?: { total: number }[] }) => (t.damage ?? []).reduce((sum, d) => sum + d.total, 0);

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2'].map((n) => createTestUser({ displayName: `Attack items ${n}` })));
  [gmId, p1Id, p2Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  p2 = { role: 'PLAYER', userId: p2Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Attack items', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Attack items book', gameSystem: 'FIFTH_EDITION' } });
  const entry = (type: string, slug: string, name: string, data: unknown) => ({ bookId: BOOK, type, slug, name, search: slug, text: '', data: data as object });
  const feature = (name: string, action: Record<string, unknown>) => ({ name, level: 1, description: 'Texto inventado.', mechanics: { action } });
  await prisma.compendiumEntry.createMany({
    data: [
      entry('weapon', 'arco', 'Arco', { range: 'ranged', normalRange: 24, longRange: 96, damage: { dice: '1d8', type: 'perfurante' }, properties: ['duas mãos'] }),
      entry('weapon', 'rede', 'Rede', { range: 'ranged', normalRange: 1.5, longRange: 4.5, properties: ['arremesso'] }),
      entry('spell', 'raios', 'Raios', { level: 1, range: '36 metros', concentration: false, mechanics: { attack: 'ranged', damage: [{ dice: '2d6', type: 'fogo' }], rays: { count: 2 } } }),
      entry('class', 'inventada', 'Inventada', { features: [
        feature('Socos', { key: 'socos', kind: 'attacks', cost: 'none', attacks: { count: 2, unarmedDice: { '1': '1d4' } } }),
        feature('Golpe Baixo', { key: 'golpe-baixo', kind: 'addDamage', cost: 'none', dice: { '1': '1d6' }, oncePerTurn: true, filter: { melee: true } }),
      ] }),
    ],
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  const character = (userId: string, name: string) =>
    prisma.character.create({ data: { userId, campaignId, gameSystem: 'FIFTH_EDITION', name, data: sheetWith([]) } });
  heroId = (await character(p1Id, 'Heroína')).id;
  allyId = (await character(p2Id, 'Aliada')).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  await setSheet(allyId, sheetWith([]));
  await setTokens(beast('near', 11), beast('far', 40), allyToken());
});

afterAll(async () => {
  clearState(campaignId);
  await flushCombatWrites();
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id, p2Id]);
  await prisma.$disconnect();
});

describe('what hangs on the target', () => {
  it('+2 damage only while the target concentrates, a character by its sheet and a monster by its mark', async () => {
    await wear(await sword(effect('vigil', damage(2), { when: { on: 'hit', scope: 'thisWeapon' }, if: concentrating })));
    const brought = [{ label: 'Lâmina da Vigília', value: 2, on: 'damage' }];

    const idle = await target(seq(15, 4));
    expect([total(idle), idle.modifiers]).toEqual([6, undefined]);
    await setTokens(beast('near', 11, { conditions: ['Concentrating'] }), allyToken());
    const marked = await target(seq(15, 4));
    expect([total(marked), marked.modifiers]).toEqual([8, brought]);

    expect(total(await target(seq(15, 4), { targetTokenId: 'ally' }))).toBe(6);
    await setSheet(allyId, { ...sheetWith([]), concentratingOn: { name: 'Teia' } });
    const ally = await target(seq(15, 4), { targetTokenId: 'ally' });
    expect([total(ally), ally.modifiers]).toEqual([8, brought]);
  });

  it('a fixed bonus is not doubled by a critical, and joins the weapon line once', async () => {
    await wear(await sword(effect('plus', damage(2))));
    const hit = await target(seq(20, 4, 4));
    expect(hit.attack!.critical).toBe(true);
    expect(hit.damage).toHaveLength(1);
    expect(total(hit)).toBe(4 + 4 + 2 + 2);
  });

  it('an origin that tells of a masked target goes to the GM alone', async () => {
    const item = await sword(
      effect('plus', damage(2), { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] }),
      effect('burn', fire, { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] }),
      effect('say', { do: 'note', text: 'O morto-vivo brilha' }, { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] }),
    );
    await wear(item);
    const seen = ok(await swing(seq(15, 4, 3))).card;
    const open = projectActionCard(seen, p1) as any;
    expect(open.targets[0].modifiers).toEqual([{ label: 'Lâmina da Vigília', value: 2, on: 'damage' }]);
    expect(open.targets[0].damage[1].label).toBe('Lâmina da Vigília');
    expect(open.notes).toEqual(['Lâmina da Vigília: O morto-vivo brilha']);

    await setTokens(beast('near', 11, { obscured: true }));
    const { card } = ok(await swing(seq(15, 4, 3)));
    expect(card.targets[0].modifiers).toMatchObject([{ label: 'Lâmina da Vigília', gmOnly: true }]);
    expect(card.gmNotes).toEqual(['Lâmina da Vigília: O morto-vivo brilha']);
    expect(JSON.stringify(projectActionCard(card, p1))).not.toMatch(/Vigília|brilha|[gG]mOnly/);
    expect((projectActionCard(card, p1) as any).targets[0].damage).toEqual([{ total: 11, breakdown: '' }]);
  });
});

describe('the shape of a masked target\'s line', () => {
  const ifUndead = [{ is: 'targetCreatureType', creatureType: 'undead' }];
  const human = { ...statBlock, creatureType: 'Humanoide Médio' };
  /** A card with every number blanked. */
  const shape = (card: any) => JSON.stringify(card).replace(/-?\d+/g, 'n');
  const against = async (over: Record<string, unknown>, rng: Rng, request: Partial<ActionRequest> = {}) => {
    await setTokens(beast('near', 11, { obscured: true, ...over }));
    return ok(await swing(rng, request)).card;
  };

  it('is the same whether the damage it could take applied or not, for the player and for bystanders', async () => {
    await wear(await sword(effect('plus', damage(2), { if: ifUndead }), effect('burn', fire, { if: ifUndead })));
    const yes = await against({}, seq(15, 4, 3));
    const no = await against({ statBlock: human }, seq(15, 4));
    expect([total(yes.targets[0]), total(no.targets[0])]).toEqual([11, 6]);
    for (const viewer of [p1, p2]) {
      const read = projectActionCard(no, viewer) as any;
      expect(read.targets[0].damage).toEqual([{ total: 6, breakdown: '' }]);
      expect(shape(projectActionCard(yes, viewer))).toBe(shape(read));
      // The effects do not touch the roll, so its dice stay.
      expect(read.targets[0].attack.d20s).toEqual([15]);
    }
    expect(projectActionCard(yes, gm)).toBe(yes);
    expect(yes.targets[0].damage).toHaveLength(2);
  });

  it('tells no dice, mode or natural roll when the effect could change the roll', async () => {
    const adv = { do: 'rollMode', on: 'attack', mode: 'advantage' };
    await wear(await sword(effect('adv', adv, { if: ifUndead }), effect('aim', { do: 'bonus', to: 'attack', amount: 3 }, { if: ifUndead })));
    const yes = await against({}, seq(15, 9, 4));
    const no = await against({ statBlock: human }, seq(15, 4));
    expect([yes.mode, no.mode]).toEqual(['advantage', 'normal']);
    for (const viewer of [p1, p2]) {
      const read = projectActionCard(yes, viewer) as any;
      expect(read.mode).toBe('normal');
      expect(read.targets[0].attack).toEqual({ d20s: [], total: yes.targets[0].attack!.total, hit: true, critical: false });
      expect(shape(read)).toBe(shape(projectActionCard(no, viewer)));
    }
  });

  it('is whole when no effect could act on this attack, or the target is not masked', async () => {
    await wear(await sword(effect('far', damage(2), { when: { on: 'hit', scope: 'ranged' }, if: ifUndead })));
    const other = projectActionCard(await against({}, seq(15, 4)), p1) as any;
    expect(other.targets[0].damage[0].breakdown).not.toBe('');
    await wear(await sword(effect('plus', damage(2), { if: ifUndead })));
    const open = projectActionCard(await against({ obscured: false }, seq(15, 4)), p1) as any;
    expect(open.targets[0].damage[0].breakdown).not.toBe('');
  });

  it('counts a limited effect that was not chosen, or has no use left', async () => {
    await wear(await sword(effect('burst', fire, { when: { on: 'hit', scope: 'any' }, if: ifUndead, limit: charges(1) })));
    const chosen = { itemEffects: ['item:sword:burst'] };
    const used = projectActionCard(await against({}, seq(15, 4, 3), chosen), p1) as any;
    const spent = projectActionCard(await against({}, seq(15, 4)), p1) as any;
    expect(used.targets[0].damage).toEqual([{ total: 9, breakdown: '' }]);
    expect(shape(spent)).toBe(shape(used));
  });
});

describe('what a player may be told', () => {
  const undead = [{ is: 'targetCreatureType', creatureType: 'dragon' }];
  const spare = effect('spare', damage(9), { when: { on: 'hit', scope: 'any' }, if: undead, limit: charges(1) });
  const plain = effect('plain', damage(9), { when: { on: 'crit', scope: 'any' }, limit: charges(1) });

  it('an unused effect that asks about a masked target is named to the GM alone', async () => {
    await wear(await sword(spare, plain));
    const chosen = { itemEffects: ['item:sword:spare', 'item:sword:plain'] };
    const open = ok(await swing(seq(15, 4), chosen)).card;
    expect((projectActionCard(open, p1) as any).itemOptionsUnused.map((o: any) => o.key)).toEqual(chosen.itemEffects);
    await setTokens(beast('near', 11, { obscured: true }));
    const { card } = ok(await swing(seq(15, 4), chosen));
    expect(card.gmItemOptionsUnused!.map((o) => o.key)).toEqual(['item:sword:spare']);
    const read = projectActionCard(card, p1) as any;
    expect(read.itemOptionsUnused.map((o: any) => o.key)).toEqual(['item:sword:plain']);
    expect(read).not.toHaveProperty('gmItemOptionsUnused');
  });

  it('a note and an unused effect of a target the player is not sent go to the GM alone', async () => {
    const say = effect('say', { do: 'note', text: 'A faísca salta' }, { when: { on: 'hit', scope: 'spell' } });
    await wear(await ring('Anel', say, spare));
    const rays = { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['near', 'near'], itemEffects: ['item:ring-Anel:spare'] };
    const cast = () => resolveAction(campaignId, gm, { mapId, actorTokenId: 'hero', mode: 'normal', ...rays }, seq(15, 1, 1, 15, 1, 1));
    const lit = projectActionCard(ok(await cast()).card, p1) as any;
    expect([lit.targets.length, lit.notes, lit.itemOptionsUnused.length]).toEqual([1, ['Anel: A faísca salta'], 1]);
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true, globalIllumination: false, lights: [] } });
    try {
      const { card } = ok(await cast());
      expect(card).toMatchObject({ gmNotes: ['Anel: A faísca salta'], gmItemOptionsUnused: [{ key: 'item:ring-Anel:spare' }] });
      const read = projectActionCard(card, p1) as any;
      expect(read.targets).toEqual([]);
      expect(JSON.stringify(read)).not.toMatch(/Anel|faísca|Unused/);
    } finally {
      await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: false, globalIllumination: true } });
    }
  });

  it('a note of the attack itself is told on a miss as well as on a hit', async () => {
    await wear(await sword(effect('hum', { do: 'note', text: 'Zumbe' }, { when: { on: 'attack', scope: 'thisWeapon' } }), effect('late', { do: 'note', text: 'Acertou' }, { when: { on: 'hit', scope: 'any' } })));
    expect(ok(await swing(seq(2))).card.notes).toEqual(['Lâmina da Vigília: Zumbe']);
    expect(ok(await swing(seq(15, 4))).card.notes).toEqual(['Lâmina da Vigília: Zumbe', 'Lâmina da Vigília: Acertou']);
  });

  it('two rays on one target that differ each tell their own numbers, and only the GM reads the AC', async () => {
    const cloak = await libraryItem('Manto Arisco', [effect('adv', { do: 'bonus', to: 'ac', amount: 4 }, { if: [{ is: 'rollMode', mode: 'advantage' }] })], 'cloak');
    await setSheet(allyId, sheetWith([{ id: 'cloak', name: 'Manto', quantity: 1, slot: 'cloak', equipped: true, campaignItemId: cloak }]));
    await wear(await ring('Anel', effect('aim', advantage, { when: { on: 'attack', scope: 'any' }, limit: charges(1) })));
    const rays = { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['ally', 'ally'] };
    const { card } = ok(await swing(seq(3, 15, 1, 1, 15, 1, 1), { ...rays, itemEffects: ['item:ring-Anel:aim'] }));
    const [first, second] = card.targets[0].attacks!;
    // +6 against 16 with two dice, then against 12 with one.
    expect(first.numbers).toMatchObject({ ac: 16, acModifiers: [{ label: 'Manto Arisco', value: 4 }], modifiers: [{ label: 'Anel', mode: 'advantage' }] });
    expect(first.numbers!.hitChance).toBeCloseTo(1 - (9 / 20) ** 2);
    expect(second.numbers).toEqual({ ac: 12, hitChance: 0.75 });
    const own = projectActionCard(card, p1) as any;
    expect(own.targets[0].attacks.map((a: any) => a.numbers)).toEqual([{ modifiers: [{ label: 'Anel', mode: 'advantage', on: 'attack' }] }, undefined]);
    expect(JSON.stringify(projectActionCard(card, p2))).not.toMatch(/numbers|"ac"|Anel|Manto/);
    // Alike, the target's own say it all.
    const alike = ok(await swing(seq(15, 1, 1, 15, 1, 1), rays)).card.targets[0];
    expect(alike.attacks!.map((a) => a.numbers)).toEqual([undefined, undefined]);
  });
});

describe('dice, scope and the roll', () => {
  it('extra dice are a line of their own with the item name, doubled by a critical', async () => {
    await wear(await sword(effect('burn', fire, { when: { on: 'hit', scope: 'thisWeapon' } })));
    expect((await target(seq(15, 4, 3))).damage).toMatchObject([{ total: 6, type: 'cortante' }, { total: 3, type: 'fogo', label: 'Lâmina da Vigília' }]);
    expect((await target(seq(20, 4, 4, 3, 5))).damage).toMatchObject([{ total: 10 }, { total: 8, type: 'fogo' }]);
    expect((await target(seq(2))).damage).toBeUndefined();
  });

  it('an effect of this weapon leaves another weapon alone', async () => {
    await wear(await sword(effect('hit', attackBonus(1), { when: { on: 'attack', scope: 'thisWeapon' } }), effect('burn', fire, { when: { on: 'hit', scope: 'thisWeapon' } })));
    const club = await target(seq(15, 3), { actionId: 'attack:1' });
    expect(club).toMatchObject({ attack: { total: 20 }, damage: [{ total: 5 }] });
    expect(club.modifiers).toBeUndefined();
    expect(await target(seq(15, 3, 1))).toMatchObject({ attack: { total: 21 }, modifiers: [{ label: 'Lâmina da Vigília', value: 1, on: 'attack' }] });
  });

  it('a critical range of 19 makes a 19 critical, and counts in the GM\'s chance with the bonus', async () => {
    await wear(await sword(effect('keen', { do: 'critRange', min: 19 }), effect('hit', attackBonus(2))));
    const hit = await target(seq(19, 4, 4));
    expect(hit.attack!.critical).toBe(true);
    // +7 against 13: a 6 or more.
    expect(hit.hitChance).toBeCloseTo(15 / 20);
    expect(hit.modifiers).toEqual(expect.arrayContaining([{ label: 'Lâmina da Vigília', critMin: 19, on: 'attack' }, { label: 'Lâmina da Vigília', value: 2, on: 'attack' }]));
    // Nothing but a wide range hits an armour class out of reach.
    await setTokens(beast('near', 11, { statBlock: { ...statBlock, ac: 40 } }));
    expect(await target(seq(19, 4, 4))).toMatchObject({ hitChance: 0.1, attack: { hit: true } });
  });

  it('any number of advantages against one disadvantage is a normal roll', async () => {
    const keen = await ring('Anel Certeiro', effect('adv', advantage), effect('adv2', advantage));
    await wear(keen);
    const long = ok(await swing(seq(15, 4), { actionId: 'attack:2', targetTokenId: 'far' })).card;
    expect(long).toMatchObject({ mode: 'normal', targets: [{ attack: { d20s: [15] } }] });
    const near = ok(await swing(seq(3, 15, 4), { actionId: 'attack:1' })).card;
    expect(near).toMatchObject({ mode: 'advantage', targets: [{ attack: { d20s: [3, 15], natural: 15 }, modifiers: [{ label: 'Anel Certeiro', mode: 'advantage' }, { label: 'Anel Certeiro', mode: 'advantage' }] }] });
    expect(ok(await swing(seq(15, 4), { actionId: 'attack:1', mode: 'disadvantage' })).card.mode).toBe('normal');
  });

  it('every ray, on its own target, gets the bonus of a spell attack and of its damage', async () => {
    await wear(await ring('Anel do Raio', effect('hit', { do: 'bonus', to: 'spellAttack', amount: 1 }, { when: { on: 'attack', scope: 'spell' } }), effect('dmg', damage(2), { when: { on: 'hit', scope: 'spell' } })));
    const { card } = ok(await swing(seq(10, 1, 1, 10, 2, 2), { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['near', 'ally'] }));
    const brought = [{ label: 'Anel do Raio', value: 1, on: 'attack' }, { label: 'Anel do Raio', value: 2, on: 'damage' }];
    expect(card.targets).toMatchObject([
      { tokenId: 'near', attacks: [{ total: 17 }], damage: [{ total: 4 }], modifiers: brought },
      { tokenId: 'ally', attacks: [{ total: 17 }], damage: [{ total: 6 }], modifiers: brought },
    ]);
    // Two rays on one target name each modifier once.
    const both = ok(await swing(seq(10, 1, 1, 10, 2, 2), { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['near', 'near'] })).card;
    expect([total(both.targets[0]), both.targets[0].modifiers]).toEqual([10, brought]);
  });

  it('a cantrip typed as an attack row is a spell to the effects, and follows the casting ability', async () => {
    await wear(await ring('Anel', effect('spell', damage(3), { when: { on: 'hit', scope: 'spell' } }), effect('weapon', attackBonus(5), { when: { on: 'attack', scope: 'anyWeapon' } }), effect('int', { do: 'ability', ability: 'int', mode: 'set', value: 20 })));
    expect(await target(seq(10, 4), { actionId: 'attack:3' })).toMatchObject({ attack: { total: 18 }, damage: [{ total: 7 }] });
  });

  it('unarmed strikes get what applies to every attack', async () => {
    await wear(await ring('Anel', effect('hit', attackBonus(1)), effect('dmg', damage(2), { when: { on: 'hit', scope: 'melee' } })));
    const data = (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any;
    await setSheet(heroId, { ...data, origin: { class: { bookId: BOOK, slug: 'inventada' } } });
    const strikes = await target(seq(10, 1, 10, 2), { actionId: `feature:${BOOK}/inventada/socos`, targetTokenId: undefined, targetTokenIds: ['near', 'near'] });
    expect(strikes).toMatchObject({ attacks: [{ total: 16 }, { total: 16 }], damage: [{ total: 5 }, { total: 6 }], modifiers: [{ label: 'Anel', value: 1, on: 'attack' }, { label: 'Anel', value: 2, on: 'damage' }] });
  });

  it('unarmed, thrown and ranged weapon take their own attacks and no spell', async () => {
    const hit = (scope: string, amount: number) => effect(scope, damage(amount), { when: { on: 'hit', scope } });
    await wear(await ring('Anel', hit('unarmed', 1), hit('thrown', 2), hit('rangedWeapon', 4)));
    const data = (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any;
    await setSheet(heroId, { ...data, origin: { class: { bookId: BOOK, slug: 'inventada' } } });
    const punch = await target(seq(10, 1, 10, 1), { actionId: `feature:${BOOK}/inventada/socos`, targetTokenId: undefined, targetTokenIds: ['near', 'near'] });
    expect(punch.modifiers).toEqual([{ label: 'Anel', value: 1, on: 'damage' }]);
    expect((await target(seq(10, 1), { actionId: 'attack:2', mode: 'normal' })).modifiers).toEqual([{ label: 'Anel', value: 4, on: 'damage' }]);
    expect((await target(seq(10, 1), { actionId: 'attack:1' })).modifiers).toBeUndefined();
    expect((await target(seq(10, 1), { actionId: 'attack:3' })).modifiers).toBeUndefined();
  });

  it('names the item behind the attack and damage a raised ability changes', async () => {
    await wear(await ring('Cinto', effect('str', { do: 'ability', ability: 'str', mode: 'set', value: 19 }), effect('dex', { do: 'ability', ability: 'dex', mode: 'set', value: 18 })));
    expect((await target(seq(15, 4), { actionId: 'attack:1' })).modifiers).toEqual([{ label: 'Cinto', value: 2, on: 'attack' }, { label: 'Cinto', value: 2, on: 'damage' }]);
    // A net is a ranged weapon with no finesse: DEX, though it is thrown.
    expect(await target(seq(10), { actionId: 'attack:4' })).toMatchObject({ attack: { total: 17 } });
  });
});

describe('the armour class of a target that wears items', () => {
  it('an AC bonus against a near attacker, or a roll with advantage, counts and is told to the GM only', async () => {
    await wear();
    const cloak = await libraryItem('Manto Arisco', [
      effect('near', { do: 'bonus', to: 'ac', amount: 2 }, { if: [{ is: 'targetWithin', feet: 5 }] }),
      effect('adv', { do: 'bonus', to: 'ac', amount: 4 }, { if: [{ is: 'rollMode', mode: 'advantage' }] }),
    ], 'cloak');
    await setSheet(allyId, sheetWith([{ id: 'cloak', name: 'Manto', quantity: 1, slot: 'cloak', equipped: true, campaignItemId: cloak }]));
    const { card } = ok(await swing(seq(8), { actionId: 'attack:1', targetTokenId: 'ally' }));
    expect(card.targets[0]).toMatchObject({ ac: 14, attack: { total: 13, hit: false }, hitChance: 0.6, acModifiers: [{ label: 'Manto Arisco', value: 2 }] });
    for (const viewer of [p1, p2]) expect(JSON.stringify(projectActionCard(card, viewer))).not.toContain('Manto');
    expect(await target(seq(8, 9), { actionId: 'attack:1', targetTokenId: 'ally', mode: 'advantage' })).toMatchObject({ ac: 18, attack: { hit: false } });
    await setTokens(allyToken({ position: { x: 20, y: 10 } }));
    expect(await target(seq(8, 4), { actionId: 'attack:2', targetTokenId: 'ally' })).toMatchObject({ ac: 12, attack: { hit: true } });
  });
});

describe('a target no critical hits', () => {
  const plate = async (over: Record<string, unknown> = {}) => ({
    id: 'plate', name: 'Couraça', quantity: 1, slot: 'cloak', equipped: true,
    campaignItemId: await libraryItem('Couraça Surda', [effect('solid', { do: 'critImmunity' }, over)], 'cloak'),
  });
  const onAlly = (over: Partial<ActionRequest>, rng: Rng) => target(rng, { targetTokenId: 'ally', ...over });

  it('takes a natural 20 as a plain hit: no doubled dice, no critical effect', async () => {
    await wear(await sword(effect('crit', damage(9), { when: { on: 'crit', scope: 'any' } }), effect('fire', fire)));
    await setSheet(allyId, { ...sheetWith([await plate()]), armorClass: 30 });
    // One d8 and one d6: a critical would ask for two of each.
    expect(await onAlly({}, seq(20, 3, 4))).toMatchObject({
      attack: { natural: 20, hit: true, critical: false, critStoppedBy: 'Couraça Surda' }, damage: [{ total: 5 }, { total: 4 }],
    });
    // A plain hit has nothing to stop.
    expect((await onAlly({}, seq(19))).attack).toEqual({ d20s: [19], natural: 19, total: 24, hit: false, critical: false });
  });

  it('whatever makes it critical: a wider range, each ray of a spell, an unarmed strike', async () => {
    await wear(await ring('Anel', effect('wide', { do: 'critRange', min: 19 })));
    const data = (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any;
    await setSheet(heroId, { ...data, origin: { class: { bookId: BOOK, slug: 'inventada' } } });
    await setSheet(allyId, sheetWith([await plate()]));
    const stopped = { hit: true, critical: false, critStoppedBy: 'Couraça Surda' };
    expect(await onAlly({ actionId: 'attack:1' }, seq(19, 3))).toMatchObject({ attack: stopped, damage: [{ total: 5 }] });
    const rays = ok(await swing(seq(20, 1, 1, 20, 2, 2, 2, 2), { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['ally', 'near'] })).card;
    expect(rays.targets).toMatchObject([{ attacks: [stopped] }, { attacks: [{ critical: true }] }]);
    expect(rays.targets[1].attacks![0]).not.toHaveProperty('critStoppedBy');
    const punches = await target(seq(20, 1, 20, 2), { actionId: `feature:${BOOK}/inventada/socos`, targetTokenId: undefined, targetTokenIds: ['ally', 'ally'] });
    expect(punches).toMatchObject({ attacks: [stopped, stopped] });
  });

  it('only while what the effect asks holds', async () => {
    await wear();
    await setSheet(allyId, sheetWith([await plate({ if: [{ is: 'selfHp', band: 'belowHalf' }] })]));
    expect((await onAlly({ actionId: 'attack:1' }, seq(20, 1, 1))).attack).toMatchObject({ critical: true });
  });

  it("is told to the GM and the wearer's player; to the others the card is that of any other target", async () => {
    await wear();
    const worn = [await plate()];
    // The ally is whole again each time, so that its state on the card is the same.
    const read = async (natural: number, viewer: Viewer, targetTokenId: string, inventory: object[] = worn) => {
      await setSheet(allyId, sheetWith(inventory));
      return projectActionCard(ok(await swing(seq(natural, 3, 3), { actionId: 'attack:1', targetTokenId })).card, viewer).targets[0];
    };
    const others: Viewer[] = [p1, { role: 'SPECTATOR', userId: 'x' }];
    for (const viewer of [gm, p2]) expect((await read(20, viewer, 'ally')).attack).toMatchObject({ d20s: [20], natural: 20, critStoppedBy: 'Couraça Surda' });
    for (const viewer of others) {
      // An ordinary attack: the same card as with no item, and the same roll as on another creature.
      expect(await read(12, viewer, 'ally')).toEqual(await read(12, viewer, 'ally', []));
      expect((await read(12, viewer, 'ally')).attack).toEqual((await read(12, viewer, 'near')).attack);
      const stopped = await read(20, viewer, 'ally');
      expect(stopped.attack).toEqual({ d20s: [20], natural: 20, total: 25, hit: true, critical: false });
      expect((await read(20, viewer, 'near')).attack).toEqual({ ...stopped.attack, critical: true });
      expect(JSON.stringify(stopped)).not.toContain('Couraça');
    }
  });
});

describe('effects the player chooses', () => {
  const key = (effectId: string, itemId = 'sword') => `item:${itemId}:${effectId}`;
  const onHit = (id: string, action: Record<string, unknown>, limit: unknown = charges(2)) => effect(id, action, { when: { on: 'hit', scope: 'thisWeapon' }, limit });

  it('are listed on the attacks they fit, with the uses left', async () => {
    const item = await sword(onHit('burn', fire), effect('aim', attackBonus(5), { when: { on: 'attack', scope: 'any' }, limit: { kind: 'oncePerTurn' } }), effect('free', damage(1)));
    await wear({ ...item, effectUses: { burn: 1 } });
    const listed = await listActions(campaignId, p1, mapId, 'hero');
    if ('error' in listed) throw new Error(listed.error);
    const of = (id: string) => listed.options.find((o) => o.id === id)!.itemOptions?.map((o) => [o.key, o.itemName, o.usesLeft]);
    expect(of('attack:0')).toEqual([[key('burn'), 'Lâmina da Vigília', 1], [key('aim'), 'Lâmina da Vigília', null]]);
    expect(of('attack:1')).toEqual([[key('aim'), 'Lâmina da Vigília', null]]);
    expect(of('common:dash')).toBeUndefined();
  });

  it('a charge on a hit is spent only by a hit, refused at none left, and given back by the undo', async () => {
    await wear(await sword(onHit('burn', fire)));
    const chosen = { itemEffects: [key('burn')] };
    const missed = ok(await swing(seq(2), chosen));
    const unused = [{ key: key('burn'), itemName: 'Lâmina da Vigília', effect: onHit('burn', fire) }];
    expect(missed.card.itemOptionsUnused).toEqual(unused);
    expect((projectActionCard(missed.card, p1) as any).itemOptionsUnused).toEqual(unused);
    expect(JSON.stringify(projectActionCard(missed.card, p2))).not.toContain('Vigília');
    expect(await uses()).toBeUndefined();

    const first = ok(await swing(seq(15, 4, 3), chosen));
    expect(total(first.card.targets[0])).toBe(9);
    expect(first.card.itemOptionsUnused).toBeUndefined();
    ok(await swing(seq(15, 4, 3), chosen));
    expect(await uses()).toEqual({ burn: 2 });
    expect(await swing(seq(), chosen)).toEqual({ ok: false, error: 'Sem usos restantes.' });
    // Unchosen, the effect stays out.
    expect(total(await target(seq(15, 4)))).toBe(6);

    ok(await undoAction(campaignId, gm, first.messageId));
    expect(await uses()).toEqual({ burn: 1 });
  });

  it('a charge on the attack is spent by the roll, hit or miss, and its damage comes with the hit', async () => {
    await wear(await sword(effect('aim', attackBonus(5), { when: { on: 'attack', scope: 'any' }, limit: charges(3) }), effect('burn', fire, { when: { on: 'attack', scope: 'any' }, limit: charges(1) })));
    expect(await target(seq(2), { itemEffects: [key('aim')] })).toMatchObject({ attack: { total: 12, hit: false } });
    expect(await uses()).toEqual({ aim: 1 });
    // The last use of the fire is spent before the hit it pays for.
    expect(total(await target(seq(15, 4, 3), { itemEffects: [key('burn')] }))).toBe(9);
    expect(await uses()).toEqual({ aim: 1, burn: 1 });
  });

  it('a critical effect chosen on a plain hit spends nothing', async () => {
    await wear(await sword(effect('crit', { do: 'extraDamage', dice: '2d6', damageType: 'fire' }, { when: { on: 'crit', scope: 'thisWeapon' }, limit: charges(1) })));
    const plain = ok(await swing(seq(15, 4), { itemEffects: [key('crit')] })).card;
    expect([total(plain.targets[0]), plain.itemOptionsUnused!.map((o) => o.key), await uses()]).toEqual([6, [key('crit')], undefined]);
    expect(total(await target(seq(20, 4, 4, 1, 1, 1, 1), { itemEffects: [key('crit')] }))).toBe(14);
    expect(await uses()).toEqual({ crit: 1 });
  });

  it('one whose condition fails spends nothing, and a limited `always` one can be chosen', async () => {
    await wear(await sword(onHit('vigil', damage(2)), { ...onHit('busy', damage(9)), if: concentrating }, effect('any', damage(3), { limit: { kind: 'oncePerRest', rest: 'long' } })));
    const { card } = ok(await swing(seq(15, 4), { itemEffects: [key('vigil'), key('busy'), key('any')] }));
    expect(total(card.targets[0])).toBe(11);
    // Three effects of one item, one of them unused: which one is told.
    expect(card.itemOptionsUnused!.map((o) => o.key)).toEqual([key('busy')]);
    expect(await uses()).toEqual({ vigil: 1, any: 1 });
  });

  it('one charge is one attack: the first ray that hits takes it', async () => {
    await wear(await ring('Anel', effect('burn', fire, { when: { on: 'hit', scope: 'spell' }, limit: charges(3) })));
    const rays = { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['near', 'ally'], itemEffects: [key('burn', 'ring-Anel')] };
    const { card } = ok(await swing(seq(2, 10, 1, 1, 6), rays));
    expect(card.targets.map((t) => total(t))).toEqual([0, 8]);
    const both = ok(await swing(seq(10, 1, 1, 6, 10, 1, 1), rays)).card;
    expect(both.targets.map((t) => total(t))).toEqual([8, 2]);
    expect(await uses('ring-Anel')).toEqual({ burn: 2 });
  });

  it('refuses an unknown, repeated or misplaced key, and too many, spending nothing', async () => {
    await wear(await sword(onHit('burn', fire), effect('free', damage(1))));
    const refused = { ok: false, error: 'This action cannot be resolved' };
    expect(await swing(seq(), { itemEffects: [key('nothing')] })).toEqual(refused);
    expect(await swing(seq(), { itemEffects: [key('free')] })).toEqual(refused);
    expect(await swing(seq(), { itemEffects: [key('burn'), key('burn')] })).toEqual(refused);
    const many = { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal', itemEffects: Array.from({ length: 11 }, (_, i) => key(`e${i}`)) };
    expect(await swing(seq(), { itemEffects: many.itemEffects })).toEqual(refused);
    // The socket turns it away with the same words.
    const read = ActionRequestSchema.safeParse(many);
    expect(read.error?.issues[0].message).toBe(refused.error);
    expect(ActionRequestSchema.safeParse({ ...many, itemEffects: many.itemEffects.slice(1) }).success).toBe(true);
    expect(await swing(seq(), { actionId: 'attack:1', itemEffects: [key('burn')] })).toEqual(refused);
    expect(await swing(seq(), { actionId: 'common:dash', targetTokenId: undefined, itemEffects: [key('burn')] })).toEqual(refused);
    expect(await uses()).toBeUndefined();
  });

  it('an option gone from the library or from the hand since it was listed is refused', async () => {
    const item = await sword(onHit('burn', fire));
    await wear(item);
    await prisma.campaignItem.update({ where: { id: item.campaignItemId }, data: { effects: [] } });
    expect(await swing(seq(), { itemEffects: [key('burn')] })).toMatchObject({ ok: false, error: 'This action cannot be resolved' });
    await prisma.campaignItem.update({ where: { id: item.campaignItemId }, data: { effects: [onHit('burn', fire)] as any } });
    await wear({ ...item, slot: undefined, equipped: false });
    expect(await swing(seq(), { actionId: 'attack:1', itemEffects: [key('burn')] })).toMatchObject({ ok: false });
    expect(await uses()).toBeUndefined();
  });

  it('two attacks at once with the last charge: one spends it, the other is refused', async () => {
    await wear(await sword(onHit('burn', fire, charges(1))));
    const outs = await Promise.all([swing(seq(15, 4, 3), { itemEffects: [key('burn')] }), swing(seq(15, 4, 3), { itemEffects: [key('burn')] })]);
    expect(outs.filter((o) => o.ok)).toHaveLength(1);
    expect(outs.find((o) => !o.ok)).toEqual({ ok: false, error: 'Sem usos restantes.' });
    expect(await uses()).toEqual({ burn: 1 });
  });

  it('the undo gives the charge back when the item was archived, and does not break when it left the inventory', async () => {
    const item = await sword(onHit('burn', fire));
    await wear(item);
    const first = ok(await swing(seq(15, 4, 3), { itemEffects: [key('burn')] }));
    const second = ok(await swing(seq(15, 4, 3), { itemEffects: [key('burn')] }));
    await prisma.campaignItem.update({ where: { id: item.campaignItemId }, data: { archivedAt: new Date() } });
    ok(await undoAction(campaignId, gm, second.messageId));
    expect(await uses()).toEqual({ burn: 1 });
    await wear();
    ok(await undoAction(campaignId, gm, first.messageId));
    expect(((await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any).inventory).toEqual([]);
  });

  it('once a turn holds in a fight, with a feature of the same limit, and not outside one', async () => {
    const chosen = { itemEffects: [key('burn')] };
    const data = sheetWith([await sword(onHit('burn', fire, { kind: 'oncePerTurn' }))]);
    data.origin = { class: { bookId: BOOK, slug: 'inventada' } };
    await setSheet(heroId, data);
    ok(await swing(seq(15, 4, 3), chosen));
    ok(await swing(seq(15, 4, 3), chosen));
    expect(await uses()).toBeUndefined();

    setState(campaignId, beginTurn({
      active: true, round: 1, currentTokenId: null,
      combatants: [{ tokenId: 'hero', mapId, name: 'Heroína', imageUrl: '', initiative: 10, hp: null, type: 'player', disposition: null, characterId: heroId }],
    }, 'hero'));
    const state = () => getState(campaignId).spend.hero;
    const freeAction = () => setState(campaignId, { ...getState(campaignId), spend: { hero: { ...state(), action: false, attackActionTaken: false, attacksLeft: 1 } } });
    const rider = `feature:${BOOK}/inventada/golpe-baixo`;
    try {
      ok(await swing(seq(2), chosen));
      expect(state().oncePerTurn).toEqual([]);
      freeAction();
      const hit = ok(await swing(seq(15, 4, 2, 3), { ...chosen, riders: [{ featureId: rider }] }));
      expect(total(hit.card.targets[0])).toBe(11);
      expect(state().oncePerTurn.sort()).toEqual([rider, key('burn')].sort());
      freeAction();
      expect(await swing(seq(), chosen)).toMatchObject({ ok: false });
      ok(await undoAction(campaignId, gm, hit.messageId));
      expect(state().oncePerTurn).toEqual([]);
    } finally {
      clearState(campaignId);
    }
  });
});
