/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * What items do beyond the roll, against the database: defenses against the
 * damage of an action, conditions put on a target with or without a save,
 * healing on a hit, and the effects of casting a spell; each with its undo.
 * The compendium entries are invented minimal ones under a book of this file's
 * own. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listActions, resolveAction, rollPendingSave, undoAction, undoTarget, type ActionRequest } from '../actionResolver';
import { takeRest } from '../rest';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';

const BOOK = `fx-def-${randomUUID().slice(0, 8)}`;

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
const fire = { do: 'extraDamage', dice: '1d6', damageType: 'fire' };
const defends = (defense: string, damageType: string) => ({ do: 'damageDefense', defense, damageType });
const condition = (name: string, over: object = {}) => ({ do: 'applyCondition', condition: name, ...over });
const heal = (amount: string, temporary = false) => ({ do: 'heal', amount, temporary });
const onHit = { when: { on: 'hit', scope: 'any' } };
const onCast = (filter: object = {}) => ({ when: { on: 'castSpell', ...filter } });

const SPELLS: [string, string, object][] = [
  ['raios', 'Raios', { attack: 'ranged', damage: [{ dice: '2d6', type: 'fogo' }], rays: { count: 2 } }],
  ['onda', 'Onda', { save: 'str', halfOnSave: true, targets: 2, damage: [{ dice: '2d6', type: 'fogo' }] }],
  ['dardos', 'Dardos', { autoHit: true, damage: [{ dice: '1d4+1', type: 'energia' }], rays: { count: 2 } }],
  ['dreno', 'Dreno', { attack: 'melee', damage: [{ dice: '3d6', type: 'necrótico' }], selfHeal: 'half-damage' }],
  ['dreno-duplo', 'Dreno Duplo', { attack: 'melee', damage: [{ dice: '1d6', type: 'necrótico' }], selfHeal: 'half-damage', targets: 2 }],
  ['cura', 'Cura', { healing: '1d8' }],
];

/** A monk's two unarmed strikes for one ki. */
const MONK = { features: [
  { name: 'Energia', level: 2, description: 'Inventada.', mechanics: { action: { key: 'ki', kind: 'none', reason: 'Só a reserva.', resources: [{ key: 'ki', max: 'classLevel', recovers: 'short' }] } } },
  { name: 'Golpes', level: 2, description: 'Inventada.', mechanics: { action: {
    key: 'flurry-of-blows', kind: 'attacks', cost: 'bonus', label: 'Saraivada', spends: { key: 'ki' },
    attacks: { count: 2, unarmedDice: { '1': '1d4' }, requiresAttackAction: true },
  } } },
] };

/** Two states of a barbarian's: Rage as books imported before `resists` and `advantageOn` write it, and one that declares its own. */
const BARBARIAN = { features: [
  { name: 'Ira', level: 1, description: 'Inventada.', mechanics: { action: { key: 'rage', kind: 'state', cost: 'bonus', stateName: 'Fúria', damageBonus: { '1': 2 } } } },
  { name: 'Casca Quente', level: 1, description: 'Inventada.', mechanics: { action: { key: 'casca', kind: 'state', cost: 'bonus', resists: { damageTypes: ['fogo'] } } } },
] };
const RAGE = `feature:${BOOK}/barbaro/rage`;
const BARK = `feature:${BOOK}/barbaro/casca`;

/** One attack row, a sword of 1d8+2; INT 16 at level 5: spells hit with +6 and ask for DC 14. */
function sheetWith(inventory: any[]): any {
  const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
  return {
    characterName: 'Heroína', class: 'Mago', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: { strength: stat(14), dexterity: stat(14), constitution: stat(12), intelligence: stat(16), wisdom: stat(10), charisma: stat(10) },
    hp: { current: 40, maximum: 40, temporary: 0 },
    attacks: [
      { name: 'Lâmina', attackBonus: 5, damageRoll: '1d8+2', damageType: 'cortante' },
    ],
    spellcasting: {
      ability: 'intelligence', cantrips: [], cantripRefs: [],
      slots: { '1': { total: 4, expended: 0 } },
      spells: SPELLS.map(([slug, name]) => ({ level: 1, name, prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug } })),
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
const ring = async (name: string, ...effects: unknown[]) =>
  ({ id: `ring-${name}`, name, quantity: 1, slot: 'ring1', equipped: true, campaignItemId: await libraryItem(name, effects) });

const setSheet = (id: string, data: any) => prisma.character.update({ where: { id }, data: { data } });
const wear = async (...inventory: any[]) => { await setSheet(heroId, sheetWith(inventory)); };
const uses = async (itemId: string) =>
  ((await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any).inventory.find((i: any) => i.id === itemId)?.effectUses;

async function setTokens(...others: any[]) {
  await prisma.map.update({
    where: { id: mapId },
    data: { tokens: [token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }), ...others] },
  });
}
const allyToken = (over: Record<string, unknown> = {}) =>
  token({ id: 'ally', name: 'Aliada', position: { x: 10, y: 11 }, characterId: allyId, controlledBy: p2Id, type: 'player', ...over });

const swing = (rng: Rng, over: Partial<ActionRequest> = {}) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal', ...over }, rng);
/** The hero casts one of SPELLS. */
const cast = (slug: string, targetTokenIds: string[], rng: Rng, over: Partial<ActionRequest> = {}) =>
  swing(rng, { actionId: `spell:${BOOK}/${slug}`, targetTokenId: undefined, targetTokenIds, ...over });
/** The beast's claw, +5 for 1d8+3 slashing, on the ally. */
const claw = (rng: Rng, targetTokenId = 'ally') =>
  resolveAction(campaignId, gm, { mapId, actorTokenId: 'near', actionId: 'npc:actions:0', targetTokenId, mode: 'normal' }, rng);
const allyWears = async (item: any, over: object = {}) => { await setSheet(allyId, { ...sheetWith([item]), ...over }); };
const sheetOf = async (id: string) => (await prisma.character.findUniqueOrThrow({ where: { id } })).data as any;
const hp = async (id: string) => (await sheetOf(id)).hp;
const conditionsOf = async (tokenId: string) => ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).find((t) => t.id === tokenId).conditions;
const total = (t: { damage?: { total: number }[] }) => (t.damage ?? []).reduce((sum, d) => sum + d.total, 0);

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2'].map((n) => createTestUser({ displayName: `Defense items ${n}` })));
  [gmId, p1Id, p2Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  p2 = { role: 'PLAYER', userId: p2Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Defense items', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Defense items book', gameSystem: 'FIFTH_EDITION' } });
  const entry = (type: string, slug: string, name: string, data: unknown) => ({ bookId: BOOK, type, slug, name, search: slug, text: '', data: data as object });
  await prisma.compendiumEntry.createMany({
    data: [
      entry('class', 'monge', 'Monge', MONK),
      entry('class', 'barbaro', 'Bárbaro', BARBARIAN),
      entry('armor', 'placas', 'Placas', { category: 'heavy', baseAc: 11, addDex: false }),
      entry('armor', 'peles', 'Peles', { category: 'medium', baseAc: 11, addDex: true, maxDex: 2 }),
      ...SPELLS.map(([slug, name, mechanics]) => entry('spell', slug, name, { level: 1, school: 'evocação', range: slug === 'dreno' ? 'Toque' : '36 metros', concentration: false, mechanics })),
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
  await setTokens(beast('near', 11), beast('far', 12), allyToken());
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id, p2Id]);
  await prisma.$disconnect();
});

