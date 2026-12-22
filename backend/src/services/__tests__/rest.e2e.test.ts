/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Short and long rests: what each gives back (pools by when they recover,
 * a warlock's slots, hit points, slots, hit dice), the states a long rest
 * ends, who may rest whom, the refusal during a fight, one card for many
 * characters, and the GM's undo. The class entries are invented minimal ones
 * (no book text) under a book of this file's own. Requires PostgreSQL at
 * DATABASE_URL.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { undoAction } from '../actionResolver';
import { takeRest } from '../rest';
import { metadataFor } from '../actionMessages';
import { beginTurn, clearState, flushCombatWrites, setState, type CombatantEntry } from '../../websocket/initiativeState';
import type { Viewer } from '../../rules/actions/actionCard';

const SHEETS = resolve(__dirname, '../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets');
const BOOK = `p5c-rest-${randomUUID().slice(0, 8)}`;
const COMBAT = 'Não dá para descansar durante o combate.';

function sheet(name: string): any {
  const raw = readFileSync(resolve(SHEETS, `${name}.json`), 'utf8').replace(/"book-test"/g, JSON.stringify(BOOK));
  return JSON.parse(raw);
}

const feature = (name: string, level: number, action: Record<string, unknown>) => ({ name, description: 'Inventada.', level, mechanics: { action } });

const CLASSES: Record<string, { name: string; features: unknown[] }> = {
  barbaro: {
    name: 'Bárbaro',
    features: [
      feature('Fúria', 1, {
        key: 'rage', kind: 'state', cost: 'bonus', stateName: 'Fúria',
        resources: [{ key: 'rage', max: 3, recovers: 'long' }], spends: { key: 'rage' },
      }),
    ],
  },
  monge: {
    name: 'Monge',
    features: [feature('Ki', 2, { key: 'ki', kind: 'none', reason: 'Só a reserva.', resources: [{ key: 'ki', max: 'classLevel', recovers: 'short' }] })],
  },
  guerreiro: { name: 'Guerreiro', features: [] },
};

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

const HEROES: Record<string, string> = { barb: 'barbaro', fighter: 'guerreiro', monk: 'monge', warlock: 'bruxo' };

let gmId: string;
let p1Id: string;
let p2Id: string;
let campaignId: string;
let mapId: string;
let gm: Viewer;
let p1: Viewer;
let p2: Viewer;
const ids: Record<string, string> = {};
let otherId: string;

const data = async (who: string): Promise<any> => (await prisma.character.findUniqueOrThrow({ where: { id: ids[who] } })).data;
async function setSheet(who: string, change: (s: any) => void) {
  const s = await data(who);
  change(s);
  await prisma.character.update({ where: { id: ids[who] }, data: { data: s } });
}
const combatant = (tokenId: string): CombatantEntry => ({
  tokenId, mapId, name: tokenId, imageUrl: '', initiative: 10, hp: null, type: 'player', disposition: null, characterId: null,
});

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2'].map((n) => createTestUser({ displayName: `P5c rest ${n}` })));
  [gmId, p1Id, p2Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  p2 = { role: 'PLAYER', userId: p2Id };
  campaignId = (await createTestCampaign(gmId, { name: 'P5c rests', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'P5c rest test book', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.createMany({
    data: Object.entries(CLASSES).map(([slug, c]) => ({
      bookId: BOOK, type: 'class', slug, name: c.name, search: c.name.toLowerCase(), text: 'Texto inventado.', data: { features: c.features } as object,
    })),
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  for (const [id, cls] of Object.entries(HEROES)) {
    ids[id] = (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name: id, data: sheet(cls) } })).id;
  }
  otherId = (await prisma.character.create({ data: { userId: p2Id, campaignId, gameSystem: 'FIFTH_EDITION', name: 'other', data: sheet('guerreiro') } })).id;
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  await prisma.map.update({
    where: { id: mapId },
    data: { tokens: Object.keys(HEROES).map((id, i) => token({ id, name: id, position: { x: 10 + i, y: 10 }, characterId: ids[id], controlledBy: p1Id, type: 'player' })) },
  });
  for (const [id, cls] of Object.entries(HEROES)) await prisma.character.update({ where: { id: ids[id] }, data: { data: sheet(cls) } });
  await prisma.character.update({ where: { id: otherId }, data: { data: sheet('guerreiro') } });
  await prisma.message.deleteMany({ where: { campaignId } });
});

afterEach(async () => {
  clearState(campaignId);
  await flushCombatWrites(campaignId);
});

afterAll(async () => {
  await prisma.message.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id, p2Id]);
  await prisma.$disconnect();
});

