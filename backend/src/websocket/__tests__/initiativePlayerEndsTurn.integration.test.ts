/**
 * A player ends their own turn: initiative.next is taken from the player of the
 * combatant whose turn it is (its token's controller, or its character's
 * owner) and from the GM, and from nobody else.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { PLAYER_NEXT_CEILING } from '../shared';
import { clearState, freshSpend, getState, setState, type CombatantEntry } from '../initiativeState';
import { createTestUser } from '../../__tests__/helpers/db';

jest.setTimeout(20000);

type Client = Awaited<ReturnType<WsTestServer['connectAndAuth']>>;
const runId = randomUUID().slice(0, 8);

let server: WsTestServer;
let campaignId: string;
let mapId: string;
let characterId: string;
const users: Record<string, string> = {};
const clients: Record<string, Client> = {};

const entry = (tokenId: string, initiative: number): CombatantEntry =>
  ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null });
const now = () => { const s = getState(campaignId); return `${s.round}:${s.currentTokenId}`; };
const refusalOf = async (who: Client, payload?: unknown) => {
  const refused = waitForEvent<{ message: string }>(who, 'error');
  who.emit('initiative.next', payload);
  return (await refused).message;
};
/** Wait until the turn is no longer the one it was when this was sent. */
const ends = async (who: Client, payload: unknown) => {
  const before = now();
  who.emit('initiative.next', payload);
  for (let i = 0; i < 100 && now() === before; i += 1) await new Promise((r) => setTimeout(r, 20));
  expect(now()).not.toBe(before);
};
/** cle is Ana's by control, rog Ana's by its character, gob the GM's, war Beto's. */
const fight = (currentTokenId: string, round = 1) => setState(campaignId, {
  active: true, round, currentTokenId, combatants: [entry('cle', 20), entry('rog', 15), entry('gob', 10), entry('war', 5)],
});