describe('defenses', () => {
  it('a resistance halves the damage of its type, and only the target\'s player and the GM read why', async () => {
    await allyWears(await ring('Anel de Couro', effect('res', defends('resistance', 'slashing'))), { concentratingOn: { name: 'Teia' } });
    const out = ok(await claw(seq(15, 6)));
    const entry = out.card.targets[0];
    expect(entry).toMatchObject({ damage: [{ total: 9, taken: { total: 4, reason: 'resistance', label: 'Anel de Couro' } }], hpBefore: 40, hpAfter: 36, concentrationCheckDc: 10 });
    expect((projectActionCard(out.card, p2) as any).targets[0].damage[0]).toMatchObject({ total: 9, taken: { total: 4, label: 'Anel de Couro' } });
    const other = projectActionCard(out.card, p1) as any;
    expect(other.targets[0].damage[0]).toEqual({ total: 4, type: 'cortante', breakdown: '1d8 + 3' });
    expect(JSON.stringify(other)).not.toMatch(/Couro|taken|resistance/);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await hp(allyId)).current).toBe(40);
  });

  it('the concentration check follows the damage taken, and immunity asks for none', async () => {
    await allyWears(await ring('Anel', effect('vul', defends('vulnerability', 'slashing'))), { concentratingOn: { name: 'Teia' } });
    expect(ok(await claw(seq(15, 8))).card.targets[0]).toMatchObject({ damage: [{ total: 11, taken: { total: 22, reason: 'vulnerability' } }], hpAfter: 18, concentrationCheckDc: 11 });
    await allyWears(await ring('Anel', effect('imm', defends('immunity', 'slashing'))), { concentratingOn: { name: 'Teia' } });
    const immune = ok(await claw(seq(15, 8))).card.targets[0];
    expect(immune).toMatchObject({ damage: [{ taken: { total: 0, reason: 'immunity' } }], hpAfter: 40 });
    expect(immune.concentrationCheckDc).toBeUndefined();
  });

  it('two resistances count once, the actor\'s running state beside them or not', async () => {
    const one = await ring('Anel', effect('res', defends('resistance', 'slashing')), effect('again', defends('resistance', 'slashing')));
    await allyWears(one);
    await setTokens(beast('near', 11), allyToken({ conditions: ['Fúria'] }));
    expect(ok(await claw(seq(15, 6))).card.targets[0]).toMatchObject({ hpAfter: 36 });
  });

  it('counts after the half of a save, on a pending save too', async () => {
    await allyWears(await ring('Anel de Gelo', effect('res', defends('resistance', 'fire'))));
    const out = ok(await cast('onda', ['ally'], seq(5, 6)));
    const saved = ok(await rollPendingSave(campaignId, p2, { messageId: out.messageId, targetTokenId: 'ally', mode: 'normal' }, seq(20)));
    expect(saved.card.targets[0]).toMatchObject({ damage: [{ total: 5, taken: { total: 2, reason: 'resistance' } }], hpAfter: 38 });
    // Of a type it does not name, nothing.
    expect(ok(await claw(seq(15, 6))).card.targets[0].damage![0].taken).toBeUndefined();
  });

  it('counts for darts that never miss, each on its own', async () => {
    await allyWears(await ring('Anel', effect('res', defends('resistance', 'force'))));
    expect(ok(await cast('dardos', ['ally', 'ally'], seq(2, 4))).card.targets[0]).toMatchObject({ damage: [{ total: 3, taken: { total: 1 } }, { total: 5, taken: { total: 2 } }], hpAfter: 37 });
  });

  it('a defense that asks about the attacker knows it now and on a save rolled later', async () => {
    const against = (id: string, ...asks: object[]) => effect(id, defends('resistance', 'fire'), { if: asks });
    const near = { is: 'targetWithin', feet: 5 };
    const claws = effect('c', defends('resistance', 'slashing'), { if: [{ is: 'targetHasCondition', condition: 'prone' }, near] });
    await allyWears(await ring('Anel', against('f', { is: 'targetConcentrating' }, near), claws));
    expect(ok(await claw(seq(15, 6))).card.targets[0].damage![0].taken).toBeUndefined();
    await setTokens(beast('near', 11, { conditions: ['Prone'] }), allyToken());
    expect(ok(await claw(seq(15, 6))).card.targets[0].damage![0].taken).toMatchObject({ total: 4 });
    // The caster's concentration is on its sheet, and the reach that counts is the cast's.
    for (const concentratingOn of [{ name: 'Teia' }, null]) {
      await setSheet(heroId, { ...sheetWith([]), concentratingOn });
      const { messageId } = ok(await cast('onda', ['ally'], seq(5, 5)));
      const { card } = ok(await rollPendingSave(campaignId, p2, { messageId, targetTokenId: 'ally', mode: 'normal' }, seq(2)));
      expect(card.targets[0].damage![0].taken?.total).toBe(concentratingOn ? 5 : undefined);
      expect(JSON.stringify(projectActionCard(card, p2))).not.toContain('dealtBy');
    }
  });

  it('counts for a monk\'s strikes, which put conditions on and heal too', async () => {
    const worn = await ring('Anel', effect('p', condition('poisoned'), onHit), effect('h', heal('1'), onHit));
    await setSheet(heroId, { ...sheetWith([worn]), class: 'Monge', hp: { current: 20, maximum: 40, temporary: 0 } });
    await allyWears(await ring('Anel Macio', effect('res', defends('resistance', 'bludgeoning'))));
    const listed = await listActions(campaignId, p1, mapId, 'hero');
    if ('error' in listed) throw new Error(listed.error);
    const flurry = listed.options.find((o) => o.name === 'Saraivada')!.id;
    const out = ok(await swing(seq(15, 3, 15, 1), { actionId: flurry, targetTokenId: undefined, targetTokenIds: ['ally', 'ally'] }));
    expect(out.card.targets[0]).toMatchObject({ damage: [{ total: 5, taken: { total: 2 } }, { total: 3, taken: { total: 1 } }], hpAfter: 37, conditions: [{ status: 'applied' }] });
    expect([(await hp(heroId)).current, await conditionsOf('ally')]).toEqual([22, ['Poisoned']]);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect([(await hp(heroId)).current, (await hp(allyId)).current, await conditionsOf('ally')]).toEqual([20, 40, []]);
  });

  it('a draining touch heals by what was taken, and so does its undo', async () => {
    await setSheet(heroId, { ...sheetWith([await ring('Anel', effect('heal', heal('3'), onHit))]), hp: { current: 10, maximum: 40, temporary: 0 } });
    await allyWears(await ring('Anel', effect('res', defends('resistance', 'necrotic'))));
    const out = ok(await cast('dreno', ['ally'], seq(15, 4, 4, 4)));
    expect(out.card).toMatchObject({ selfHealing: 3, itemHealing: [{ label: 'Anel', amount: 3, gained: 3 }] });
    expect((await hp(heroId)).current).toBe(16);
    // One target undone takes back the drain; the item's healing goes with the whole card.
    ok(await undoTarget(campaignId, gm, { messageId: out.messageId, targetTokenId: 'ally' }));
    expect([(await hp(allyId)).current, (await hp(heroId)).current]).toEqual([40, 13]);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await hp(heroId)).current).toBe(10);
  });

  it('a draining touch heals by its own damage, not by what an item adds, of its type or not', async () => {
    const adds = (id: string, damageType: string) => effect(id, { do: 'extraDamage', dice: '1d6', damageType }, onHit);
    await setSheet(heroId, { ...sheetWith([await ring('Anel', adds('n', 'necrotic'), adds('f', 'fire'))]), hp: { current: 10, maximum: 40, temporary: 0 } });
    const out = ok(await cast('dreno-duplo', ['near', 'ally'], seq(15, 5, 6, 6, 15, 3, 6, 6)));
    expect(out.card.targets.map(total)).toEqual([17, 15]);
    expect(out.card.selfHealing).toBe(4);
    expect((await hp(heroId)).current).toBe(14);
    ok(await undoTarget(campaignId, gm, { messageId: out.messageId, targetTokenId: 'ally' }));
    expect((await hp(heroId)).current).toBe(12);
  });
});

