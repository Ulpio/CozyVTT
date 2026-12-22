/**
 * initiative.roll_missing: the GM rolls for every combatant without a value in
 * one request, and may start the fight with it.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { clearState, getState, setState, type CombatantEntry } from '../initiativeState';
import { createTestUser } from '../../__tests__/helpers/db';

jest.setTimeout(20000);

type Client = Awaited<ReturnType<WsTestServer['connectAndAuth']>>;
const runId = randomUUID().slice(0, 8);
let server: WsTestServer;
let gm: Client;
let player: Client;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;

const entry = (tokenId: string, initiative: number | null): CombatantEntry =>
  ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null });
const waiting = (...combatants: CombatantEntry[]) => setState(campaignId, { active: false, round: 0, currentTokenId: null, combatants });
const until = async (done: () => boolean) => {
  for (let i = 0; i < 150 && !done(); i += 1) await new Promise((r) => setTimeout(r, 20));
  expect(done()).toBe(true);
};
const values = () => getState(campaignId).combatants.map((c) => c.initiative);
const refusal = async (who: Client, payload?: unknown) => {
  const told = waitForEvent<{ message: string }>(who, 'error');
  who.emit('initiative.roll_missing', payload);
  return (await told).message;
};

beforeAll(async () => {
  gmId = (await createTestUser({ email: `rm-gm-${runId}@test.cozyvtt.local`, displayName: 'GM' })).id;
  playerId = (await createTestUser({ email: `rm-p-${runId}@test.cozyvtt.local`, displayName: 'P' })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `RM ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  await prisma.campaignMembership.create({ data: { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] } });
  mapId = (await prisma.map.create({
    data: {
      name: 'M', campaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [],
      tokens: ['a', 'b', 'c', 'd'].map((id) => ({
        id, characterId: null, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 },
        layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
      })),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  clearState(campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  gm?.disconnect();
  player?.disconnect();
  clearState(campaignId);
  await server?.close();
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

describe('initiative.roll_missing', () => {
  it('rolls for each combatant without a value, and leaves the others and the fight as they are', async () => {
    waiting(entry('a', 50), entry('b', null), entry('c', null), entry('d', -5));
    gm.emit('initiative.roll_missing');
    await until(() => !values().includes(null));
    const state = getState(campaignId);
    expect(state.active).toBe(false);
    expect(state.combatants[0]).toMatchObject({ tokenId: 'a', initiative: 50 });
    expect(state.combatants[3]).toMatchObject({ tokenId: 'd', initiative: -5 });
    // One entry in the dice history for each that was rolled.
    await new Promise((r) => setTimeout(r, 200));
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(2);
  });

  it('with start, begins the fight on the highest value once all have rolled', async () => {
    waiting(entry('a', null), entry('b', null), entry('c', null), entry('d', null));
    gm.emit('initiative.roll_missing', { start: true });
    await until(() => getState(campaignId).active);
    const state = getState(campaignId);
    expect(state.round).toBe(1);
    expect(state.combatants).toHaveLength(4);
    expect(values()).not.toContain(null);
    expect(state.currentTokenId).toBe(state.combatants[0].tokenId);
    expect(state.combatants[0].initiative).toBe(Math.max(...(values() as number[])));
  });

  it('sent twice rolls once for each', async () => {
    waiting(entry('a', null), entry('b', null));
    gm.emit('initiative.roll_missing', { start: true });
    gm.emit('initiative.roll_missing', { start: true });
    await until(() => getState(campaignId).active);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(2);
    expect(getState(campaignId).round).toBe(1);
  });

  it('with start sent while a roll without it is running, begins the fight once that is done', async () => {
    waiting(entry('a', null), entry('b', null));
    gm.emit('initiative.roll_missing');
    gm.emit('initiative.roll_missing', { start: true });
    await until(() => getState(campaignId).active);
    expect(values()).not.toContain(null);
    expect(getState(campaignId).round).toBe(1);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(2);
  });

  it('says who could not be rolled, sends what was rolled, and does not start without them', async () => {
    waiting(entry('a', null), entry('b', null), entry('gone', null), entry('c', null));
    // Working out b fails; gone has no token on the map.
    const real = prisma.map.findFirst.bind(prisma.map);
    let reads = 0;
    const read = jest.spyOn(prisma.map, 'findFirst').mockImplementation(((args: never) => {
      reads += 1;
      return reads === 2 ? Promise.reject(new Error('database blip')) : real(args);
    }) as never);
    const sent = waitForEvent<{ active: boolean; combatants: CombatantEntry[] }>(player, 'initiative.state');
    const told = await refusal(gm, { start: true });
    read.mockRestore();
    expect(told).toBe('Não foi possível rolar a iniciativa de: b, gone. O combate não começou.');
    const rolled = Object.fromEntries((await sent).combatants.map((c) => [c.tokenId, c.initiative !== null]));
    expect(rolled).toEqual({ a: true, b: false, c: true });
    expect(getState(campaignId).active).toBe(false);
  });

  it('during a fight keeps the turn with whoever has it', async () => {
    setState(campaignId, { active: true, round: 1, currentTokenId: 'a', combatants: [entry('a', -20), entry('b', null)] });
    gm.emit('initiative.roll_missing');
    await until(() => !values().includes(null));
    expect(getState(campaignId)).toMatchObject({ round: 1, currentTokenId: 'a' });
    expect(getState(campaignId).combatants[0].tokenId).toBe('b');
    // b rolled above the turn in progress and still acts in this round.
    gm.emit('initiative.next', { round: 1, currentTokenId: 'a' });
    await until(() => getState(campaignId).currentTokenId === 'b');
    expect(getState(campaignId).round).toBe(1);
  });

  it('is refused to a player, with nobody in the order, and to start a fight that is on', async () => {
    waiting(entry('a', null));
    await refusal(player);
    expect(values()).toEqual([null]);
    clearState(campaignId);
    expect(await refusal(gm)).toBe('Adicione combatentes antes de rolar a iniciativa.');
    setState(campaignId, { active: true, round: 3, currentTokenId: 'a', combatants: [entry('a', null)] });
    expect(await refusal(gm, { start: true })).toBe('O combate já começou.');
    expect(values()).toEqual([null]);
  });
});
