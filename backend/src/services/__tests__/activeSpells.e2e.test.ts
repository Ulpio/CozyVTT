/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * Spells that stay in force after they are cast: one whose attack is made
 * again on later turns (Spiritual Weapon), for no slot and at the level it was
 * cast at, until its minute, the fight or the caster ends it. The compendium
 * entries are invented minimal ones (no book text) under a book of this
 * file's own. Requires PostgreSQL at DATABASE_URL.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { resolveAction, listActions, undoAction, type ActionRequest } from '../actionResolver';
import { endAllStates } from '../actionResolver/features';
import { turnStarted } from '../actionResolver/triggered';
import { takeRest } from '../rest';
import { fifthEditionCharacterDataSchema } from '../../validators/game-systems/fifthEdition.schema';
import { beginTurn, clearState, flushCombatWrites, getState, setState, type CombatantEntry } from '../../websocket/initiativeState';
import type { Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';

const BOOK = `act-spells-${randomUUID().slice(0, 8)}`;
const WEAPON = `spell:${BOOK}/arma-inventada`;
const RAY = `spell:${BOOK}/raio-inventado`;

/** Rolls these numbers in order, whatever the die; no numbers means nothing may be rolled. */
function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('ran out of seeded rolls');
    return values[i++];
  };
}

const attackSpell = (slug: string, name: string, duration: string) => ({
  bookId: BOOK, type: 'spell', slug, name, search: name.toLowerCase(), text: 'Texto inventado.',
  data: {
    level: 2, school: 'evocação', castingTime: '1 ação bônus', range: '18 metros', duration, concentration: false,
    mechanics: { attack: 'melee', damage: [{ dice: '1d8', type: 'energia' }], damageAddsModifier: true, scaling: { perSlot: '1d8', perSlotEvery: 2 } },
  } as object,
});

function clericSheet(): any {
  const raw = readFileSync(resolve(__dirname, '../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets/clerigo.json'), 'utf8');
  const s = JSON.parse(raw.replace(/"book-test"/g, JSON.stringify(BOOK)));
  s.spellcasting.spells = [['arma-inventada', 'Arma Inventada'], ['raio-inventado', 'Raio Inventado']].map(([slug, name]) => (
    { level: 2, name, prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug } }));
  s.spellcasting.slots['2'] = { total: 2, expended: 0 };
  s.spellcasting.slots['4'] = { total: 1, expended: 0 };
  return s;
}

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

let gmId: string;
let p1Id: string;
let campaignId: string;
let mapId: string;
let clericId: string;
let gm: Viewer;
let p1: Viewer;

const tokens = () => [
  token({ id: 'cleric', name: 'Clériga', position: { x: 10, y: 10 }, characterId: clericId, controlledBy: p1Id, type: 'player' }),
  token({ id: 'ogre', name: 'Ogro', position: { x: 11, y: 10 }, type: 'npc', hp: { current: 59, max: 59, temp: 0 }, statBlock: { ac: 11, hpMax: 59, speed: '12 m', abilities: { str: 19, dex: 8, con: 16, int: 5, wis: 7, cha: 7 }, actions: [] } }),
];

const sheet = async (): Promise<any> => (await prisma.character.findUniqueOrThrow({ where: { id: clericId } })).data;
const inForce = async () => ((await sheet()).activeSpells ?? []) as any[];
const expended = async (level: string) => (await sheet()).spellcasting.slots[level].expended;
async function options() {
  const listed = await listActions(campaignId, p1, mapId, 'cleric');
  if ('error' in listed) throw new Error(listed.error);
  return listed.options;
}
const againOption = async () => (await options()).find((o) => o.again)!;
const endOption = async () => (await options()).find((o) => o.group === 'spell' && o.active)!;

const act = (actionId: string, over: Partial<ActionRequest> = {}, rng: Rng = seq()) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'cleric', actionId, targetTokenId: 'ogre', mode: 'normal', ...over }, rng);

async function ok(out: ReturnType<typeof resolveAction>) {
  const done = await out;
  if (!done.ok) throw new Error(`expected success, got ${done.error}`);
  return done;
}

const combatant = (tokenId: string, type: CombatantEntry['type']): CombatantEntry => ({
  tokenId, mapId, name: tokenId, imageUrl: '', initiative: 10, hp: null, type, disposition: null, characterId: null,
});