describe('the resistance of a running state', () => {
  const armour = (slug: string) => ({ id: slug, name: slug, quantity: 1, slot: 'armor', equipped: true, compendiumRef: { bookId: BOOK, slug } });
  const rages = async (inventory: any[] = [], activeStates = [RAGE]) => { await setSheet(allyId, { ...sheetWith(inventory), class: 'Bárbaro', activeStates }); };
  /** The hero's wave asks the ally for a Strength save, which the ally's player rolls. */
  const saves = async (...rolls: number[]) => {
    await wear();
    const { messageId } = ok(await cast('onda', ['ally'], seq(5, 5)));
    const { card } = ok(await rollPendingSave(campaignId, p2, { messageId, targetTokenId: 'ally', mode: 'normal' }, seq(...rolls)));
    return { card, save: card.targets[0].save! };
  };
  const clawed = async () => ok(await claw(seq(15, 6))).card.targets[0];

  it('halves the claw of a raging character, named as an item is, for its player and the GM', async () => {
    await rages();
    const { card, messageId } = ok(await claw(seq(15, 6)));
    expect(card.targets[0]).toMatchObject({ damage: [{ total: 9, taken: { total: 4, reason: 'resistance', label: 'Fúria' } }], hpAfter: 36 });
    expect((projectActionCard(card, p2) as any).targets[0].damage[0].taken.label).toBe('Fúria');
    expect(JSON.stringify(projectActionCard(card, p1))).not.toContain('Fúria');
    ok(await undoAction(campaignId, gm, messageId));
    expect((await hp(allyId)).current).toBe(40);
    await rages([], []);
    expect((await clawed()).damage![0].taken).toBeUndefined();
  });

  it('never halves twice beside an item, and a vulnerability cancels it', async () => {
    await rages([await ring('Anel', effect('r', defends('resistance', 'slashing')))]);
    expect(await clawed()).toMatchObject({ damage: [{ taken: { total: 4, label: 'Anel, Fúria' } }], hpAfter: 36 });
    await rages([await ring('Anel', effect('v', defends('vulnerability', 'slashing')))]);
    expect(await clawed()).toMatchObject({ hpAfter: 31 });
  });

  it('does not count in heavy armour, and does in medium', async () => {
    await rages([armour('placas')]);
    expect((await clawed()).damage![0].taken).toBeUndefined();
    await rages([armour('peles')]);
    expect((await clawed()).damage![0].taken).toMatchObject({ total: 4, label: 'Fúria' });
  });

  it('gives advantage on a Strength save, named for its player, out of heavy armour only', async () => {
    await rages();
    const { card, save } = await saves(2, 15);
    expect(save).toMatchObject({ mode: 'advantage', d20s: [2, 15], modifiers: [{ label: 'Fúria', mode: 'advantage' }] });
    expect((projectActionCard(card, p2) as any).targets[0].save.modifiers).toEqual([{ label: 'Fúria', mode: 'advantage' }]);
    expect(JSON.stringify(projectActionCard(card, p1))).not.toContain('Fúria');
    await rages([armour('placas')]);
    const heavy = (await saves(2)).save;
    expect([heavy.mode, heavy.modifiers]).toEqual(['normal', undefined]);
    await rages([], []);
    expect((await saves(2)).save.mode).toBe('normal');
  });

  it('cancels against a disadvantage, both named, and helps no other ability', async () => {
    const bad = (ability: string) => effect('d', { do: 'rollMode', mode: 'disadvantage', on: 'save', ability });
    await rages([await ring('Anel', bad('str'))]);
    const { save } = await saves(9);
    expect(save).toMatchObject({ mode: 'normal', d20s: [9] });
    expect(save.modifiers).toHaveLength(2);
    expect(save.modifiers).toEqual(expect.arrayContaining([{ label: 'Anel', mode: 'disadvantage' }, { label: 'Fúria', mode: 'advantage' }]));
    await rages();
    await wear(await ring('Anel', effect('p', condition('poisoned', { save: { ability: 'con', dc: 15 } }), onHit)));
    const { messageId } = ok(await swing(seq(15, 4), { targetTokenId: 'ally' }));
    const { card } = ok(await rollPendingSave(campaignId, p2, { messageId, targetTokenId: 'ally', mode: 'normal' }, seq(9)));
    expect(card.targets[0].save).toMatchObject({ mode: 'normal', d20s: [9] });
  });

  it('adds its damage out of heavy armour only', async () => {
    const hits = async (inventory: any[]) => {
      await rages(inventory);
      return ok(await resolveAction(campaignId, p2, { mapId, actorTokenId: 'ally', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal' }, seq(15, 4))).card.targets[0].damage![0].total;
    };
    expect(await hits([])).toBe(8);
    expect(await hits([armour('peles')])).toBe(8);
    expect(await hits([armour('placas')])).toBe(6);
  });

  it('is of the types its data declares, as the state stands when the save is rolled', async () => {
    const burn = async (atCast: string[], atSave: string[]) => {
      await rages([armour('placas')], atCast);
      const { messageId } = ok(await cast('onda', ['ally'], seq(5, 5)));
      await rages([armour('placas')], atSave);
      return ok(await rollPendingSave(campaignId, p2, { messageId, targetTokenId: 'ally', mode: 'normal' }, seq(2))).card.targets[0].damage![0].taken;
    };
    expect(await burn([], [BARK])).toEqual({ total: 5, reason: 'resistance', label: 'Casca Quente' });
    expect(await burn([BARK], [])).toBeUndefined();
    expect(await burn([RAGE], [RAGE])).toBeUndefined();
  });
});

describe('conditions', () => {
  it('goes on the token under the list\'s name, says for how long, and the undo takes it off', async () => {
    await wear(await ring('Anel Peçonhento', effect('p', condition('poisoned', { rounds: 2 }), onHit), effect('e', condition('exhaustion'), onHit)));
    const out = ok(await swing(seq(15, 4)));
    expect(out.card.targets[0].conditions).toEqual([
      { name: 'Poisoned', label: 'Anel Peçonhento', rounds: 2, status: 'applied' },
      { name: 'Exhausted', label: 'Anel Peçonhento', status: 'applied' },
    ]);
    expect((projectActionCard(out.card, p2) as any).targets[0].conditions).toHaveLength(2);
    expect(await conditionsOf('near')).toEqual(['Poisoned', 'Exhausted']);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await conditionsOf('near')).toEqual([]);
    expect(ok(await swing(seq(2))).card.targets[0].conditions).toBeUndefined();
  });

  it('one that was there before stays after the undo, in either language', async () => {
    await wear(await ring('Anel', effect('p', condition('poisoned'), onHit)));
    for (const there of ['Poisoned', 'Envenenado']) {
      await setTokens(beast('near', 11, { conditions: [there] }));
      const out = ok(await swing(seq(15, 4)));
      expect(await conditionsOf('near')).toEqual([there]);
      ok(await undoAction(campaignId, gm, out.messageId));
      expect(await conditionsOf('near')).toEqual([there]);
    }
  });

  it('with a save, a monster rolls at once against the wearer\'s DC and only a failure puts it on', async () => {
    await wear(await ring('Anel', effect('p', condition('poisoned', { save: { ability: 'con', dc: 'wearer' } }), onHit), effect('int', { do: 'ability', ability: 'int', mode: 'set', value: 20 })));
    // 8 + 3 + INT 5, of which the ring brings 2.
    const failed = ok(await swing(seq(15, 4, 15)));
    expect(failed.card.save).toMatchObject({ ability: 'con', dc: 16, modifiers: [{ label: 'Anel', value: 2 }] });
    expect(failed.card.targets[0]).toMatchObject({ save: { status: 'rolled', success: false, dc: 16 }, conditions: [{ name: 'Poisoned', status: 'applied' }], damage: [{ total: 6 }], hpAfter: 84 });
    expect(await conditionsOf('near')).toEqual(['Poisoned']);
    ok(await undoAction(campaignId, gm, failed.messageId));
    expect(await conditionsOf('near')).toEqual([]);
    const kept = ok(await swing(seq(15, 4, 16)));
    expect(kept.card.targets[0].conditions).toMatchObject([{ status: 'saved' }]);
    expect(await conditionsOf('near')).toEqual([]);
  });

  it('a player rolls their own save, and undoing one target takes off that one\'s condition alone', async () => {
    await wear(await ring('Anel', effect('p', condition('poisoned', { save: { ability: 'con', dc: 15 } }), { ...onHit, limit: { kind: 'always' } })));
    const out = ok(await cast('raios', ['near', 'ally'], seq(15, 1, 1, 15, 1, 1, 3)));
    expect(out.card.targets.map((t) => [t.save!.status, t.conditions![0].status])).toEqual([['rolled', 'applied'], ['pending', 'pending']]);
    expect((projectActionCard(out.card, p2) as any).targets[1].yourSave).toBe(true);
    const rolled = ok(await rollPendingSave(campaignId, p2, { messageId: out.messageId, targetTokenId: 'ally', mode: 'normal' }, seq(3)));
    expect(rolled.card.targets[1]).toMatchObject({ conditions: [{ status: 'applied' }], hpAfter: 38 });
    expect([await conditionsOf('near'), await conditionsOf('ally')]).toEqual([['Poisoned'], ['Poisoned']]);
    ok(await undoTarget(campaignId, gm, { messageId: out.messageId, targetTokenId: 'ally' }));
    expect([await conditionsOf('near'), await conditionsOf('ally')]).toEqual([['Poisoned'], []]);
    expect((await hp(allyId)).current).toBe(40);
    // Put on again since by someone else: the undo of the rest leaves it.
    await prisma.map.update({ where: { id: mapId }, data: { tokens: ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).map((t) => (t.id === 'ally' ? { ...t, conditions: ['Poisoned'] } : t)) } });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect([await conditionsOf('near'), await conditionsOf('ally')]).toEqual([[], ['Poisoned']]);
  });

  it('an immune target does not get it nor rolls, and the item that keeps it off is told to its player and the GM', async () => {
    await allyWears(await ring('Anel Puro', effect('i', { do: 'conditionImmunity', condition: 'poisoned' })));
    await wear(await ring('Anel', effect('p', condition('poisoned', { save: { ability: 'con', dc: 15 } }), onHit)));
    const { card } = ok(await swing(seq(15, 4), { targetTokenId: 'ally' }));
    expect(card.targets[0].conditions).toEqual([{ name: 'Poisoned', label: 'Anel', status: 'immune', immuneBy: 'Anel Puro' }]);
    expect(card.targets[0].save).toBeUndefined();
    expect(await conditionsOf('ally')).toEqual([]);
    expect(JSON.stringify(projectActionCard(card, p2))).toContain('Anel Puro');
    expect(JSON.stringify(projectActionCard(card, p1))).not.toContain('Puro');
  });

  it('a second effect that asks for another save is told as not put on, and one of the same save shares the roll', async () => {
    const save = { ability: 'con', dc: 15 };
    await wear(await ring('Anel', effect('p', condition('poisoned', { save }), onHit), effect('b', condition('blinded', { save }), onHit), effect('s', condition('prone', { save: { ability: 'str', dc: 12 } }), onHit)));
    const { card } = ok(await swing(seq(15, 4, 3)));
    expect(card.targets[0].conditions!.map((c) => [c.name, c.status])).toEqual([['Poisoned', 'applied'], ['Blinded', 'applied'], ['Prone', 'other-save']]);
  });

  it('a chosen one that ends as another save costs no charge, and the card says it was not used', async () => {
    const limited = { ...onHit, limit: charges(1) };
    await wear(await ring('Anel', effect('p', condition('poisoned', { save: { ability: 'con', dc: 15 } }), limited), effect('s', condition('prone', { save: { ability: 'str', dc: 12 } }), limited)));
    const { card } = ok(await swing(seq(15, 4, 3), { itemEffects: ['item:ring-Anel:p', 'item:ring-Anel:s'] }));
    expect(card.targets[0].conditions!.map((c) => c.status)).toEqual(['applied', 'other-save']);
    expect(await uses('ring-Anel')).toEqual({ p: 1 });
    expect(card.itemOptionsUnused).toMatchObject([{ key: 'item:ring-Anel:s' }]);
  });

  it('a chosen one goes to the first ray that hits, not to every target', async () => {
    await wear(await ring('Anel', effect('p', condition('poisoned'), { ...onHit, limit: charges(2) })));
    const { card } = ok(await cast('raios', ['near', 'far'], seq(15, 1, 1, 15, 1, 1), { itemEffects: ['item:ring-Anel:p'] }));
    expect(card.targets.map((t) => t.conditions?.length ?? 0)).toEqual([1, 0]);
    expect(await uses('ring-Anel')).toEqual({ p: 1 });
  });

  it('a chosen one spends its charge on the hit', async () => {
    await wear(await ring('Anel', effect('p', condition('poisoned'), { ...onHit, limit: charges(1) })));
    const out = ok(await swing(seq(15, 4), { itemEffects: ['item:ring-Anel:p'] }));
    expect([await uses('ring-Anel'), await conditionsOf('near'), out.card.itemOptionsUnused]).toEqual([{ p: 1 }, ['Poisoned'], undefined]);
  });
});

describe('a token that has left the map', () => {
  const poison = async (over: object = {}) => { await wear(await ring('Anel', effect('p', condition('poisoned', over), onHit))); };
  /** Moves the ally's token to another map, as the GM's move does: under its own id. */
  const moveAway = async () => {
    const tokens = (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[];
    await prisma.map.update({ where: { id: mapId }, data: { tokens: tokens.filter((t) => t.id !== 'ally') } });
    const { id } = await prisma.map.create({
      data: {
        campaignId, name: 'Porão', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [],
        tokens: tokens.filter((t) => t.id === 'ally'),
      },
    });
    return async () => ((await prisma.map.findUniqueOrThrow({ where: { id } })).tokens as any[])[0].conditions;
  };
  afterEach(async () => { await prisma.map.deleteMany({ where: { campaignId, id: { not: mapId } } }); });
  const removeAlly = () => setTokens(beast('near', 11));

  it('loses the condition on the map where it is now, with the whole card or alone', async () => {
    await poison();
    for (const alone of [false, true]) {
      await prisma.map.deleteMany({ where: { campaignId, id: { not: mapId } } });
      await setTokens(beast('near', 11), allyToken());
      const { messageId } = ok(await swing(seq(15, 4), { targetTokenId: 'ally' }));
      const there = await moveAway();
      expect(await there()).toEqual(['Poisoned']);
      const undone = ok(alone ? await undoTarget(campaignId, gm, { messageId, targetTokenId: 'ally' }) : await undoAction(campaignId, gm, messageId));
      expect([await there(), undone.partial, (await hp(allyId)).current]).toEqual([[], false, 40]);
    }
  });

  it('makes the undo partial when it was deleted', async () => {
    await poison();
    for (const alone of [false, true]) {
      await setTokens(beast('near', 11), allyToken());
      const { messageId } = ok(await swing(seq(15, 4), { targetTokenId: 'ally' }));
      await removeAlly();
      const undone = ok(alone ? await undoTarget(campaignId, gm, { messageId, targetTokenId: 'ally' }) : await undoAction(campaignId, gm, messageId));
      expect(undone).toMatchObject({ partial: true, card: { undoPartial: true, targets: [{ undoSkipped: true }] } });
    }
  });

  it('is told as gone when its save fails, not as poisoned', async () => {
    await poison({ save: { ability: 'con', dc: 15 } });
    const { messageId } = ok(await swing(seq(15, 4), { targetTokenId: 'ally' }));
    await removeAlly();
    const { card } = ok(await rollPendingSave(campaignId, gm, { messageId, targetTokenId: 'ally', mode: 'normal' }, seq(2)));
    expect(card.targets[0].conditions).toMatchObject([{ status: 'gone' }]);
    expect(card.undo.appliedConditions).toBeUndefined();
  });
});

describe('what a player may be told', () => {
  const inTheDark = async (run: () => Promise<void>) => {
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true, globalIllumination: false, lights: [] } });
    try { await run(); } finally { await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: false, globalIllumination: true } }); }
  };
  const byGm = (rng: Rng, over: Partial<ActionRequest> = {}) =>
    resolveAction(campaignId, gm, { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal', ...over }, rng);
  const con = { save: { ability: 'con', dc: 15 } };

  it('a single attack on a target out of the player\'s sight tells of neither the target, its save nor the healing', async () => {
    await wear(await ring('Anel', effect('p', condition('poisoned', con), onHit), effect('h', heal('2'), onHit), effect('n', { do: 'note', text: 'Brilha' }, onHit)));
    const read = async (over: Partial<ActionRequest>, ...rolls: number[]) => {
      const { card, messageId } = ok(await byGm(seq(...rolls), over));
      const { content } = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
      return { card, content, own: projectActionCard(card, p1) as any };
    };
    const lit = await read({}, 15, 4, 3);
    expect([lit.own.targets.length, lit.own.save.dc, lit.own.itemHealing.length, lit.own.notes.length]).toEqual([1, 15, 1, 1]);
    expect(lit.content).toContain('→');
    await inTheDark(async () => {
      const raios = { actionId: `spell:${BOOK}/raios`, targetTokenId: undefined, targetTokenIds: ['near', 'near'] };
      for (const dark of [await read({}, 15, 4, 3), await read(raios, 15, 1, 1, 2, 3)]) {
        expect(dark.card).toMatchObject({ save: { dc: 15 }, itemHealing: [{ gmOnly: true }], gmNotes: ['Anel: Brilha'] });
        expect(dark.own.targets).toEqual([]);
        expect(JSON.stringify(dark.own)).not.toMatch(/Anel|Brilha|"dc"|itemHealing|pendingSaves/);
        expect(dark.content).not.toContain('→');
      }
    });
  });

  it('damage a cast adds because of a target out of the player\'s sight is not named to them', async () => {
    const ifProne = { if: [{ is: 'targetHasCondition', condition: 'prone' }] };
    await setTokens(beast('near', 11, { conditions: ['Prone'] }));
    await wear(
      { ...(await ring('Preso', effect('f', damage(3), { ...onCast(), ...ifProne }), effect('d', fire, { ...onCast(), ...ifProne }), effect('w', damage(1), { ...onCast(), if: [{ is: 'targetWithin', feet: 5 }] }))) },
      { ...(await ring('Livre', effect('f', damage(2), onCast()))), slot: 'ring2' },
    );
    const wave = async () => projectActionCard(ok(await byGm(seq(1, 1, 2, 3), { actionId: `spell:${BOOK}/onda`, targetTokenId: undefined, targetTokenIds: ['near'] })).card, p1) as any;
    const lit = await wave();
    expect(lit.modifiers.map((m: any) => [m.label, m.value])).toEqual([['Preso', 3], ['Preso', 1], ['Livre', 2]]);
    expect(lit.damageRoll[1].label).toBe('Preso');
    await inTheDark(async () => {
      const dark = await wave();
      expect(dark.modifiers).toEqual([{ label: 'Livre', value: 2, on: 'damage' }]);
      expect(JSON.stringify(dark)).not.toContain('Preso');
    });
  });

  it('a condition that tells something of a masked target stays with the GM, its save too', async () => {
    await setTokens(beast('near', 11, { obscured: true, conditions: ['Prone'] }));
    const ifProne = { ...onHit, if: [{ is: 'targetHasCondition', condition: 'prone' }] };
    await wear(await ring('Anel', effect('p', condition('poisoned', con), ifProne), effect('h', heal('2'), ifProne)));
    const { card } = ok(await swing(seq(15, 4, 3)));
    expect(card.targets[0]).toMatchObject({ save: { success: false }, conditions: [{ status: 'applied' }] });
    const own = projectActionCard(card, p1) as any;
    expect(own.targets).toHaveLength(1);
    expect(JSON.stringify(own)).not.toMatch(/Anel|Poisoned|"dc"|"save"|itemHealing/);
  });
});

