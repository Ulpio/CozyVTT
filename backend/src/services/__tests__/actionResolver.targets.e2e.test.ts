/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * What an action does to the creature it lands on, and what taking it back
 * returns, against the database: spells of range "Pessoal" that attack or
 * test someone else, attacks that deal no damage, and the concentration an
 * action ends. The compendium entries
 * are invented minimal ones (mechanics only, no book text), seeded under a
 * book of this file's own. Requires PostgreSQL at DATABASE_URL.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { resolveAction, rollConcentration, undoAction, undoTarget, type ActionRequest } from '../actionResolver';
import { rollPendingSave } from '../actionResolver/saves';
import { spellcastingModifier } from '../../rules/actions/catalogue';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';

const SHEETS = resolve(__dirname, '../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets');
const BOOK = `r1-tgt-${randomUUID().slice(0, 8)}`;

/** Rolls these numbers in order, whatever the die; throws when asked for more. */
function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('ran out of seeded rolls');
    return values[i++];
  };
}

/** The spells the wizard knows, by slug: level, range and mechanics, all invented. */
const SPELLS: Record<string, { level: number; range: string; concentration?: boolean; text?: string; higherLevels?: string; mechanics: Record<string, unknown> }> = {
  'lamina-inventada': { level: 1, range: 'Pessoal', mechanics: { attack: 'melee', damage: [{ dice: '2d6', type: 'fogo' }] } },
  'lamina-longa': { level: 1, range: 'Pessoal (3 metros)', mechanics: { attack: 'melee', damage: [{ dice: '2d6', type: 'fogo' }] } },
  'chama-inventada': { level: 0, range: 'Pessoal', mechanics: { attack: 'ranged', damage: [{ dice: '1d8', type: 'fogo' }] } },
  'chama-longa': { level: 0, range: 'Pessoal', text: 'A chama ilumina 30 metros. Ela pode ser jogada numa criatura a até 3 metros de você.', mechanics: { attack: 'ranged', damage: [{ dice: '1d8', type: 'fogo' }] } },
  'olhar-inventado': { level: 1, range: 'Pessoal', text: 'Uma criatura, à sua escolha, a até de 3 metros de você, faz o teste.', mechanics: { save: 'wis', damage: [] } },
  'bolha-dupla': { level: 0, range: '18 metros', mechanics: { save: 'dex', damage: [{ dice: '1d6', type: 'ácido' }], targets: 2, targetsWithinFeet: 5 } },
  'bolha-escrita': { level: 0, range: '18 metros', text: 'Escolha duas criaturas que estejam a 1,5 metro uma da outra.', mechanics: { save: 'dex', damage: [{ dice: '1d6', type: 'ácido' }], targets: 2 } },
  'golpe-inventado': { level: 1, range: 'Pessoal', mechanics: { save: 'str', damage: [{ dice: '2d6', type: 'trovejante' }] } },
  'dreno-inventado': { level: 1, range: 'Pessoal', mechanics: { attack: 'melee', damage: [{ dice: '3d6', type: 'necrótico' }], selfHeal: 'half-damage' } },
  'dreno-duplo': { level: 1, range: '9 metros', mechanics: { attack: 'melee', damage: [{ dice: '1d6', type: 'necrótico' }], selfHeal: 'half-damage', targets: 2 } },
  'cura-propria': { level: 1, range: 'Pessoal', mechanics: { healing: '1d8', damage: [] } },
  // Level 2, to be cast with higher slots: a die per slot, a die per two slots with the caster's modifier, and damage a save does not reduce.
  'arma-inventada': { level: 2, range: '18 metros', mechanics: { attack: 'melee', damage: [{ dice: '1d8', type: 'energia' }, { dice: '1d4', type: 'fogo' }], damageAddsModifier: true, scaling: { perSlot: '1d8', perSlotEvery: 2 } } },
  'cura-lenta': { level: 2, range: 'Toque', mechanics: { healing: '1d8', damage: [], scaling: { perSlot: '1d8', perSlotEvery: 2 } } },
  'brasa-inventada': { level: 2, range: '18 metros', mechanics: { save: 'con', damage: [{ dice: '2d8', type: 'fogo' }], fullOnSave: true, scaling: { perSlot: '1d8' } } },
  'teia-inventada': { level: 1, range: '18 metros', concentration: true, mechanics: { castOnly: 'invented' } },
  'nevoa-inventada': { level: 1, range: '18 metros', concentration: true, mechanics: { castOnly: 'invented' } },
  'raio-fraco': { level: 1, range: '18 metros', mechanics: { attack: 'ranged', damage: [] } },
  'raio-ilegivel': { level: 1, range: '18 metros', mechanics: { attack: 'ranged', damage: [{ dice: 'muito', type: 'fogo' }] } },
};