describe('a short rest', () => {
  it('gives back what recovers on a short rest: ki and the warlock slots, not the rage', async () => {
    await setSheet('monk', (s) => { s.featureUses = { ki: 2 }; });
    await setSheet('barb', (s) => { s.featureUses = { rage: 2 }; });
    await setSheet('warlock', (s) => { s.spellcasting.slots['2'] = { total: 2, expended: 2 }; s.spellcasting.slots['1'] = { total: 0, expended: 0 }; });
    ok(await takeRest(campaignId, p1, [ids.monk, ids.barb, ids.warlock], 'short'));
    expect((await data('monk')).featureUses?.ki ?? 0).toBe(0);
    expect((await data('barb')).featureUses).toEqual({ rage: 2 });
    expect((await data('warlock')).spellcasting.slots['2']).toEqual({ total: 2, expended: 0 });
  });

  it('does not heal, and leaves a running state alone', async () => {
    await setSheet('barb', (s) => { s.hp.current = 5; s.activeStates = [`feature:${BOOK}/barbaro/rage`]; });
    ok(await takeRest(campaignId, p1, [ids.barb], 'short'));
    const s = await data('barb');
    expect(s.hp.current).toBe(5);
    expect(s.activeStates).toHaveLength(1);
  });

  it('does not give a non-warlock its slots back', async () => {
    await setSheet('fighter', (s) => { s.spellcasting = { ...(s.spellcasting ?? {}), slots: { '1': { total: 2, expended: 2 } } }; });
    ok(await takeRest(campaignId, p1, [ids.fighter], 'short'));
    expect((await data('fighter')).spellcasting.slots['1']).toEqual({ total: 2, expended: 2 });
  });
});

describe('hit dice spent in a short rest', () => {
  /** Each value is what the next die shows. */
  const seq = (...values: number[]) => () => values.shift() ?? 1;
  const spend = (who: string, count: number, index = 0) => [{ characterId: ids[who], index, count }];
  const ready = (over: any = {}) => setSheet('fighter', (s) => {
    s.hp = { ...s.hp, current: 5, maximum: 28 };
    s.hitDice = [{ class: 'Guerreiro', die: 'd10', maximum: 3, remaining: 3 }];
    s.stats.constitution = { ...s.stats.constitution, score: 14, modifier: 2 };
    over.change?.(s);
  });

  it('heal the die plus Constitution, are spent, and the card says how much', async () => {
    await ready();
    const out = ok(await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 2), seq(6, 3)));
    expect(await data('fighter')).toMatchObject({ hp: { current: 18 }, hitDice: [{ remaining: 1 }] });
    expect(out.card.extraText).toContain('recuperou 13 PV');
    expect(out.card.extraText).not.toContain('nada a recuperar');
  });

  it('heal at least 0 a die, and never over the maximum', async () => {
    await ready({ change: (s: any) => { s.stats.constitution = { ...s.stats.constitution, score: 4, modifier: -3 }; } });
    ok(await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 2), seq(1, 7)));
    expect((await data('fighter')).hp.current).toBe(9);
    await ready({ change: (s: any) => { s.hp.current = 25; } });
    const out = ok(await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 1), seq(10)));
    expect((await data('fighter')).hp.current).toBe(28);
    expect(out.card.extraText).toContain('recuperou 3 PV');
  });

  it('are refused, with nothing changed, when there are not as many, for a long rest, or for someone not resting', async () => {
    await ready();
    expect(await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 4))).toEqual({ ok: false, error: 'Não restam dados de vida para gastar.' });
    expect((await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 1, 5))).ok).toBe(false);
    expect((await takeRest(campaignId, p1, [ids.fighter], 'long', spend('fighter', 1))).ok).toBe(false);
    expect((await takeRest(campaignId, p1, [ids.fighter], 'short', spend('barb', 1))).ok).toBe(false);
    expect(await data('fighter')).toMatchObject({ hp: { current: 5 }, hitDice: [{ remaining: 3 }] });
    expect(await prisma.message.count({ where: { campaignId, type: 'CHARACTER_ACTION' } })).toBe(0);
  });

  it('come back with the undo, and so do the hit points', async () => {
    await ready();
    const out = ok(await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 2), seq(6, 3)));
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect(await data('fighter')).toMatchObject({ hp: { current: 5 }, hitDice: [{ remaining: 3 }] });
  });

  it('come back by the undo beside one spent since, and hit points changed since stay', async () => {
    await ready();
    const out = ok(await takeRest(campaignId, p1, [ids.fighter], 'short', spend('fighter', 2), seq(6, 3)));
    await setSheet('fighter', (s) => { s.hp.current = 11; s.hitDice[0].remaining = 0; });
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(true);
    expect(await data('fighter')).toMatchObject({ hp: { current: 11 }, hitDice: [{ remaining: 2 }] });
  });
});

