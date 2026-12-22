/**
 * Editing, archiving or restoring a library item a character of the campaign
 * carries tells the whole table which item changed, and nothing else of it: a
 * page showing it reads it again by its id. Of an item nobody carries nothing
 * is said, since any member may read an item whose id they know.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, expectNoEvent, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(30000);

const EVENT = 'campaign.item.changed';
const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let otherCampaignId: string;
let gm: ReturnType<typeof request.agent>;
let player: ClientSocket;
let gmPage: ClientSocket;
let elsewhere: ClientSocket;

const body = (over: Record<string, unknown> = {}) => ({
  name: 'Anel secreto', description: 'Só o mestre sabe.', kind: 'ring', rarity: 'rare', requiresAttunement: false, effects: [], ...over,
});

beforeAll(async () => {
  const gmUser = await createTestUser({ displayName: 'GM' });
  gmId = gmUser.id;
  playerId = (await createTestUser({ displayName: 'Player' })).id;
  campaignId = (await createTestCampaign(gmId, { name: 'Item events' })).id;
  otherCampaignId = (await createTestCampaign(gmId, { name: 'Item events, another' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: playerId, campaignId: otherCampaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
  gmPage = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  elsewhere = await server.connectAndAuth(await server.loginAs(playerId), otherCampaignId);
});

afterAll(async () => {
  for (const page of [player, gmPage, elsewhere]) page?.disconnect();
  await server.close();
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

/** What every page of the campaign hears while `change` runs. */
async function heard(change: () => PromiseLike<unknown>): Promise<{ payloads: unknown[] }> {
  const events = Promise.all([player, gmPage].map((page) => waitForEvent(page, EVENT)));
  // Read below; a change that throws first must not leave it unhandled.
  events.catch(() => undefined);
  await change();
  return { payloads: await events };
}

const make = async (): Promise<string> => {
  const made = await gm.post(`/api/campaigns/${campaignId}/items`).send(body());
  expect(made.status).toBe(201);
  return made.body.item.id;
};

it('tells the whole table, with the id alone, of each change to an item someone carries', async () => {
  const quiet = expectNoEvent(elsewhere, EVENT, 2500);
  const id = await make();
  await prisma.character.create({
    data: { userId: playerId, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Aldra', data: { inventory: [{ id: 'anel', name: 'Anel', quantity: 1, campaignItemId: id }] } },
  });
  const url = `/api/campaigns/${campaignId}/items/${id}`;
  const only = [{ campaignItemId: id }, { campaignItemId: id }];
  expect((await heard(() => gm.put(url).send(body({ name: 'Outro' })))).payloads).toEqual(only);
  expect((await heard(() => gm.delete(url))).payloads).toEqual(only);
  expect((await heard(() => gm.post(`${url}/restore`))).payloads).toEqual(only);
  await quiet;
});

it("says nothing of an item nobody in the campaign carries, a new one and a copy among them", async () => {
  const quiet = expectNoEvent(player, EVENT, 2000);
  const id = await make();
  // Carried in another campaign only.
  await prisma.character.create({
    data: { userId: playerId, campaignId: otherCampaignId, gameSystem: 'FIFTH_EDITION', name: 'Longe', data: { inventory: [{ id: 'anel', name: 'Anel', campaignItemId: id }] } },
  });
  const url = `/api/campaigns/${campaignId}/items/${id}`;
  expect((await gm.post(`${url}/duplicate`)).status).toBe(201);
  expect((await gm.put(url).send(body({ name: 'Outro' }))).status).toBe(200);
  expect((await gm.delete(url)).status).toBe(204);
  expect((await gm.post(`${url}/restore`)).status).toBe(200);
  await quiet;
});

it('says nothing of a refused change', async () => {
  const base = `/api/campaigns/${campaignId}/items`;
  const quiet = expectNoEvent(player, EVENT, 800);
  expect((await gm.post(base).send(body({ name: '' }))).status).toBe(400);
  expect((await gm.delete(`${base}/none`)).status).toBe(404);
  await quiet;
});