function wizard(): any {
  const s = JSON.parse(readFileSync(resolve(SHEETS, 'mago.json'), 'utf8').replace(/"book-test"/g, JSON.stringify(BOOK)));
  s.level = 5;
  s.proficiencyBonus = 3;
  s.hp = { ...s.hp, maximum: 40, current: 20 };
  s.spellcasting.slots['1'] = { total: 4, expended: 0 };
  s.spellcasting.cantrips = [];
  s.spellcasting.cantripRefs = [];
  s.spellcasting.spells = Object.entries(SPELLS).map(([slug, d]) => (
    { level: d.level, name: slug, prepared: true, ritual: false, concentration: d.concentration === true, compendiumRef: { bookId: BOOK, slug } }));
  s.attacks = [
    { name: 'Rede', attackBonus: 4, damageRoll: '', damageType: '', range: 15, properties: ['arremesso'] },
    { name: 'Ilegível', attackBonus: 4, damageRoll: 'muito', damageType: '' },
  ];
  return s;
}

const statBlock = {
  ac: 12,
  hpMax: 60,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  actions: [{ name: 'Garra', description: 'Ataque Corpo-a-Corpo com Arma: +5 para atingir, alcance 1,5 m, um alvo. Acerto: 20 (5d6 + 3) de dano cortante.' }],
};
const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});
const beast = (id: string, col: number, over: Record<string, unknown> = {}) =>
  token({ id, name: `Fera ${id}`, position: { x: col, y: 10 }, type: 'npc', hp: { current: 60, max: 60, temp: 0 }, statBlock, ...over });

let gmId: string;
let p1Id: string;
let campaignId: string;
let mapId: string;
let heroId: string;
let gm: Viewer;
let p1: Viewer;

