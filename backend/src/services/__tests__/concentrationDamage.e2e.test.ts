/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Spells that add damage to the caster's weapon hits while it concentrates on
 * them: by themselves (Divine Favor's kind), or ticked on the attack for the
 * one creature the spell marked (Hunter's Mark's kind). The spells are invented
 * ones under a book of this file's own. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listActions, resolveAction, type ActionRequest } from '../actionResolver';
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
      spells: [known('favor', 'Favor Inventado'), known('marca', 'Marca Inventada'), known('espinhos', 'Espinhos Inventados')],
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

const wear = async (over: Record<string, unknown> = {}) => { await prisma.character.update({ where: { id: heroId }, data: { data: sheetWith(over) } }); };
const act = (actionId: string, rng: Rng, over: Partial<ActionRequest> = {}) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId, mode: 'normal', ...over }, rng);
const swing = (rng: Rng, over: Partial<ActionRequest> = {}) => act('attack:0', rng, { targetTokenId: 'near', ...over });
const damage = async (rng: Rng, over: Partial<ActionRequest> = {}) => ok(await swing(rng, over)).card.targets[0].damage;

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Conc damage ${n}` })));
  userIds = users.map((u) => u.id);
  p1 = { role: 'PLAYER', userId: userIds[1] };
  campaignId = (await createTestCampaign(userIds[0], { name: 'Conc damage', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: userIds[0], campaignId, role: 'GM', characterIds: [] }, { userId: userIds[1], campaignId, role: 'PLAYER', characterIds: [] }],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Conc damage book', gameSystem: 'FIFTH_EDITION' } });
  const spell = (slug: string, name: string, range: string, mechanics: object) =>
    ({ bookId: BOOK, type: 'spell', slug, name, search: slug, text: 'Texto inventado.', data: { level: 1, range, concentration: true, mechanics } });
  await prisma.compendiumEntry.createMany({
    data: [
      spell('favor', 'Favor Inventado', 'Pessoal', { damage: [{ dice: '1d4', type: 'radiante' }], weaponHit: { dice: '1d4', type: 'radiante' } }),
      spell('marca', 'Marca Inventada', '27 metros', { damage: [], weaponHit: { dice: '1d6', marked: true } }),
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
        token({ id: 'near', name: 'Fera', position: { x: 11, y: 10 }, type: 'npc', hp: { current: 90, max: 90, temp: 0 }, statBlock: { ac: 13, hpMax: 90 } }),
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

describe('the card of a cast', () => {
  it('says which dice the table still rolls apart, and how a mark is used', async () => {
    await wear();
    const text = async (slug: string) => ok(await act(`spell:${BOOK}/${slug}`, seq(), { replaceConcentration: true })).card.extraText;
    expect(await text('favor')).toBe('Texto inventado.');
    expect(await text('marca')).toContain('marque Marca Inventada');
    expect(await text('espinhos')).toContain('2d4 perfurante');
    expect(await text('espinhos')).toContain('à parte');
  });
});
