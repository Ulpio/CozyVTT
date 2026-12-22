/**
 * An event sent with null, nothing or a bare value where its payload goes:
 * most handlers took it apart first and logged a TypeError. Each now answers
 * as it answers a payload missing its fields, after its own checks, and
 * nothing is carried out. Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { captureLogs } from '../../__tests__/helpers/logCapture';
import { createTestUser } from '../../__tests__/helpers/db';
import { GM_ONLY } from '../../services/gmNotice';
import { givePayload } from '../payloadGuard';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);
/** Every event the server takes, read from its source. */
const registered = ['events.ts', ...fs.readdirSync(path.resolve(__dirname, '../handlers')).map((f) => `handlers/${f}`)]
  .flatMap((file) => [...fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8').matchAll(/\bon\(\s*'([^']+)'/g)].map((m) => m[1]))
  .filter((event) => event !== 'disconnect' && event !== 'error');

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;

beforeAll(async () => {
  [gmId, playerId] = (await Promise.all(['gm', 'player'].map((n) => createTestUser({ email: `guard-${n}-${runId}@test.cozyvtt.local`, displayName: `Guard ${n}` })))).map((u) => u.id);
  campaignId = (await prisma.campaign.create({ data: { name: `Guard ${runId}`, ownerId: gmId, vibeSettings: { atmosphereEffect: 'rain' } } })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  server = await createWsTestServer();
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

it('logs no error for any event the server takes, and carries none out', async () => {
  expect(registered.length).toBeGreaterThan(50);
  const client = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  const stored = () => prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, omit: { rollHistoryClearedAt: true, updatedAt: true } });
  const before = await stored();
  const logs = captureLogs();
  for (const event of registered) {
    for (const args of [[null], [], ['text'], [7]]) client.emit(event, ...args);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect((await logs.stop()).filter((entry) => entry.level === 'error')).toEqual([]);
  expect(await stored()).toEqual(before);
  client.disconnect();
});

it.each([
  ['initiative.set', 'Informe o token e o mapa.'],
  ['spirit_layer.toggle', 'A visibilidade precisa ser verdadeira ou falsa.'],
  ['atmosphere.effect.set', 'Informe o efeito.'],
  ['atmosphere.audio.set', 'Informe o áudio.'],
])('%s answers null as it answers a payload missing its fields', async (event, message) => {
  const client = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  for (const payload of [null, {}]) {
    const refused = waitForEvent<{ message: string }>(client, 'error');
    client.emit(event, payload);
    expect(await refused).toEqual({ message });
  }
  client.disconnect();
});

it('leaves the checks that come before the payload first', async () => {
  const client = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
  const refused = waitForEvent<{ message: string }>(client, 'error');
  client.emit('initiative.add', null);
  expect(await refused).toEqual({ message: GM_ONLY });
  client.disconnect();
});

it('leaves an object, a list and an acknowledgement sent alone as they came, and keeps one that follows', () => {
  const ack = () => undefined;
  const given = (...packet: unknown[]) => { givePayload(packet); return packet; };
  expect(given('e', { a: 1 })).toEqual(['e', { a: 1 }]);
  expect(given('e', [1])).toEqual(['e', [1]]);
  expect(given('e', ack)).toEqual(['e', ack]);
  expect(given('e', null, ack)).toEqual(['e', {}, ack]);
  expect(given('e')).toEqual(['e', {}]);
});