describe('a save that tells something of a masked target', () => {
  const ifProne = { ...onHit, if: [{ is: 'targetHasCondition', condition: 'prone' }] };
  const con = condition('poisoned', { save: { ability: 'con', dc: 15 } });
  const masked = (id: string, x: number) => beast(id, x, { obscured: true, conditions: ['Prone'] });
  const readBy = (card: any) => projectActionCard(card, p1) as any;

  it('stays hidden beside an ordinary condition that asked for none', async () => {
    await setTokens(masked('near', 11));
    await wear(await ring('Anel', effect('b', condition('blinded'), onHit), effect('p', con, ifProne)));
    const { card } = ok(await swing(seq(15, 4, 3)));
    expect(card.targets[0]).toMatchObject({ save: { gmOnly: true }, conditions: [{ status: 'applied' }, { status: 'applied' }] });
    const own = readBy(card);
    expect(own.targets[0].conditions).toEqual([{ name: 'Blinded', label: 'Anel', status: 'applied' }]);
    expect(JSON.stringify(own)).not.toMatch(/Poisoned|"dc"|"save"|pendingSaves/);
  });

  it('is not given away by the ordinary condition it keeps off, but is told when an ordinary one shares it', async () => {
    await setTokens(masked('near', 11));
    const prone = effect('s', condition('stunned', { save: { ability: 'str', dc: 12 } }), { ...onHit, limit: charges(1) });
    await wear(await ring('Anel', effect('p', con, ifProne), prone));
    const { card } = ok(await swing(seq(15, 4, 3), { itemEffects: ['item:ring-Anel:s'] }));
    expect(card.targets[0].conditions).toMatchObject([{ status: 'applied' }, { name: 'Stunned', status: 'other-save' }]);
    expect(card.gmItemOptionsUnused).toMatchObject([{ key: 'item:ring-Anel:s' }]);
    expect(JSON.stringify(readBy(card))).not.toMatch(/Poisoned|Stunned|other-save|Unused|"dc"/);
    await wear(await ring('Anel', effect('p', con, ifProne), effect('b', condition('blinded', { save: { ability: 'con', dc: 15 } }), onHit)));
    const own = readBy(ok(await swing(seq(15, 4, 3))).card);
    expect(own).toMatchObject({ save: { dc: 15 }, targets: [{ save: { success: false }, conditions: [{ name: 'Blinded' }] }] });
    expect(own.targets[0].conditions).toHaveLength(1);
  });

  it('is not the one a card tells beside another target\'s', async () => {
    await setTokens(masked('near', 11), beast('far', 12, { conditions: ['Restrained'] }));
    const ifNot = effect('s', condition('stunned', { save: { ability: 'str', dc: 12 } }), onHit);
    await wear(await ring('Anel', effect('p', con, ifProne), ifNot));
    const { card } = ok(await cast('raios', ['near', 'far'], seq(15, 1, 1, 15, 1, 1, 3, 3)));
    expect(card.save).toMatchObject({ ability: 'con', dc: 15 });
    expect(readBy(card).save).toMatchObject({ ability: 'str', dc: 12 });
  });
});