describe('a long rest', () => {
  it('gives back hit points, slots, pools and hit dice, and ends the rage on the token', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 3; s.hp.temporary = 6; s.hitDice[0].remaining = 1; s.spellcasting = { ...(s.spellcasting ?? {}), slots: { '1': { total: 2, expended: 2 } } }; });
    await setSheet('barb', (s) => { s.featureUses = { rage: 3 }; s.activeStates = [`feature:${BOOK}/barbaro/rage`]; });
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    const edited = (map.tokens as any[]).map((t) => (t.id === 'barb' ? { ...t, conditions: ['Fúria'] } : t));
    await prisma.map.update({ where: { id: mapId }, data: { tokens: edited } });

    const out = ok(await takeRest(campaignId, p1, [ids.fighter, ids.barb], 'long'));
    expect(out.messageId).toBeTruthy();
    const fighter = await data('fighter');
    expect(fighter.hp).toMatchObject({ current: 28, maximum: 28, temporary: 0 });
    expect(fighter.hitDice[0].remaining).toBe(2);
    expect(fighter.spellcasting.slots['1'].expended).toBe(0);
    const barb = await data('barb');
    expect(barb.featureUses?.rage ?? 0).toBe(0);
    expect(barb.activeStates).toEqual([]);
    const after = (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[];
    expect(after.find((t) => t.id === 'barb').conditions).toEqual([]);
  });

  it('ends concentration, with its mark on every map, and the undo brings both back; a short rest does not', async () => {
    const on = { name: 'Teia inventada' };
    const other = await prisma.map.create({
      data: { campaignId, name: 'Outro', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, annotations: [], tokens: [token({ id: 'f2', name: 'f2', position: { x: 1, y: 1 }, characterId: ids.fighter, type: 'player', conditions: ['Concentrating'] })] },
    });
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: (map.tokens as any[]).map((t) => (t.id === 'fighter' ? { ...t, conditions: ['Concentrating'] } : t)) } });
    const marks = async () => Promise.all([[mapId, 'fighter'], [other.id, 'f2']].map(async ([id, tokenId]) =>
      ((await prisma.map.findUniqueOrThrow({ where: { id } })).tokens as any[]).find((t) => t.id === tokenId).conditions));
    await setSheet('fighter', (s) => { s.concentratingOn = on; });

    ok(await takeRest(campaignId, p1, [ids.fighter], 'short'));
    expect((await data('fighter')).concentratingOn).toEqual(on);
    const out = ok(await takeRest(campaignId, p1, [ids.fighter], 'long'));
    expect((await data('fighter')).concentratingOn).toBeNull();
    expect(await marks()).toEqual([[], []]);
    expect(out.card.extraText).toContain('fim da concentração em Teia inventada');
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await data('fighter')).concentratingOn).toEqual(on);
    expect(await marks()).toEqual([['Concentrating'], ['Concentrating']]);
  });

  it('never gives back more hit dice than the pool holds', async () => {
    await setSheet('fighter', (s) => { s.hitDice[0].remaining = 3; });
    ok(await takeRest(campaignId, p1, [ids.fighter], 'long'));
    expect((await data('fighter')).hitDice[0].remaining).toBe(3);
  });
});

