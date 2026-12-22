/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Spells that add damage to the caster's weapon hits while it concentrates on
 * them: by themselves (Divine Favor's kind), or ticked on the attack for the
 * one creature the spell marked (Hunter's Mark's kind). The spells are invented
 * ones under a book of this file's own. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listActions, resolveAction, rollConcentration, undoAction, type ActionRequest } from '../actionResolver';
import type { Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';

const BOOK = `conc-dmg-${randomUUID().slice(0, 8)}`;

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

const FAVOR = `spell:${BOOK}/favor`;
const MARK = `spell:${BOOK}/marca`;
const CURSE = `spell:${BOOK}/praga`;
const on = (slug: string, name: string) => ({ concentratingOn: { name, compendiumRef: { bookId: BOOK, slug } } });
const known = (slug: string, name: string) => ({ level: 1, name, prepared: true, ritual: false, concentration: true, compendiumRef: { bookId: BOOK, slug } });

/** Rows: 0 a club, 1 a cantrip typed as a row, by the name of a spell of the sheet. */
function sheetWith(over: Record<string, unknown> = {}): any {
  const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
  return {
    characterName: 'Heroína', class: 'Inventada', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: { strength: stat(14), dexterity: stat(10), constitution: stat(12), intelligence: stat(10), wisdom: stat(10), charisma: stat(16) },
    hp: { current: 40, maximum: 40, temporary: 0 },
    attacks: [
      { name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente' },
      { name: 'Faísca', attackBonus: 6, damageRoll: '1d10', damageType: 'elétrico', range: 60 },
    ],
    spellcasting: {
      ability: 'charisma', cantrips: ['Faísca'], cantripRefs: [], slots: { '1': { total: 4, expended: 0 } },
      spells: [known('favor', 'Favor Inventado'), known('marca', 'Marca Inventada'), known('espinhos', 'Espinhos Inventados'), known('praga', 'Praga Inventada')],
    },
    inventory: [], ...over,
  };
}
const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

let userIds: string[];
let campaignId: string;
let mapId: string;
let heroId: string;
let p1: Viewer;
let gm: Viewer;

const wear = async (over: Record<string, unknown> = {}) => { await prisma.character.update({ where: { id: heroId }, data: { data: sheetWith(over) } }); };
const act = (actionId: string, rng: Rng, over: Partial<ActionRequest> = {}) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId, mode: 'normal', ...over }, rng);
const swing = (rng: Rng, over: Partial<ActionRequest> = {}) => act('attack:0', rng, { targetTokenId: 'near', ...over });
const damage = async (rng: Rng, over: Partial<ActionRequest> = {}) => ok(await swing(rng, over)).card.targets[0].damage;

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Conc damage ${n}` })));
  userIds = users.map((u) => u.id);
  p1 = { role: 'PLAYER', userId: userIds[1] };
  gm = { role: 'GM', userId: userIds[0] };
  campaignId = (await createTestCampaign(userIds[0], { name: 'Conc damage', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: userIds[0], campaignId, role: 'GM', characterIds: [] }, { userId: userIds[1], campaignId, role: 'PLAYER', characterIds: [] }],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Conc damage book', gameSystem: 'FIFTH_EDITION' } });
  const spell = (slug: string, name: string, range: string, mechanics: object) =>
    ({ bookId: BOOK, type: 'spell', slug, name, search: slug, text: 'Texto inventado.', data: { level: 1, range, concentration: true, mechanics } });
  const plainSpell = (slug: string, name: string, level: number, mechanics: object) =>
    ({ ...spell(slug, name, '18 metros', mechanics), data: { level, range: '18 metros', concentration: false, mechanics } });
  await prisma.compendiumEntry.createMany({
    data: [
      spell('favor', 'Favor Inventado', 'Pessoal', { damage: [{ dice: '1d4', type: 'radiante' }], weaponHit: { dice: '1d4', type: 'radiante' } }),
      spell('marca', 'Marca Inventada', '27 metros', { damage: [], weaponHit: { dice: '1d6', marked: true } }),
      spell('praga', 'Praga Inventada', '27 metros', { damage: [{ dice: '1d6', type: 'necrótico' }], weaponHit: { dice: '1d6', type: 'necrótico', marked: true, spellAttacks: true } }),
      plainSpell('raios', 'Raios Inventados', 0, { attack: 'ranged', damage: [{ dice: '1d10', type: 'energia' }], rays: { count: 1, cantripLevels: true } }),
      plainSpell('raio', 'Raio Inventado', 1, { attack: 'ranged', damage: [{ dice: '2d8', type: 'frio' }] }),
      plainSpell('dardos', 'Dardos Inventados', 1, { autoHit: true, damage: [{ dice: '1d4', type: 'energia' }], rays: { count: 2 } }),
      plainSpell('chama', 'Chama Inventada', 0, { save: 'dex', damage: [{ dice: '1d8', type: 'fogo' }] }),
      { ...plainSpell('elo', 'Elo Inventado', 1, { attack: 'ranged', damage: [{ dice: '1d12', type: 'elétrico' }] }), data: { level: 1, range: '18 metros', concentration: true, mechanics: { attack: 'ranged', damage: [{ dice: '1d12', type: 'elétrico' }] } } },
      spell('espinhos', 'Espinhos Inventados', '45 metros', { damage: [{ dice: '2d4', type: 'perfurante' }] }),
    ],
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  heroId = (await prisma.character.create({ data: { userId: userIds[1], campaignId, gameSystem: 'FIFTH_EDITION', name: 'Heroína', data: sheetWith() } })).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [],
      tokens: [
        token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: userIds[1], type: 'player' }),
        token({ id: 'near', name: 'Fera', position: { x: 11, y: 10 }, type: 'npc', hp: { current: 900, max: 900, temp: 0 }, statBlock: { ac: 13, hpMax: 900, actions: [{ name: 'Garra', description: 'Ataque Corpo-a-Corpo com Arma: +9 para atingir, alcance 1,5 m, um alvo. Acerto: 5 (1d6 + 2) de dano cortante.' }] } }),
        token({ id: 'other', name: 'Outra', position: { x: 12, y: 10 }, type: 'npc', hp: { current: 900, max: 900, temp: 0 }, statBlock: { ac: 13, hpMax: 900 } }),
      ],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('a spell that adds to every weapon hit', () => {
  it('adds its die, named, while the caster concentrates on it, doubled by a critical', async () => {
    await wear();
    expect(await damage(seq(15, 3))).toHaveLength(1);
    ok(await act(FAVOR, seq()));
    expect(await damage(seq(15, 3, 4))).toMatchObject([{ total: 5 }, { total: 4, type: 'radiante', label: 'Favor Inventado' }]);
    expect((await damage(seq(20, 1, 1, 2, 3)))![1].total).toBe(5);
    await wear(on('marca', 'Marca Inventada'));
    expect(await damage(seq(15, 3))).toHaveLength(1);
  });

  it('adds nothing to a spell attack written as a row, nor on a miss', async () => {
    await wear(on('favor', 'Favor Inventado'));
    expect(ok(await act('attack:1', seq(15, 6), { targetTokenId: 'near' })).card.targets[0].damage).toHaveLength(1);
    expect(await damage(seq(2))).toBeUndefined();
  });
});

describe('a spell that marks one creature', () => {
  const ticked = { riders: [{ featureId: MARK }] };

  it('is offered on weapon attacks while the caster concentrates on it, and adds when ticked', async () => {
    await wear(on('marca', 'Marca Inventada'));
    const { options } = (await listActions(campaignId, p1, mapId, 'hero')) as any;
    const riders = (id: string) => options.find((o: any) => o.id === id).riders;
    expect(riders('attack:0')).toEqual([{ featureId: MARK, name: 'Marca Inventada' }]);
    expect(riders('attack:1')).toBeUndefined();
    expect(await damage(seq(15, 3))).toHaveLength(1);
    // With no type of its own it deals the weapon's.
    expect(await damage(seq(15, 3, 6), ticked)).toMatchObject([{ total: 5 }, { total: 6, type: 'contundente', label: 'Marca Inventada' }]);
  });

  it('cannot be named without the concentration', async () => {
    await wear();
    expect((await swing(seq(), ticked)).ok).toBe(false);
  });
});

describe('a mark that counts spell attacks too', () => {
  const ticked = { riders: [{ featureId: CURSE }] };
  const id = (slug: string) => `spell:${BOOK}/${slug}`;
  const ref = (slug: string) => ({ bookId: BOOK, slug });
  const caster = async (over: Record<string, unknown> = {}) => {
    const { spellcasting } = sheetWith();
    const plain = (slug: string, name: string) => ({ ...known(slug, name), concentration: slug === 'elo' });
    await wear({
      spellcasting: {
        ...spellcasting,
        cantripRefs: [{ name: 'Raios Inventados', compendiumRef: ref('raios') }, { name: 'Chama Inventada', compendiumRef: ref('chama') }],
        spells: [...spellcasting.spells, plain('raio', 'Raio Inventado'), plain('dardos', 'Dardos Inventados'), plain('elo', 'Elo Inventado')],
      },
      ...on('praga', 'Praga Inventada'), ...over,
    });
  };
  const ridersOf = async () => {
    const { options } = (await listActions(campaignId, p1, mapId, 'hero')) as any;
    return Object.fromEntries(options.filter((o: any) => o.riders).map((o: any) => [o.id, o.riders]));
  };
  const curse = [{ featureId: CURSE, name: 'Praga Inventada' }];
  const hpOf = async (tokenId: string) => ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).find((t) => t.id === tokenId).hp.current;
  const part = { total: 6, type: 'necrótico', label: 'Praga Inventada' };

  it('is offered on every attack roll, and on nothing that asks a save, never misses or takes its concentration', async () => {
    await caster();
    expect(await ridersOf()).toEqual({ 'attack:0': curse, 'attack:1': curse, [id('raios')]: curse, [id('raio')]: curse });
    for (const [slug, targets] of [['chama', ['near']], ['dardos', ['near', 'near']], ['elo', ['near']]] as const) {
      expect(await act(id(slug), seq(), { targetTokenIds: [...targets], replaceConcentration: true, ...ticked })).toEqual({ ok: false, error: 'This action cannot be resolved' });
    }
    // The weapon-only one stays on the weapon.
    await caster(on('marca', 'Marca Inventada'));
    expect(Object.keys(await ridersOf())).toEqual(['attack:0']);
  });

  it('adds to a spell of one attack, doubled by a critical, and not on a miss', async () => {
    await caster();
    const shoot = async (rng: Rng) => ok(await act(id('raio'), rng, { targetTokenId: 'near', ...ticked })).card;
    expect((await shoot(seq(15, 3, 4, 6))).targets[0].damage).toMatchObject([{ total: 7, type: 'frio' }, part]);
    expect((await shoot(seq(20, 1, 1, 1, 1, 2, 3))).targets[0].damage).toMatchObject([{ total: 4 }, { total: 5 }]);
    expect(await shoot(seq(2))).toMatchObject({ ridersUnused: ['Praga Inventada'] });
  });

  it('adds once for each ray that hits, and the undo gives it all back', async () => {
    await caster();
    const before = await hpOf('near');
    const out = ok(await act(id('raios'), seq(15, 3, 6, 16, 4, 5), { targetTokenIds: ['near', 'near'], ...ticked }));
    expect(out.card.targets[0].damage).toMatchObject([{ total: 3, type: 'energia' }, part, { total: 4 }, { ...part, total: 5 }]);
    expect(await hpOf('near')).toBe(before - 18);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await hpOf('near')).toBe(before);
    expect(((await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any).concentratingOn.name).toBe('Praga Inventada');
    const half = ok(await act(id('raios'), seq(2, 16, 4, 5), { targetTokenIds: ['near', 'near'], ...ticked })).card;
    expect(half.targets[0].damage).toHaveLength(2);
    expect(half).not.toHaveProperty('ridersUnused');
    expect(ok(await act(id('raios'), seq(2, 2), { targetTokenIds: ['near', 'near'], ...ticked })).card.ridersUnused).toEqual(['Praga Inventada']);
  });

  it('of rays at several creatures, adds to the one chosen first alone', async () => {
    await caster();
    const card = ok(await act(id('raios'), seq(15, 3, 6, 16, 4), { targetTokenIds: ['near', 'other'], ...ticked })).card;
    expect(card.targets.map((t) => t.damage?.length)).toEqual([2, 1]);
    // The first chosen missed: nothing goes to the other.
    const missed = ok(await act(id('raios'), seq(2, 16, 4), { targetTokenIds: ['near', 'other'], ...ticked })).card;
    expect(missed.targets[1].damage).toHaveLength(1);
    expect(missed.ridersUnused).toEqual(['Praga Inventada']);
  });

  it('rides on the attack of a spell cast from an item', async () => {
    const effect = { id: 'g', when: { on: 'always' }, if: [], limit: { kind: 'always' }, do: { do: 'grantSpell', spell: { ...ref('raio'), name: 'Raio Inventado' }, dc: 15, attackBonus: 7, chargeCost: 1 } };
    const item = await prisma.campaignItem.create({ data: { campaignId, createdById: userIds[0], name: 'Varinha', kind: 'staff', rarity: 'common', effects: [effect] } as any });
    await caster({ inventory: [{ id: 'wand', name: 'Varinha', quantity: 1, slot: 'main', equipped: true, campaignItemId: item.id }] });
    expect((await ridersOf())['item-spell:wand:g']).toEqual(curse);
    expect(ok(await act('item-spell:wand:g', seq(15, 3, 4, 6), { targetTokenId: 'near', ...ticked })).card.targets[0].damage).toMatchObject([{ total: 7 }, part]);
  });

  it('ends with the concentration, broken by damage', async () => {
    await caster();
    const hit = ok(await resolveAction(campaignId, gm, { mapId, actorTokenId: 'near', actionId: 'npc:actions:0', targetTokenId: 'hero', mode: 'normal' }, seq(15, 4)));
    expect(ok(await rollConcentration(campaignId, p1, hit.messageId, 'hero', seq(1))).kept).toBe(false);
    expect(await ridersOf()).toEqual({});
    expect(await act(id('raios'), seq(), { targetTokenIds: ['near', 'near'], ...ticked })).toMatchObject({ ok: false });
  });
});

describe('the card of a cast', () => {
  it('says which dice the table still rolls apart, and how a mark is used', async () => {
    await wear();
    const text = async (slug: string) => ok(await act(`spell:${BOOK}/${slug}`, seq(), { replaceConcentration: true })).card.extraText;
    expect(await text('favor')).toBe('Texto inventado.');
    expect(await text('marca')).toContain('Ao atacar com arma a criatura marcada, marque Marca Inventada para somar 1d6.');
    expect(await text('praga')).toMatch(/Ao atacar a criatura marcada, com arma ou magia, marque Praga Inventada para somar 1d6\..*escolha primeiro a criatura marcada/);
    await wear();
    expect(await text('espinhos')).toContain('2d4 perfurante');
    expect(await text('espinhos')).toContain('à parte');
  });
});
