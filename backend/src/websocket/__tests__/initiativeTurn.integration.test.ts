/**
 * The GM's turn controls sent twice: Next says which turn it advances from,
 * so a double click moves one turn, and Start does not restart a running fight.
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
const entry = (tokenId: string): CombatantEntry =>
  ({ tokenId, mapId: 'm', name: tokenId, imageUrl: '', initiative: 1, hp: null, type: 'npc', disposition: null, characterId: null });

let server: WsTestServer;
let gmId: string;
let campaignId: string;
let gm: Client;

const now = () => { const s = getState(campaignId); return `${s.round}:${s.currentTokenId}`; };
/** Everything sent before has been handled once this is answered. */
const settled = async () => { const pong = waitForEvent(gm, 'pong'); gm.emit('ping'); await pong; };
/** Next reads who is down first, so it is not over when a later message is answered. */
const comesTo = async (turn: string) => {
  for (let i = 0; i < 100 && now() !== turn; i += 1) await new Promise((r) => setTimeout(r, 20));
  expect(now()).toBe(turn);
};
const fight = (over: Partial<{ active: boolean; round: number; currentTokenId: string | null }> = {}) =>
  setState(campaignId, { active: true, round: 1, currentTokenId: 'fig', combatants: ['fig', 'rog', 'cle'].map(entry), ...over });

beforeAll(async () => {
  gmId = (await createTestUser({ email: `turn-${runId}@test.cozyvtt.local`, displayName: 'Turn GM' })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Turn ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

afterAll(async () => {
  gm?.disconnect();
  clearState(campaignId);
  await server?.close();
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

describe('initiative.next', () => {
  it('sent twice from the same turn advances one turn', async () => {
    fight();
    const from = { round: 1, currentTokenId: 'fig' };
    gm.emit('initiative.next', from);
    gm.emit('initiative.next', from);
    await comesTo('1:rog');
    await new Promise((r) => setTimeout(r, 300));
    expect(now()).toBe('1:rog');
  });

  it('tells rounds apart when the same combatant is up again', async () => {
    fight({ round: 2 });
    gm.emit('initiative.next', { round: 1, currentTokenId: 'fig' });
    await settled();
    expect(now()).toBe('2:fig');
    gm.emit('initiative.next', { round: 2, currentTokenId: 'fig' });
    await comesTo('2:rog');
  });

  it('that says no turn advances each time, as before', async () => {
    fight();
    gm.emit('initiative.next');
    gm.emit('initiative.next', null);
    await comesTo('1:cle');
  });
});

describe('initiative.start', () => {
  it('during a fight is refused and leaves the round and turn alone', async () => {
    fight({ round: 3, currentTokenId: 'cle' });
    const refused = waitForEvent<{ message: string }>(gm, 'error');
    gm.emit('initiative.start');
    expect((await refused).message).toBe('O combate já começou.');
    expect(now()).toBe('3:cle');
  });

  it('starts one that is not running', async () => {
    fight({ active: false, round: 0, currentTokenId: null });
    gm.emit('initiative.start');
    await comesTo('1:fig');
  });

  describe('with creatures at 0 hit points', () => {
    let mapId: string;
    const down = async (...ids: string[]) => {
      const tokens = ['fig', 'rog', 'cle'].map((id) => ({
        id, characterId: null, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
        controlledBy: null, rotation: 0, conditions: [], metadata: {}, type: 'npc', hp: { current: ids.includes(id) ? 0 : 7, max: 7, temp: 0 },
      }));
      mapId = (await prisma.map.create({ data: { campaignId, name: 'Down', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, annotations: [], tokens } })).id;
      fight({ active: false, round: 0, currentTokenId: null });
      const state = getState(campaignId);
      setState(campaignId, { ...state, combatants: state.combatants.map((c) => ({ ...c, mapId })) });
    };

    it.each(['initiative.start', 'initiative.roll_missing'])('%s begins with the first who can act', async (event) => {
      await down('fig');
      gm.emit(event, { start: true });
      await comesTo('1:rog');
      // Passed over, it waits for the next round though healed.
      expect(getState(campaignId).acted).toEqual(['fig', 'rog']);
    });

    it('begins with the first when all are down', async () => {
      await down('fig', 'rog', 'cle');
      gm.emit('initiative.start');
      await comesTo('1:fig');
    });
  });
});