async function mapToken(id: string): Promise<any> {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  return (map.tokens as any[]).find((t) => t.id === id);
}
async function hero(): Promise<any> {
  return (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data;
}
const cast = (slug: string, targetTokenId: string | undefined, rng: Rng = seq(), over: Partial<ActionRequest> = {}) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: `spell:${BOOK}/${slug}`, targetTokenId, mode: 'normal', ...over }, rng);

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `R1 targets ${n}` })));
  [gmId, p1Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  campaignId = (await createTestCampaign(gmId, { name: 'R1 targets', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'R1 targets book', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.createMany({
    data: Object.entries(SPELLS).map(([slug, d]) => ({ bookId: BOOK, type: 'spell', slug, name: slug, search: slug, text: d.text ?? '', data: { concentration: false, ...d } as object })),
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  heroId = (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Heroína', data: wizard() } })).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50,
      feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  await prisma.map.update({
    where: { id: mapId },
    data: {
      tokens: [
        token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }),
        beast('near', 11), beast('ten', 12), beast('far', 15),
      ],
    },
  });
  await prisma.character.update({ where: { id: heroId }, data: { data: wizard() } });
  await prisma.message.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  await prisma.message.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id]);
  await prisma.$disconnect();
});

describe('a spell of range "Pessoal" that attacks or tests someone', () => {
  it('attacks another creature in melee within 5 feet, never the caster', async () => {
    expect(await cast('lamina-inventada', 'hero')).toEqual({ ok: false, error: 'Invalid target' });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: [
      token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }),
      token({ id: 'twin', name: 'Heroína', position: { x: 11, y: 11 }, characterId: heroId, controlledBy: p1Id, type: 'player' }),
      beast('near', 11), beast('ten', 12), beast('far', 15),
    ] } });
    expect(await cast('lamina-inventada', 'twin')).toEqual({ ok: false, error: 'Invalid target' });
    expect(await cast('golpe-inventado', 'twin')).toEqual({ ok: false, error: 'Invalid target' });
    expect(await cast('dreno-inventado', 'twin')).toEqual({ ok: false, error: 'Invalid target' });
    expect(await cast('lamina-inventada', undefined)).toEqual({ ok: false, error: 'Invalid target' });
    expect(await cast('lamina-inventada', 'ten')).toEqual({ ok: false, error: 'Out of range' });
    expect((await hero()).spellcasting.slots['1'].expended).toBe(0);
    const out = ok(await cast('lamina-inventada', 'near', seq(15, 3, 4)));
    expect(out.card.targets).toMatchObject([{ tokenId: 'near', attack: { hit: true }, hpAfter: 53 }]);
    expect((await mapToken('near')).hp.current).toBe(53);
    expect((await hero()).hp.current).toBe(20);
  });

  it('reaches as far as its range text says', async () => {
    ok(await cast('lamina-longa', 'ten', seq(15, 3, 4)));
    expect(await cast('lamina-longa', 'far')).toEqual({ ok: false, error: 'Out of range' });
  });

  it('attacks at range with no distance refused, the book giving none', async () => {
    expect(await cast('chama-inventada', 'hero')).toEqual({ ok: false, error: 'Invalid target' });
    const out = ok(await cast('chama-inventada', 'far', seq(15, 5)));
    expect(out.card.targets).toMatchObject([{ tokenId: 'far', hpAfter: 55 }]);
  });

  it('throws as far as its text says when the range line gives no distance', async () => {
    ok(await cast('chama-longa', 'ten', seq(15, 5)));
    expect(await cast('chama-longa', 'far')).toEqual({ ok: false, error: 'Out of range' });
    ok(await cast('olhar-inventado', 'ten', seq(15)));
    expect(await cast('olhar-inventado', 'far')).toEqual({ ok: false, error: 'Out of range' });
  });

  it('forces the save on another creature, never on the caster', async () => {
    expect(await cast('golpe-inventado', 'hero')).toEqual({ ok: false, error: 'Invalid target' });
    const out = ok(await cast('golpe-inventado', 'far', seq(3, 4, 2)));
    expect(out.card.targets).toMatchObject([{ tokenId: 'far', save: { status: 'rolled', success: false }, hpAfter: 53 }]);
  });

  it('still heals the caster with a self heal, and drains someone within touch', async () => {
    expect(await cast('cura-propria', 'near')).toEqual({ ok: false, error: 'Invalid target' });
    ok(await cast('cura-propria', undefined, seq(5)));
    expect((await hero()).hp.current).toBe(25);
    expect(await cast('dreno-inventado', 'ten')).toEqual({ ok: false, error: 'Out of range' });
    expect(await cast('dreno-inventado', 'hero')).toEqual({ ok: false, error: 'Invalid target' });
    ok(await cast('dreno-inventado', 'near', seq(15, 4, 4, 4)));
    expect((await hero()).hp.current).toBe(31);
  });
});

describe('a spell whose targets stand close to each other', () => {
  const APART = 'Os alvos estão longe demais um do outro.';

  it.each(['bolha-dupla', 'bolha-escrita'])('refuses two targets too far apart and takes two side by side or one alone (%s)', async (slug) => {
    expect(await cast(slug, undefined, seq(), { targetTokenIds: ['near', 'far'] })).toEqual({ ok: false, error: APART });
    expect(await prisma.message.count({ where: { campaignId } })).toBe(0);
    expect(ok(await cast(slug, undefined, seq(4, 3, 3), { targetTokenIds: ['near', 'ten'] })).card.targets).toHaveLength(2);
    ok(await cast(slug, undefined, seq(4, 3), { targetTokenIds: ['far'] }));
  });
});