describe('a cast at a masked target', () => {
  const ifProne = [{ is: 'targetHasCondition', condition: 'prone' }];
  const at = async (conditions: string[], rng: Rng) => {
    await setTokens(beast('near', 11, { obscured: true, conditions }));
    return ok(await cast('onda', ['near'], rng)).card;
  };

  it('tells the damage and the DC alike whether what asks about the target applied or not', async () => {
    await wear(await ring('Anel', effect('burn', fire, { ...onCast(), if: ifProne }), effect('dc', { do: 'bonus', to: 'spellDc', amount: 4 }, { ...onCast(), if: ifProne })));
    const yes = await at(['Prone'], seq(2, 2, 3, 2));
    const no = await at([], seq(2, 2, 2));
    expect([yes.damageRoll!.length, no.damageRoll!.length]).toEqual([2, 1]);
    expect(yes.targets[0].save!.dc).toBe(no.targets[0].save!.dc + 4);
    for (const viewer of [p1, p2]) {
      const [a, b] = [yes, no].map((card) => projectActionCard(card, viewer) as any);
      expect(a.damageRoll).toEqual([{ total: total({ damage: yes.damageRoll }), breakdown: '' }]);
      expect(a.targets[0].damage).toEqual([{ total: total(yes.targets[0]), breakdown: '' }]);
      expect(a.targets[0].save.dc).toBe(b.targets[0].save.dc);
      expect(JSON.stringify(a).replace(/\d+/g, 'n')).toBe(JSON.stringify(b).replace(/\d+/g, 'n'));
    }
  });
});