beforeAll(async () => {
  for (const name of ['gm', 'ana', 'beto', 'esp']) {
    users[name] = (await createTestUser({ email: `endturn-${name}-${runId}@test.cozyvtt.local`, displayName: name })).id;
  }
  campaignId = (await prisma.campaign.create({ data: { name: `End turn ${runId}`, ownerId: users.gm, vibeSettings: {} } })).id;
  for (const [name, role] of [['gm', 'GM'], ['ana', 'PLAYER'], ['beto', 'PLAYER'], ['esp', 'SPECTATOR']] as const) {
    await prisma.campaignMembership.create({ data: { userId: users[name], campaignId, role, characterIds: [] } });
  }
  characterId = (await prisma.character.create({
    data: { name: 'Rog', userId: users.ana, campaignId, gameSystem: 'FIFTH_EDITION', data: {} },
  })).id;
  const token = (id: string, over: object = {}) => ({
    id, characterId: null, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 },
    layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, ...over,
  });
  mapId = (await prisma.map.create({
    data: {
      name: 'M', campaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [],
      tokens: [
        token('cle', { controlledBy: users.ana }), token('rog', { characterId }), token('gob'),
        // A spectator still named on a token from before a demotion.
        token('war', { controlledBy: users.beto }), token('old', { controlledBy: users.esp }),
      ],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  for (const name of ['gm', 'ana', 'beto', 'esp']) clients[name] = await server.connectAndAuth(await server.loginAs(users[name]), campaignId);
});

afterAll(async () => {
  for (const c of Object.values(clients)) c.disconnect();
  clearState(campaignId);
  await server?.close();
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.$disconnect();
});

describe('a turn that would go to a creature at 0 hit points', () => {
  const give = async (hp: Record<string, object | undefined>, data: object = {}) => {
    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    const tokens = (map.tokens as { id: string }[]).map((t) => ({ ...t, hp: hp[t.id] }));
    await prisma.map.update({ where: { id: mapId }, data: { tokens } });
    await prisma.character.update({ where: { id: characterId }, data: { data } });
  };
  const DOWN = { current: 0, max: 7, temp: 0 };
  afterAll(() => give({}));

  it('goes on to the next one, and comes back once it is healed', async () => {
    await give({ gob: DOWN });
    fight('rog');
    await ends(clients.gm, undefined);
    expect(now()).toBe('1:war');
    await give({ gob: { ...DOWN, current: 1 } });
    fight('rog');
    await ends(clients.gm, undefined);
    expect(now()).toBe('1:gob');
  });

  it('goes to a player\'s character at 0, for its death saves', async () => {
    await give({}, { hp: { maximum: 9, current: 0, temporary: 0 } });
    fight('cle');
    await ends(clients.ana, { round: 1, currentTokenId: 'cle' });
    expect(now()).toBe('1:rog');
  });

  it('goes on when the acting one is removed from the order', async () => {
    await give({ gob: DOWN });
    fight('rog');
    clients.gm.emit('initiative.remove', { tokenId: 'rog' });
    for (let i = 0; i < 100 && now() === '1:rog'; i += 1) await new Promise((r) => setTimeout(r, 20));
    expect(now()).toBe('1:war');
  });
});

describe('initiative.next from a player', () => {
  it('ends the turn of a token they control, with the effects of the GM\'s next', async () => {
    fight('cle');
    setState(campaignId, { ...getState(campaignId), spend: { cle: { ...freshSpend(), oncePerTurn: ['x'] }, rog: { ...freshSpend(), action: true } } });
    await ends(clients.ana, { round: 1, currentTokenId: 'cle' });
    expect(now()).toBe('1:rog');
    expect(getState(campaignId).spend.rog.action).toBe(false);
    expect(getState(campaignId).spend.cle.oncePerTurn).toEqual([]);
  });

  it('ends the turn of a token bound to their character', async () => {
    fight('rog');
    await ends(clients.ana, { round: 1, currentTokenId: 'rog' });
    expect(now()).toBe('1:gob');
  });

  it('opens a new round when theirs was the last turn', async () => {
    fight('war');
    await ends(clients.beto, { round: 1, currentTokenId: 'war' });
    expect(now()).toBe('2:cle');
  });

  it('sent twice ends one turn, even when the next one is theirs too', async () => {
    fight('cle');
    clients.ana.emit('initiative.next', { round: 1, currentTokenId: 'cle' });
    await ends(clients.ana, { round: 1, currentTokenId: 'cle' });
    // Both are in the database at once; time for the second to come back too.
    await new Promise((r) => setTimeout(r, 500));
    expect(now()).toBe('1:rog');
  });

  it('is refused on somebody else\'s turn, and moves nothing', async () => {
    fight('cle');
    expect(await refusalOf(clients.beto, { round: 1, currentTokenId: 'cle' })).toBe('Não é a sua vez.');
    fight('gob');
    expect(await refusalOf(clients.ana, { round: 1, currentTokenId: 'gob' })).toBe('Não é a sua vez.');
    expect(now()).toBe('1:gob');
  });

  it('must say which turn it ends', async () => {
    fight('cle');
    expect(await refusalOf(clients.ana)).toBe('Informe o turno que termina.');
    expect(await refusalOf(clients.ana, { currentTokenId: 'cle' })).toBe('Informe o turno que termina.');
    expect(now()).toBe('1:cle');
  });

  it('is refused to a spectator, even one a token still names', async () => {
    setState(campaignId, { active: true, round: 1, currentTokenId: 'old', combatants: [entry('old', 9), entry('gob', 3)] });
    await refusalOf(clients.esp, { round: 1, currentTokenId: 'old' });
    expect(now()).toBe('1:old');
  });

  it('leaves the GM free to end any turn', async () => {
    fight('cle');
    await ends(clients.gm, { round: 1, currentTokenId: 'cle' });
    expect(now()).toBe('1:rog');
  });

  it('about a turn that is over reads nothing from the database', async () => {
    fight('rog');
    const read = jest.spyOn(prisma.map, 'findFirst');
    clients.beto.emit('initiative.next', { round: 1, currentTokenId: 'war' });
    // The answer to this one comes after the one above was handled.
    await refusalOf(clients.beto);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(now()).toBe('1:rog');
  });

  // Last: it spends the budget of the member who sends.
  it('has a ceiling of its own, well under the GM\'s', async () => {
    fight('cle');
    const told: string[] = [];
    clients.beto.on('error', (e: { message: string }) => told.push(e.message));
    for (let i = 0; i < 2 * PLAYER_NEXT_CEILING.windows[0].limit; i += 1) clients.beto.emit('initiative.next');
    await new Promise((r) => setTimeout(r, 300));
    expect(told.filter((m) => m === 'Informe o turno que termina.').length).toBeLessThanOrEqual(PLAYER_NEXT_CEILING.windows[0].limit);
    expect(told.filter((m) => m === PLAYER_NEXT_CEILING.refusal)).toHaveLength(1);
    expect(now()).toBe('1:cle');
  });
});