/** The fight at the start of this token's turn in this round, the hook of a turn's start run. */
async function turn(round: number, current = 'cleric') {
  const before = getState(campaignId);
  const after = beginTurn({ active: true, round, currentTokenId: null, combatants: [combatant('cleric', 'player'), combatant('ogre', 'npc')] }, current);
  setState(campaignId, after);
  await turnStarted(campaignId, before, after);
}

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Spells ${n}` })));
  [gmId, p1Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Spells in force', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Spells in force test book', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.createMany({ data: [attackSpell('arma-inventada', 'Arma Inventada', '1 minuto'), attackSpell('raio-inventado', 'Raio Inventado', '1 rodada')] });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  clericId = (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Clériga', data: clericSheet() } })).id;
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  await prisma.map.update({ where: { id: mapId }, data: { tokens: tokens() } });
  await prisma.character.update({ where: { id: clericId }, data: { data: clericSheet() } });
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
  await cleanupUsers([gmId, p1Id]);
  await prisma.$disconnect();
});

describe('a spell whose attack is made again on later turns', () => {
  it('stays in force once cast, though the attack missed, and says so in the list', async () => {
    await turn(1);
    await ok(act(WEAPON, { slotLevel: 2 }, seq(2)));
    expect(await inForce()).toEqual([{ id: expect.any(String), actionId: WEAPON, name: 'Arma Inventada', slotLevel: 2, lasts: 'fight', endsRound: 11 }]);
    expect(await againOption()).toMatchObject({ name: 'Arma Inventada', group: 'spell', resolution: 'attack', cost: 'bonus', again: { slotLevel: 2 } });
    expect(await endOption()).toMatchObject({ name: 'Arma Inventada', cost: 'none' });
    // Kept by a save of the sheet.
    expect((fifthEditionCharacterDataSchema.parse(await sheet()) as any).activeSpells).toHaveLength(1);
  });

  it('attacks again as a bonus action with no slot, with the dice of the slot it was cast with', async () => {
    await turn(1);
    await ok(act(WEAPON, { slotLevel: 4 }, seq(2)));
    const again = await againOption();
    expect(await act(again.id, {}, seq(15, 4, 5))).toEqual({ ok: false, error: 'Você já usou a ação bônus neste turno.' });
    await turn(2);
    const out = await ok(act(again.id, {}, seq(15, 4, 5)));
    expect(out.card.targets[0].damage?.[0].total).toBe(4 + 5 + 3);
    expect(out.card.undo.slot).toBeUndefined();
    expect([await expended('2'), await expended('4')]).toEqual([0, 1]);
    expect(getState(campaignId).spend.cleric.bonus).toBe(true);
    // The undo of that attack takes nothing from the spell.
    expect((await undoAction(campaignId, gm, out.messageId)).ok).toBe(true);
    expect(await inForce()).toHaveLength(1);
    expect(await expended('4')).toBe(1);
  });

  it('is cast anew at another level, in place of the one in force', async () => {
    const first = await ok(act(WEAPON, { slotLevel: 2 }, seq(2)));
    const second = await ok(act(WEAPON, { slotLevel: 4 }, seq(2)));
    expect((await inForce()).map((s) => s.slotLevel)).toEqual([4]);
    // Undoing the later cast brings the earlier back, unless that one was undone meanwhile.
    expect((await undoAction(campaignId, gm, second.messageId)).ok).toBe(true);
    expect((await inForce()).map((s) => s.slotLevel)).toEqual([2]);
    const third = await ok(act(WEAPON, { slotLevel: 4 }, seq(2)));
    await undoAction(campaignId, gm, first.messageId);
    expect((await inForce()).map((s) => s.slotLevel)).toEqual([4]);
    await undoAction(campaignId, gm, third.messageId);
    expect(await inForce()).toEqual([]);
    expect([await expended('2'), await expended('4')]).toEqual([0, 0]);
  });

  it('is ended by the caster for nothing, and the undo brings it back', async () => {
    await turn(1);
    await ok(act(WEAPON, { slotLevel: 2 }, seq(2)));
    const [again, end] = [await againOption(), await endOption()];
    expect((await act(end.id, { targetTokenId: undefined })).ok).toBe(false);
    const out = await ok(act(end.id, { targetTokenId: undefined, end: true }));
    expect(out.card.actionName).toBe('Arma Inventada: fim');
    expect(await inForce()).toEqual([]);
    expect(await againOption()).toBeUndefined();
    expect(await act(again.id)).toMatchObject({ ok: false });
    await undoAction(campaignId, gm, out.messageId);
    expect(await inForce()).toHaveLength(1);
  });

  it('ends at the start of the caster\'s turn ten rounds on, and with the fight', async () => {
    await turn(3);
    await ok(act(WEAPON, { slotLevel: 2 }, seq(2)));
    await turn(12);
    await turn(13, 'ogre');
    expect(await inForce()).toHaveLength(1);
    await turn(13);
    expect(await inForce()).toEqual([]);
    await ok(act(WEAPON, { slotLevel: 2 }, seq(2)));
    await endAllStates(campaignId);
    expect(await inForce()).toEqual([]);
  });

  it('ends with a rest, whose undo brings it back', async () => {
    await ok(act(WEAPON, { slotLevel: 2 }, seq(2)));
    expect((await inForce())[0].endsRound).toBeUndefined();
    const rested = await takeRest(campaignId, p1, [clericId], 'short');
    if (!rested.ok) throw new Error(rested.error);
    expect(await inForce()).toEqual([]);
    await undoAction(campaignId, gm, rested.messageId);
    expect(await inForce()).toHaveLength(1);
  });

  it('leaves alone a spell that lasts for one attack', async () => {
    await ok(act(RAY, { slotLevel: 2 }, seq(2)));
    expect(await inForce()).toEqual([]);
    // Nor is it made again for being written on the sheet.
    await prisma.character.update({ where: { id: clericId }, data: { data: { ...clericSheet(), activeSpells: [{ id: 'x', actionId: RAY, name: 'Raio', slotLevel: 4, lasts: 'fight' }] } } });
    expect(await againOption()).toBeUndefined();
    expect(await act('spell-again:x')).toMatchObject({ ok: false });
  });
});