describe('healing on a hit', () => {
  const hurt = async (temporary: number, ...inventory: any[]) => { await setSheet(heroId, { ...sheetWith(inventory), hp: { current: 20, maximum: 40, temporary } }); };

  it('heals the wearer, for the GM and its player to read, and the undo takes it back', async () => {
    await hurt(0, await ring('Anel Sedento', effect('h', heal('1d6+1'), onHit)));
    const out = ok(await swing(seq(15, 4, 5)));
    expect(out.card.itemHealing).toEqual([{ label: 'Anel Sedento', amount: 6, gained: 6 }]);
    expect((projectActionCard(out.card, p1) as any).itemHealing).toHaveLength(1);
    expect(JSON.stringify(projectActionCard(out.card, p2))).not.toContain('Sedento');
    expect((await hp(heroId)).current).toBe(26);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await hp(heroId)).current).toBe(20);
    expect(ok(await swing(seq(2))).card.itemHealing).toBeUndefined();
  });

  it('temporary hit points do not add up: the larger stays, and the undo restores the earlier', async () => {
    const item = await ring('Anel', effect('h', heal('5', true), onHit));
    await hurt(3, item);
    const out = ok(await swing(seq(15, 4)));
    expect(out.card.itemHealing).toEqual([{ label: 'Anel', amount: 5, gained: 2, temporary: true }]);
    expect(await hp(heroId)).toMatchObject({ current: 20, temporary: 5 });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await hp(heroId)).toMatchObject({ current: 20, temporary: 3 });
    await hurt(8, item);
    expect(ok(await swing(seq(15, 4))).card.itemHealing).toMatchObject([{ amount: 5, gained: 0 }]);
    expect((await hp(heroId)).temporary).toBe(8);
  });
});

