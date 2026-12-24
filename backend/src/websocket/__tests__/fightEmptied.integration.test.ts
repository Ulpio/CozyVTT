/**
 * A fight whose last combatant leaves the order is over, as with End: what
 * lasts no longer than a fight ends, whether the tracker's Remove, a deleted
 * token or a deleted map emptied it. Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { clearState, flushCombatWrites, getState, setState, type CombatantEntry } from '../initiativeState';

jest.setTimeout(20000);

let server: WsTestServer;
let agent: ReturnType<typeof request.agent>;
let gmId: string;
let campaignId: string;
let mapId: string;
let characterId: string;
let gm: Awaited<ReturnType<WsTestServer['connectAndAuth']>>;

const token = (id: string) => ({
  id, characterId: null, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
});
const newMap = async () => (await prisma.map.create({
  data: { campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, annotations: [], tokens: ['a', 'b'].map(token) },
})).id;
const entry = (tokenId: string): CombatantEntry => ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative: 1, hp: null, type: 'npc', disposition: null, characterId: null });
const running = async () => {
  const { activeSpells, activeStates } = (await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data as { activeSpells: unknown[]; activeStates: string[] };
  return activeSpells.length + activeStates.length;
};
const ends = async () => {
  for (let i = 0; i < 100 && (await running()) > 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  expect(await running()).toBe(0);
};
const fight = (ids: string[], active = true) => setState(campaignId, { active, round: active ? 1 : 0, currentTokenId: active ? ids[0] : null, combatants: ids.map(entry) });

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'GM' });
  gmId = user.id;
  agent = request.agent(createTestApp());
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  campaignId = (await createTestCampaign(gmId, { gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  characterId = (await prisma.character.create({ data: { userId: gmId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Mara', data: {} } })).id;
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

beforeEach(async () => {
  mapId = await newMap();
  await prisma.character.update({ where: { id: characterId }, data: { data: { activeStates: ['furia'], activeSpells: [{ id: 'x', actionId: 'spell:b/arma', name: 'Arma', slotLevel: 2, lasts: 'fight' }] } } });
});

afterAll(async () => {
  gm?.disconnect();
  clearState(campaignId);
  await flushCombatWrites(campaignId);
  await server?.close();
  await prisma.character.deleteMany({ where: { id: characterId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

it('by the tracker, once the last one goes', async () => {
  fight(['a', 'b']);
  gm.emit('initiative.remove', { tokenId: 'a' });
  await new Promise((r) => setTimeout(r, 300));
  expect(getState(campaignId).combatants).toHaveLength(1);
  expect(await running()).toBe(2);
  gm.emit('initiative.remove', { tokenId: 'b' });
  await ends();
});

it('by the deletion of its token', async () => {
  fight(['a']);
  expect((await agent.delete(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/a`)).status).toBe(200);
  await ends();
});

it('by the deletion of its map', async () => {
  fight(['a', 'b']);
  expect((await agent.delete(`/api/campaigns/${campaignId}/maps/${mapId}`)).status).toBe(200);
  await ends();
});

it('leaves everything running when no fight had begun', async () => {
  fight(['a'], false);
  gm.emit('initiative.remove', { tokenId: 'a' });
  await new Promise((r) => setTimeout(r, 300));
  expect(getState(campaignId).combatants).toEqual([]);
  expect(await running()).toBe(2);
});