describe('an attack with no damage', () => {
  it('rolls to hit and deals nothing, on a hit and on a miss', async () => {
    const hit = ok(await cast('raio-fraco', 'far', seq(15)));
    expect(hit.card.targets[0]).toMatchObject({ attack: { hit: true, natural: 15 }, hpBefore: 60, hpAfter: 60 });
    expect(hit.card.targets[0].damage).toBeUndefined();
    expect(hit.card.undo.hp).toEqual([]);
    const seen: any = projectActionCard(hit.card, p1);
    expect(seen.targets[0].attack).toMatchObject({ hit: true });
    expect(seen.targets[0]).not.toHaveProperty('ac');
    expect(seen.targets[0]).not.toHaveProperty('hitChance');
    expect(ok(await cast('raio-fraco', 'far', seq(1))).card.targets[0].attack).toMatchObject({ hit: false });
    expect((await hero()).spellcasting.slots['1'].expended).toBe(2);
  });

  it('is rolled for a sheet attack that lists none (a net)', async () => {
    const out = ok(await resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal' }, seq(15)));
    expect(out.card.targets[0]).toMatchObject({ attack: { hit: true }, hpAfter: 60 });
    const thrown = ok(await resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'attack:0:thrown', targetTokenId: 'ten', mode: 'normal' }, seq(15)));
    expect(thrown.card.targets[0]).toMatchObject({ attack: { hit: true }, hpAfter: 60 });
  });

  it('is still refused when the damage written cannot be read', async () => {
    const refused = { ok: false, error: 'This action cannot be resolved' };
    expect(await cast('raio-ilegivel', 'far')).toEqual(refused);
    expect(await resolveAction(campaignId, p1, { mapId, actorTokenId: 'hero', actionId: 'attack:1', targetTokenId: 'near', mode: 'normal' }, seq())).toEqual(refused);
  });
});

describe('the numbers a spell adds', () => {
  beforeEach(async () => {
    const s = wizard();
    for (const level of ['2', '3', '4', '5', '6']) s.spellcasting.slots[level] = { total: 4, expended: 0 };
    await prisma.character.update({ where: { id: heroId }, data: { data: s } });
  });
  const totals = (card: any) => card.targets[0].damage.map((d: any) => d.total);

  it('adds the casting modifier once, to the first damage part, critical or not', async () => {
    const modifier = spellcastingModifier(await hero());
    expect(modifier).toBeGreaterThan(0);
    expect(totals(ok(await cast('arma-inventada', 'near', seq(15, 5, 2))).card)).toEqual([5 + modifier, 2]);
    expect(totals(ok(await cast('arma-inventada', 'near', seq(20, 5, 6, 2, 3))).card)).toEqual([11 + modifier, 5]);
  });

  it('takes a negative casting modifier off', async () => {
    const s = await hero();
    s.stats.intelligence = { ...s.stats.intelligence, score: 8, modifier: -1 };
    await prisma.character.update({ where: { id: heroId }, data: { data: s } });
    expect(spellcastingModifier(await hero())).toBe(-1);
    expect(totals(ok(await cast('arma-inventada', 'near', seq(15, 5, 2))).card)).toEqual([4, 2]);
  });

  it.each([[2, 1], [3, 1], [4, 2], [5, 2], [6, 3]])('grows once per two whole slot levels: slot %i rolls %i dice', async (slotLevel, dice) => {
    const modifier = spellcastingModifier(await hero());
    const attack = ok(await cast('arma-inventada', 'near', seq(15, ...Array(dice).fill(3), 1), { slotLevel }));
    expect(totals(attack.card)).toEqual([3 * dice + modifier, 1]);
    const heal = ok(await cast('cura-lenta', 'near', seq(...Array(dice).fill(3)), { slotLevel }));
    expect(heal.card.targets[0].healing).toBe(3 * dice);
  });

  it('deals the whole damage on a save that only decides the effect, and still rolls it', async () => {
    const saved = ok(await cast('brasa-inventada', 'near', seq(4, 5, 6, 19), { slotLevel: 3 }));
    expect(saved.card.save).toMatchObject({ halfOnSave: false, fullOnSave: true });
    expect(saved.card.targets[0]).toMatchObject({ save: { status: 'rolled', success: true }, hpAfter: 45 });
    expect(projectActionCard(saved.card, p1).save).toMatchObject({ fullOnSave: true });
    const failed = ok(await cast('brasa-inventada', 'ten', seq(4, 5, 1)));
    expect(failed.card.targets[0]).toMatchObject({ save: { success: false }, hpAfter: 51 });
  });

  it('deals the whole damage when a player rolls that save later', async () => {
    const out = ok(await cast('brasa-inventada', 'hero', seq(4, 5)));
    expect((await hero()).hp.current).toBe(20);
    const rolled = ok(await rollPendingSave(campaignId, p1, { messageId: out.messageId, targetTokenId: 'hero', mode: 'normal' }, seq(20)));
    expect(rolled.card.targets[0]).toMatchObject({ save: { success: true }, hpAfter: 11 });
    expect((await hero()).hp.current).toBe(11);
  });

  it('says nothing about it on the card of any other save', async () => {
    expect(ok(await cast('golpe-inventado', 'near', seq(3, 4, 2))).card.save).not.toHaveProperty('fullOnSave');
  });
});