describe('casting a spell', () => {
  const key = (id: string) => `item:ring-Anel:${id}`;

  it('adds its damage once a cast, on the first line, and its dice, heal and note', async () => {
    await setSheet(heroId, { ...sheetWith([await ring('Anel', effect('flat', damage(3), onCast({ school: 'evocation' })), effect('dice', fire, onCast()), effect('h', heal('2'), onCast()), effect('n', { do: 'note', text: 'Brilha' }, onCast()), effect('no', damage(9), onCast({ damageType: 'cold' })), effect('high', damage(9), onCast({ minLevel: 2 })))]), hp: { current: 20, maximum: 40, temporary: 0 } });
    // A save: in the one damage roll.
    const wave = ok(await cast('onda', ['near', 'far'], seq(2, 2, 4, 3, 3))).card;
    expect(wave.damageRoll).toMatchObject([{ total: 7 }, { total: 4, type: 'fogo', label: 'Anel' }]);
    expect(wave).toMatchObject({ modifiers: [{ label: 'Anel', value: 3, on: 'damage' }], notes: ['Anel: Brilha'], itemHealing: [{ amount: 2, gained: 2 }] });
    expect(wave.targets.map((t) => total(t))).toEqual([11, 11]);
    // Rays: on the first that hits.
    const rays = ok(await cast('raios', ['near', 'near', ], seq(2, 15, 2, 2, 4))).card;
    expect(rays.targets[0].damage).toMatchObject([{ total: 7 }, { total: 4, label: 'Anel' }]);
    expect(rays.targets[0].modifiers).toEqual([{ label: 'Anel', value: 3, on: 'damage' }]);
    const both = ok(await cast('raios', ['near', 'far'], seq(15, 2, 2, 4, 15, 2, 2))).card;
    expect(both.targets.map((t) => total(t))).toEqual([11, 4]);
    // Darts, which never miss, and a cure, which has no damage to add to.
    expect(ok(await cast('dardos', ['near', 'far'], seq(1, 4, 1))).card.targets.map((t) => total(t))).toEqual([9, 2]);
    await wear(await ring('Anel', effect('flat', damage(3), onCast()), effect('n', { do: 'note', text: 'Brilha' }, onCast())));
    expect(ok(await cast('cura', ['ally'], seq(4))).card).toMatchObject({ targets: [{ healing: 4 }], notes: ['Anel: Brilha'] });
  });

  it('names chosen damage the cast spent when no attack hit', async () => {
    await wear(await ring('Anel', effect('dmg', damage(3), { ...onCast(), limit: charges(3) })));
    const chosen = { itemEffects: [key('dmg')] };
    const spent = [{ key: key('dmg'), itemName: 'Anel', spent: true }];
    const missed = ok(await cast('raios', ['near', 'far'], seq(2, 2), chosen)).card;
    expect(missed.itemOptionsUnused).toMatchObject(spent);
    expect((projectActionCard(missed, p1) as any).itemOptionsUnused).toMatchObject(spent);
    expect(await uses('ring-Anel')).toEqual({ dmg: 1 });
    expect(ok(await cast('raios', ['near', 'far'], seq(2, 15, 1, 1), chosen)).card.itemOptionsUnused).toBeUndefined();
  });

  it('a DC bonus that asks about the target counts on that target alone', async () => {
    const dc = (amount: number) => ({ do: 'bonus', to: 'spellDc', amount });
    await setTokens(beast('near', 11, { conditions: ['Prone'] }), beast('far', 12));
    await wear(await ring('Anel', effect('d', dc(2), { if: [{ is: 'targetHasCondition', condition: 'prone' }] }), effect('e', dc(1), onCast({ school: 'evocation' }))));
    const { card } = ok(await cast('onda', ['near', 'far'], seq(1, 1, 16, 16)));
    expect(card.save).toMatchObject({ dc: 15, modifiers: [{ label: 'Anel', value: 1 }] });
    expect(card.targets).toMatchObject([
      { save: { dc: 17, success: false }, modifiers: [{ label: 'Anel', value: 2, on: 'dc' }] },
      { save: { dc: 15, success: true } },
    ]);
    expect(card.targets[1].modifiers).toBeUndefined();
  });

  it('limited ones are offered on the spells they act on, and the cast spends them', async () => {
    const limited = { limit: charges(1) };
    await wear(await ring('Anel', effect('dmg', damage(3), { ...onCast(), ...limited }), effect('dc', { do: 'bonus', to: 'spellDc', amount: 2 }, { ...onCast(), ...limited }), effect('high', heal('1'), { ...onCast({ minLevel: 3 }), ...limited }), effect('cond', condition('poisoned'), { ...onCast(), ...limited }), effect('cold', damage(1), { ...onCast({ damageType: 'cold' }), ...limited })));
    const listed = await listActions(campaignId, p1, mapId, 'hero');
    if ('error' in listed) throw new Error(listed.error);
    const of = (slug: string) => listed.options.find((o) => o.id === `spell:${BOOK}/${slug}`)!.itemOptions?.map((o) => o.effect.id);
    expect([of('onda'), of('raios'), of('cura')]).toEqual([['dmg', 'dc', 'high'], ['dmg', 'high'], ['high']]);
    expect(await cast('cura', ['ally'], seq(), { itemEffects: [key('dmg')] })).toEqual({ ok: false, error: 'This action cannot be resolved' });
    const out = ok(await cast('onda', ['near', 'far'], seq(1, 1, 15, 15), { itemEffects: [key('dmg'), key('dc'), key('high')] }));
    expect(out.card.targets.map((t) => [t.save!.dc, total(t)])).toEqual([[16, 5], [16, 5]]);
    // Cast with a 1st-level slot, the one for the 3rd level up did not apply.
    expect(out.card.itemOptionsUnused!.map((o) => o.key)).toEqual([key('high')]);
    expect(await uses('ring-Anel')).toEqual({ dmg: 1, dc: 1 });
    expect(await cast('onda', ['near'], seq(), { itemEffects: [key('dmg')] })).toEqual({ ok: false, error: 'Sem usos restantes.' });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await uses('ring-Anel')).toBeUndefined();
  });
});