describe('who may rest, and when', () => {
  it('is refused while the fight is on', async () => {
    setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: [combatant('barb')] }, 'barb'));
    expect(await takeRest(campaignId, p1, [ids.barb], 'long')).toEqual({ ok: false, error: COMBAT });
    expect(await takeRest(campaignId, gm, [ids.barb], 'short')).toEqual({ ok: false, error: COMBAT });
  });

  it('refuses a player resting another player\'s character, and a spectator', async () => {
    const out = await takeRest(campaignId, p1, [ids.barb, otherId], 'long');
    expect(out.ok).toBe(false);
    expect((await takeRest(campaignId, p2, [ids.barb], 'long')).ok).toBe(false);
    expect((await takeRest(campaignId, { role: 'SPECTATOR', userId: p1Id }, [ids.barb], 'long')).ok).toBe(false);
    expect(await prisma.message.count({ where: { campaignId, type: 'CHARACTER_ACTION' } })).toBe(0);
  });

  it('lets the GM rest three at once, with one card', async () => {
    const out = ok(await takeRest(campaignId, gm, [ids.barb, ids.fighter, otherId], 'long'));
    const messages = await prisma.message.findMany({ where: { campaignId, type: 'CHARACTER_ACTION' } });
    expect(messages).toHaveLength(1);
    expect(messages[0].id).toBe(out.messageId);
    const card = messages[0].metadata as any;
    expect(card.actionName).toBe('Descanso longo');
  });

  it('names the short rest and what came back on the card', async () => {
    await setSheet('monk', (s) => { s.featureUses = { ki: 2 }; });
    const out = ok(await takeRest(campaignId, p1, [ids.monk], 'short'));
    expect(out.card.actionName).toBe('Descanso curto');
    expect(out.card.extraText).toContain('Ki 3/3');
  });
});

describe('what the others are told of a rest', () => {
  /** The card and the chat line as this reader is sent them, live and in history alike. */
  const told = async (viewer: Viewer) => {
    const message = await prisma.message.findFirstOrThrow({ where: { campaignId, type: 'CHARACTER_ACTION' }, orderBy: { createdAt: 'desc' } });
    const card = metadataFor(message.metadata, viewer) as any;
    return { content: message.content, card, whole: JSON.stringify([message.content, card]) };
  };
  const spectator: Viewer = { role: 'SPECTATOR', userId: 'someone' };
  const mask = async (who: string, over: Record<string, unknown>) => {
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: (map.tokens as any[]).map((t) => (t.id === who ? { ...t, ...over } : t)) } });
  };

  it.each([
    ['obscured', { obscured: true }, 'something', 'Algo'],
    ['hidden', { visible: false }, 'something-invisible', 'Algo invisível'],
  ])('nothing of who a character with an %s token is; its owner and the GM are', async (_what, over, maskedName, label) => {
    await mask('monk', over);
    await setSheet('monk', (s) => { s.featureUses = { ki: 2 }; });
    ok(await takeRest(campaignId, p1, [ids.monk], 'short'));
    for (const viewer of [p2, spectator]) {
      const { card, content, whole } = await told(viewer);
      expect(content).toBe(`${label}: Descanso curto`);
      expect(card.actor).toEqual({ tokenId: '', maskedName });
      expect(card).not.toHaveProperty('extraText');
      expect(whole).not.toMatch(/monk|Ki/);
    }
    for (const viewer of [p1, gm]) {
      expect((await told(viewer)).card).toMatchObject({ actor: { tokenId: 'monk', name: 'monk' }, extraText: expect.stringMatching(/^monk: Ki /) });
    }
  });

  it('of a group, each reads their own whole and a masked one as something', async () => {
    await mask('monk', { obscured: true });
    await setSheet('monk', (s) => { s.hp.current = 1; });
    ok(await takeRest(campaignId, gm, [ids.monk, ids.fighter, otherId], 'long'));
    const others = await told(p2);
    expect(others.content).toBe('Algo, fighter, other: Descanso longo');
    expect(others.card.actor).toEqual({ tokenId: 'fighter', name: 'Algo, fighter, other' });
    expect(others.card.extraText).toBe('fighter: descansou\nother: nada a recuperar');
    const own = await told(p1);
    expect(own.card.actor).toEqual({ tokenId: 'monk', name: 'monk, fighter, other' });
    expect(own.card.extraText).toMatch(/^monk: PV \d+\/\d+.*\nfighter: nada a recuperar\nother: descansou$/);
  });

  it('no exact hit points of another', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 3; s.hitDice[0].remaining = 1; });
    ok(await takeRest(campaignId, p1, [ids.fighter], 'long'));
    for (const viewer of [p2, spectator]) expect((await told(viewer)).card.extraText).toBe('fighter: PV no máximo, Dados de vida +1');
    for (const viewer of [p1, gm]) expect((await told(viewer)).card.extraText).toBe('fighter: PV 28/28, Dados de vida +1');
  });
});