describe('concentration ended by an action', () => {
  const WEB = { name: 'Teia inventada' };
  /** The beast's claw, 5d6 + 3 of ones (8) or more, on the heroine. */
  const claw = (...rolls: number[]) => resolveAction(campaignId, gm, { mapId, actorTokenId: 'near', actionId: 'npc:actions:0', targetTokenId: 'hero', mode: 'normal' }, seq(19, ...rolls));
  const toZero = () => claw(4, 4, 4, 4, 4);
  const hurt = () => claw(1, 1, 1, 1, 1);
  async function setHero(change: (s: any) => void) {
    const s = await hero();
    change(s);
    await prisma.character.update({ where: { id: heroId }, data: { data: s } });
  }
  async function setToken(id: string, change: (t: any) => void) {
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    const tokens = map.tokens as any[];
    change(tokens.find((t) => t.id === id));
    await prisma.map.update({ where: { id: mapId }, data: { tokens } });
  }

  beforeEach(async () => {
    await setHero((s) => { s.concentratingOn = WEB; });
    await setToken('hero', (t) => { t.conditions = ['Blessed', 'Concentrating']; });
  });

  it('ends at 0 hit points at once, with no save to roll, and the undo brings it back', async () => {
    const out = ok(await toZero());
    expect((await hero()).hp.current).toBe(0);
    expect((await hero()).concentratingOn).toBeNull();
    expect((await mapToken('hero')).conditions).toEqual(['Blessed']);
    expect(out.card.targets[0].concentrationCheckDc).toBeUndefined();
    expect(await rollConcentration(campaignId, p1, out.messageId, 'hero', seq())).toEqual({ ok: false, error: 'Invalid target' });

    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect(await hero()).toMatchObject({ hp: { current: 20 }, concentratingOn: WEB });
    expect((await mapToken('hero')).conditions.sort()).toEqual(['Blessed', 'Concentrating']);
  });

  it('comes back when the damage behind a failed save is undone', async () => {
    await setToken('hero', (t) => { t.conditions = []; });
    const out = ok(await hurt());
    ok(await rollConcentration(campaignId, p1, out.messageId, 'hero', seq(1)));
    expect((await hero()).concentratingOn).toBeNull();
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await hero()).toMatchObject({ hp: { current: 20 }, concentratingOn: WEB });
    expect((await mapToken('hero')).conditions).toEqual([]);
  });

  it('takes the mark off the token on a failed save, and puts it back', async () => {
    const out = ok(await hurt());
    expect(out.card.targets[0].concentrationCheckDc).toBe(10);
    expect(ok(await rollConcentration(campaignId, p1, out.messageId, 'hero', seq(1))).kept).toBe(false);
    expect((await hero()).concentratingOn).toBeNull();
    expect((await mapToken('hero')).conditions).toEqual(['Blessed']);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await hero()).concentratingOn).toEqual(WEB);
    expect((await mapToken('hero')).conditions.sort()).toEqual(['Blessed', 'Concentrating']);
  });

  it('comes back when only that target is undone, once', async () => {
    const out = ok(await toZero());
    ok(await undoTarget(campaignId, gm, { messageId: out.messageId, targetTokenId: 'hero' }));
    expect((await hero()).concentratingOn).toEqual(WEB);
    await setHero((s) => { s.concentratingOn = null; });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await hero()).concentratingOn).toBeNull();
  });

  it.each([['0 hit points', toZero, false], ['a failed save', hurt, true]])('leaves a concentration started since: broken by %s', async (_name, hit, roll) => {
    const out = ok(await hit());
    if (roll) ok(await rollConcentration(campaignId, p1, out.messageId, 'hero', seq(1)));
    await setHero((s) => { s.concentratingOn = { name: 'Outra' }; });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await hero()).concentratingOn).toEqual({ name: 'Outra' });
  });

  it('does not come back to someone another hit has left at 0', async () => {
    const first = ok(await hurt());
    ok(await rollConcentration(campaignId, p1, first.messageId, 'hero', seq(1)));
    ok(await toZero());
    expect(ok(await undoAction(campaignId, gm, first.messageId)).partial).toBe(true);
    expect((await hero()).concentratingOn).toBeNull();
  });

  describe('taken up by a cast that is undone', () => {
    const web = () => cast('teia-inventada', undefined, seq(), { replaceConcentration: true });
    const undo = async (out: { messageId: string }) => ok(await undoAction(campaignId, gm, out.messageId));
    const on = async () => (await hero()).concentratingOn?.name ?? null;
    beforeEach(async () => {
      await setHero((s) => { s.concentratingOn = null; });
    });

    it('does not come back with the damage undone after its cast', async () => {
      const spell = ok(await web());
      await setToken('hero', (t) => { t.conditions = ['Concentrating']; });
      const hit = ok(await toZero());
      await undo(spell);
      await undo(hit);
      expect(await hero()).toMatchObject({ hp: { current: 20 }, concentratingOn: null });
      expect((await mapToken('hero')).conditions).toEqual([]);
    });

    it('does not come back when the one target is undone, nor after a failed save', async () => {
      const spell = ok(await web());
      const hit = ok(await hurt());
      ok(await rollConcentration(campaignId, p1, hit.messageId, 'hero', seq(1)));
      await undo(spell);
      ok(await undoTarget(campaignId, gm, { messageId: hit.messageId, targetTokenId: 'hero' }));
      expect(await on()).toBeNull();
    });

    it('gives back the spell the undone cast had replaced', async () => {
      ok(await cast('nevoa-inventada', undefined, seq(), { replaceConcentration: true }));
      const spell = ok(await web());
      const hit = ok(await toZero());
      await undo(spell);
      await undo(hit);
      expect(await on()).toBe('nevoa-inventada');
    });

    it('comes back when the undone cast was a later one of the same spell', async () => {
      ok(await web());
      const hit = ok(await toZero());
      await setHero((s) => { s.hp.current = 5; });
      const later = ok(await web());
      await undo(later);
      await setHero((s) => { s.hp.current = 0; });
      await undo(hit);
      expect(await on()).toBe('teia-inventada');
    });

    it('does not come back with a later cast undone after it', async () => {
      const spell = ok(await web());
      const fog = ok(await cast('nevoa-inventada', undefined, seq(), { replaceConcentration: true }));
      await undo(spell);
      await undo(fog);
      expect(await on()).toBeNull();
    });
  });

  it('ends when undoing a heal leaves it at 0 hit points', async () => {
    await setHero((s) => { s.hp.current = 0; s.concentratingOn = null; });
    const heal = ok(await cast('cura-propria', undefined, seq(5)));
    await setHero((s) => { s.concentratingOn = WEB; });
    expect(ok(await undoAction(campaignId, gm, heal.messageId)).partial).toBe(false);
    expect(await hero()).toMatchObject({ hp: { current: 0 }, concentratingOn: null });
    expect((await mapToken('hero')).conditions).toEqual(['Blessed']);
  });

  it('ends when undoing the heal of a creature with no sheet leaves it at 0', async () => {
    await setToken('near', (t) => { t.hp.current = 0; });
    const heal = ok(await cast('cura-lenta', 'near', seq(5), { slotLevel: 2 }));
    await setToken('near', (t) => { t.conditions = ['Concentrating']; });
    ok(await undoAction(campaignId, gm, heal.messageId));
    expect(await mapToken('near')).toMatchObject({ hp: { current: 0 }, conditions: [] });
  });

  it('keeps a check open while nothing is held, and counts it once the later damage is undone', async () => {
    const first = ok(await hurt());
    const second = ok(await toZero());
    expect(await rollConcentration(campaignId, p1, first.messageId, 'hero', seq())).toEqual({ ok: false, error: 'Não há concentração para manter agora.' });
    ok(await undoAction(campaignId, gm, second.messageId));
    expect((await hero()).concentratingOn).toEqual(WEB);
    expect(ok(await rollConcentration(campaignId, p1, first.messageId, 'hero', seq(1))).kept).toBe(false);
    expect((await hero()).concentratingOn).toBeNull();
  });

  describe('with a token on another map of the campaign', () => {
    let otherId: string;
    const elsewhere = async () => ((await prisma.map.findUniqueOrThrow({ where: { id: otherId } })).tokens as any[]).map((t) => t.conditions);
    beforeEach(async () => {
      otherId = (await prisma.map.create({
        data: {
          campaignId, name: 'Outro', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [],
          tokens: [
            token({ id: 'away', name: 'Heroína', position: { x: 1, y: 1 }, characterId: heroId, type: 'player', conditions: ['Concentrating', 'Prone'] }),
            token({ id: 'unmarked', name: 'Heroína', position: { x: 2, y: 1 }, characterId: heroId, type: 'player' }),
            token({ id: 'other', name: 'Outra', position: { x: 3, y: 1 }, type: 'npc', conditions: ['Concentrating'] }),
          ],
        },
      })).id;
    });
    afterEach(async () => { await prisma.map.delete({ where: { id: otherId } }); });

    it('takes its mark off at 0 hit points, and the undo puts back just that one', async () => {
      const out = ok(await toZero());
      expect(await elsewhere()).toEqual([['Prone'], [], ['Concentrating']]);
      ok(await undoAction(campaignId, gm, out.messageId));
      expect((await elsewhere()).map((c) => c.sort())).toEqual([['Concentrating', 'Prone'], [], ['Concentrating']]);
    });

    it('takes its mark off on a failed save, and the undo of the target puts it back', async () => {
      const out = ok(await hurt());
      ok(await rollConcentration(campaignId, p1, out.messageId, 'hero', seq(1)));
      expect(await elsewhere()).toEqual([['Prone'], [], ['Concentrating']]);
      ok(await undoTarget(campaignId, gm, { messageId: out.messageId, targetTokenId: 'hero' }));
      expect((await elsewhere()).map((c) => c.sort())).toEqual([['Concentrating', 'Prone'], [], ['Concentrating']]);
    });

    it('takes its mark off when undoing a heal leaves the character at 0', async () => {
      await setHero((s) => { s.hp.current = 0; });
      const heal = ok(await cast('cura-propria', undefined, seq(5)));
      ok(await undoAction(campaignId, gm, heal.messageId));
      expect(await elsewhere()).toEqual([['Prone'], [], ['Concentrating']]);
    });
  });

  it('takes the mark off a creature with no sheet, and puts it back', async () => {
    await setToken('near', (t) => { t.hp.current = 3; t.conditions = ['Concentrating']; });
    const out = ok(await cast('lamina-inventada', 'near', seq(15, 3, 4)));
    expect((await mapToken('near')).conditions).toEqual([]);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await mapToken('near')).toMatchObject({ hp: { current: 3 }, conditions: ['Concentrating'] });
  });
});

