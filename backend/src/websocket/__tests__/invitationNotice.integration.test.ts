/**
 * An invitation reaches the pages its player has open, and so does its end.
 *
 * The dashboard only showed an invitation after a reload: the server sent
 * `invitation.received` to the player's own room, and no page listened, nor
 * was anything sent when the GM withdrew one. A connection is in its user's
 * room from the moment it is signed in, before it joins any campaign, which is
 * all the dashboard's own connection does.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, expectNoEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let guestId: string;
let otherId: string;
let campaignId: string;
const gm = request.agent(app);

beforeAll(async () => {
  const [gmUser, guest, other] = await Promise.all(
    ['Notice GM', 'Notice Guest', 'Notice Other'].map((displayName) => createTestUser({ displayName })),
  );
  [gmId, guestId, otherId] = [gmUser.id, guest.id, other.id];
  campaignId = (await createTestCampaign(gmId, { name: 'Noticed' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD }).expect(200);
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, guestId, otherId]);
  await prisma.$disconnect();
});

it('tells the invited player, in no campaign, and nobody else, and tells them when it is withdrawn', async () => {
  const guest = await server.connectClient(await server.loginAs(guestId));
  const other = await server.connectClient(await server.loginAs(otherId));

  const received = waitForEvent<{ invitationId: string; campaignId: string }>(guest, 'invitation.received');
  const invited = await gm.post(`/api/campaigns/${campaignId}/invite`).send({ userId: guestId });
  expect(invited.status).toBe(201);
  const { invitationId } = await received;
  expect(invitationId).toBe(invited.body.invitation.id);

  const withdrawn = waitForEvent(guest, 'invitation.withdrawn');
  const quiet = expectNoEvent(other, 'invitation.withdrawn', 400);
  await gm.delete(`/api/campaigns/${campaignId}/invitations/${invitationId}`).expect(200);
  expect(await withdrawn).toEqual({ invitationId, campaignId });
  await quiet;
});