describe('undoing a rest', () => {
  it('puts back hit points, slots, uses, hit dice, the running state and its condition', async () => {
    await setSheet('barb', (s) => { s.hp.current = 4; s.hitDice[0].remaining = 0; s.featureUses = { rage: 3 }; s.activeStates = [`feature:${BOOK}/barbaro/rage`]; });
    await setSheet('warlock', (s) => { s.spellcasting.slots['1'] = { total: 2, expended: 2 }; });
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: (map.tokens as any[]).map((t) => (t.id === 'barb' ? { ...t, conditions: ['Fúria'] } : t)) } });

    const out = ok(await takeRest(campaignId, gm, [ids.barb, ids.warlock], 'long'));
    expect((await data('barb')).hp.current).toBe(32);
    expect(ok(await undoAction(campaignId, gm, out.messageId)).card.undoneAt).toBeTruthy();

    const barb = await data('barb');
    expect(barb.hp.current).toBe(4);
    expect(barb.hitDice[0].remaining).toBe(0);
    expect(barb.featureUses).toEqual({ rage: 3 });
    expect(barb.activeStates).toEqual([`feature:${BOOK}/barbaro/rage`]);
    expect((await data('warlock')).spellcasting.slots['1']).toEqual({ total: 2, expended: 2 });
    const after = (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[];
    expect(after.find((t) => t.id === 'barb').conditions).toEqual(['Fúria']);
  });

  it('leaves hit points changed since the rest, and says the undo was partial', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 4; s.hitDice[0].remaining = 0; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'long'));
    const rested = (await data('fighter')).hp.current;
    await setSheet('fighter', (s) => { s.hp.current = rested - 3; });
    const undone = ok(await undoAction(campaignId, gm, out.messageId));
    expect(undone).toMatchObject({ partial: true, card: { undoPartial: true } });
    const after = await data('fighter');
    expect(after.hp.current).toBe(rested - 3);
    expect(after.hitDice[0].remaining).toBe(0);
  });

  it('gives back temporary hit points with the rest, and keeps a maximum raised since', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 4; s.hp.temporary = 5; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'long'));
    await setSheet('fighter', (s) => { s.hp.maximum += 6; });
    const maximum = (await data('fighter')).hp.maximum;
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect((await data('fighter')).hp).toMatchObject({ current: 4, temporary: 5, maximum });
  });

  it('does not touch the hit points a short rest never changed', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 9; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'short'));
    await setSheet('fighter', (s) => { s.hp.current = 2; });
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect((await data('fighter')).hp.current).toBe(2);
  });

  it('undoes a card stored before the rest kept what it left', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 4; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'long'));
    const row = await prisma.message.findUniqueOrThrow({ where: { id: out.messageId } });
    const old = row.metadata as any;
    for (const s of old.undo.sheets) { delete s.hpAfter; delete s.after; delete s.usesMax; }
    await prisma.message.update({ where: { id: out.messageId }, data: { metadata: old } });
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect((await data('fighter')).hp.current).toBe(4);
  });

  it('takes back the slots, uses and hit dice it gave and keeps what was spent since', async () => {
    await setSheet('warlock', (s) => { s.spellcasting.slots = { 1: { total: 4, expended: 2 }, 2: { total: 2, expended: 0 } }; });
    await setSheet('barb', (s) => { s.hitDice[0] = { ...s.hitDice[0], maximum: 6, remaining: 1 }; s.featureUses = { rage: 1 }; });
    const out = ok(await takeRest(campaignId, gm, [ids.barb, ids.warlock], 'long'));
    expect((await data('barb')).hitDice[0].remaining).toBe(4);
    await setSheet('warlock', (s) => { s.spellcasting.slots[1].expended = 1; s.spellcasting.slots[2].expended = 1; });
    await setSheet('barb', (s) => { s.hitDice[0].remaining = 3; s.featureUses = { rage: 1 }; });
    expect(ok(await undoAction(campaignId, gm, out.messageId))).toMatchObject({ partial: true, card: { undoPartial: true } });
    expect((await data('warlock')).spellcasting.slots).toEqual({ 1: { total: 4, expended: 3 }, 2: { total: 2, expended: 1 } });
    const barb = await data('barb');
    expect(barb.hitDice[0].remaining).toBe(0);
    expect(barb.featureUses).toEqual({ rage: 2 });
  });

  it('never leaves more spent than there is', async () => {
    await setSheet('warlock', (s) => { s.spellcasting.slots = { 1: { total: 4, expended: 3 } }; });
    await setSheet('barb', (s) => { s.hitDice[0] = { ...s.hitDice[0], maximum: 6, remaining: 1 }; s.featureUses = { rage: 2 }; });
    const out = ok(await takeRest(campaignId, gm, [ids.barb, ids.warlock], 'long'));
    await setSheet('warlock', (s) => { s.spellcasting.slots[1].expended = 3; });
    await setSheet('barb', (s) => { s.hitDice[0].remaining = 1; s.featureUses = { rage: 3 }; });
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(true);
    expect((await data('warlock')).spellcasting.slots[1].expended).toBe(4);
    expect(await data('barb')).toMatchObject({ hitDice: [{ remaining: 0 }], featureUses: { rage: 3 } });
  });

  it('ends a concentration taken up since when it leaves the character at 0 hit points', async () => {
    await setSheet('fighter', (s) => { s.hp.current = 0; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'long'));
    await setSheet('fighter', (s) => { s.concentratingOn = { name: 'Teia inventada' }; });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect(await data('fighter')).toMatchObject({ hp: { current: 0 }, concentratingOn: null });
  });

  it('leaves alone what the rest did not give', async () => {
    await setSheet('barb', (s) => { s.spellcasting = undefined; s.featureUses = { rage: 1 }; s.hitDice[0].remaining = 2; });
    const out = ok(await takeRest(campaignId, gm, [ids.barb], 'short'));
    await setSheet('barb', (s) => { s.featureUses = { rage: 2 }; s.hitDice[0].remaining = 1; });
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(false);
    expect(await data('barb')).toMatchObject({ featureUses: { rage: 2 }, hitDice: [{ remaining: 1 }] });
  });

  it('brings back the state it ended beside one started since', async () => {
    const rage = `feature:${BOOK}/barbaro/rage`;
    await setSheet('barb', (s) => { s.activeStates = [rage]; });
    const out = ok(await takeRest(campaignId, gm, [ids.barb], 'long'));
    await setSheet('barb', (s) => { s.activeStates = ['feature:outra']; });
    expect(ok(await undoAction(campaignId, gm, out.messageId)).partial).toBe(true);
    expect((await data('barb')).activeStates.sort()).toEqual(['feature:outra', rage].sort());
  });
});