describe('undoing the one target of a draining touch', () => {
  const undoNear = (messageId: string) => undoTarget(campaignId, gm, { messageId, targetTokenId: 'near' });
  const setHp = async (current: number) => {
    const s = await hero();
    s.hp.current = current;
    await prisma.character.update({ where: { id: heroId }, data: { data: s } });
  };

  it('takes back what the damage healed, once', async () => {
    const out = ok(await cast('dreno-inventado', 'near', seq(15, 4, 4, 5)));
    expect((await hero()).hp.current).toBe(26);
    expect(ok(await undoNear(out.messageId)).partial).toBe(false);
    expect((await mapToken('near')).hp.current).toBe(60);
    expect((await hero()).hp.current).toBe(20);
    // The rest of the card then has nothing more to take back.
    await setHp(15);
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect((await hero()).hp.current).toBe(15);
  });

  it('takes back only what was gained when the healing met the maximum', async () => {
    await setHp(37);
    const out = ok(await cast('dreno-inventado', 'near', seq(15, 4, 4, 5)));
    expect((await hero()).hp.current).toBe(40);
    ok(await undoNear(out.messageId));
    expect((await hero()).hp.current).toBe(37);
  });

  it('leaves hit points the caster has changed since, and says it was partial', async () => {
    const out = ok(await cast('dreno-inventado', 'near', seq(15, 4, 4, 5)));
    await setHp(10);
    expect(ok(await undoNear(out.messageId))).toMatchObject({ partial: true, card: { undoPartial: true } });
    expect((await hero()).hp.current).toBe(10);
    expect((await mapToken('near')).hp.current).toBe(60);
  });

  it('takes back one target\'s share when the card drained two', async () => {
    const out = ok(await cast('dreno-duplo', undefined, seq(15, 4, 15, 6), { targetTokenIds: ['near', 'ten'] }));
    expect((await hero()).hp.current).toBe(25);
    expect(ok(await undoNear(out.messageId)).partial).toBe(false);
    expect((await hero()).hp.current).toBe(23);
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect((await hero()).hp.current).toBe(20);
  });
});