describe('what an action spent, undone after a rest gave it back', () => {
  it('a slot and a feature\'s use are not spent again when the rest is undone too', async () => {
    await setSheet(heroId, { ...sheetWith([]), class: 'Monge' });
    const spell = ok(await cast('cura', ['ally'], seq(3)));
    ok(await cast('cura', ['ally'], seq(3)));
    const listed = await listActions(campaignId, p1, mapId, 'hero');
    if ('error' in listed) throw new Error(listed.error);
    const flurry = ok(await swing(seq(1, 1), { actionId: listed.options.find((o) => o.name === 'Saraivada')!.id, targetTokenId: undefined, targetTokenIds: ['ally', 'ally'] }));
    const spent = async () => { const sheet = await sheetOf(heroId); return [sheet.spellcasting.slots['1'].expended, sheet.featureUses?.ki ?? 0]; };
    expect(await spent()).toEqual([2, 1]);
    const { messageId } = ok(await takeRest(campaignId, gm, [heroId], 'long'));
    ok(await undoAction(campaignId, gm, spell.messageId));
    ok(await undoAction(campaignId, gm, flurry.messageId));
    expect(ok(await undoAction(campaignId, gm, messageId)).partial).toBe(false);
    expect(await spent()).toEqual([1, 0]);
  });
});