describe('rations on a long rest', () => {
  const faithful = (detailLevel: 'FAITHFUL' | 'FLEXIBLE') => prisma.campaign.update({ where: { id: campaignId }, data: { detailLevel } });
  const ration = (quantity: number, extra: Record<string, unknown> = {}) => ({ name: 'Rações de viagem (1 dia)', quantity, compendiumRef: { bookId: BOOK, type: 'gear', slug: 'racoes-de-viagem-1-dia' }, ...extra });
  const whispers = () => prisma.message.findMany({ where: { campaignId, type: 'WHISPER' } });
  const stock = async () => {
    await setSheet('fighter', (s) => { s.inventory = [ration(10), { name: 'Corda', quantity: 1 }]; });
    await setSheet('barb', (s) => { s.inventory = [{ name: 'Corda', quantity: 1 }]; });
  };

  afterAll(async () => { await faithful('FAITHFUL'); });

  it('eats one ration per character, says who had none, and whispers the GM once', async () => {
    await faithful('FAITHFUL');
    await stock();
    const out = ok(await takeRest(campaignId, gm, [ids.fighter, ids.barb], 'long'));
    expect((await data('fighter')).inventory[0].quantity).toBe(9);
    expect((await data('barb')).inventory).toEqual([{ name: 'Corda', quantity: 1 }]);
    expect(out.card.extraText).toContain('comeu 1 ração');
    expect(out.card.extraText).toContain('barb ficou sem ração.');
    const sent = await whispers();
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toBe('Sem ração no descanso: barb.');
  });

  it('eats a hand-typed "Ração" and the undo gives both inventories back', async () => {
    await faithful('FAITHFUL');
    await setSheet('fighter', (s) => { s.inventory = [{ name: 'Ração seca', quantity: 2 }]; });
    await setSheet('barb', (s) => { s.inventory = [{ name: 'RACOES', quantity: 1 }]; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter, ids.barb], 'long'));
    expect((await data('fighter')).inventory[0].quantity).toBe(1);
    expect((await data('barb')).inventory[0].quantity).toBe(0);
    expect(await whispers()).toHaveLength(0);
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await data('fighter')).inventory).toMatchObject([{ name: 'Ração seca', quantity: 2 }]);
    expect((await data('barb')).inventory).toMatchObject([{ name: 'RACOES', quantity: 1 }]);
  });

  it('eats nothing on a short rest or in a Flexible campaign', async () => {
    await faithful('FAITHFUL');
    await stock();
    ok(await takeRest(campaignId, gm, [ids.fighter], 'short'));
    expect((await data('fighter')).inventory[0].quantity).toBe(10);
    await faithful('FLEXIBLE');
    ok(await takeRest(campaignId, gm, [ids.fighter, ids.barb], 'long'));
    expect((await data('fighter')).inventory[0].quantity).toBe(10);
    expect(await whispers()).toHaveLength(0);
  });
});

describe('undoing a ration', () => {
  it('gives the ration back and leaves later inventory changes alone', async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { detailLevel: 'FAITHFUL' } });
    await setSheet('fighter', (s) => { s.inventory = [{ name: 'Rações', quantity: 3, compendiumRef: { bookId: BOOK, type: 'gear', slug: 'racoes-de-viagem-1-dia' } }, { name: 'Flechas', quantity: 5 }]; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'long'));
    await setSheet('fighter', (s) => { s.inventory[1].quantity = 4; s.inventory.push({ name: 'Tocha', quantity: 1 }); });
    ok(await undoAction(campaignId, gm, out.messageId));
    const inv = (await data('fighter')).inventory;
    expect(inv.map((i: any) => [i.name, i.quantity])).toEqual([['Rações', 3], ['Flechas', 4], ['Tocha', 1]]);
  });

  it('makes the item again when it is gone', async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { detailLevel: 'FAITHFUL' } });
    await setSheet('fighter', (s) => { s.inventory = [{ name: 'Ração seca', quantity: 1 }]; });
    const out = ok(await takeRest(campaignId, gm, [ids.fighter], 'long'));
    await setSheet('fighter', (s) => { s.inventory = []; });
    ok(await undoAction(campaignId, gm, out.messageId));
    expect((await data('fighter')).inventory.map((i: any) => [i.name, i.quantity])).toEqual([['Ração seca', 1]]);
  });
});
