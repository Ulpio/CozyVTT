/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and socket payloads are JSON read loosely */
/**
 * What the table is sent when an item effect fires by itself: damage the GM
 * deals by hand, an action's damage, the start of a turn, and `effect.answer`.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { backgroundWork } from '../../utils/backgroundWork';
import * as common from '../../services/actionResolver/common';
import { prisma as serverPrisma } from '../../config/database';
import { announceMessage, announceUpdate } from '../cardMessages';
import { getSocketInstance } from '../utils';
import { clearState, flushCombatWrites, getState, setState } from '../initiativeState';

jest.setTimeout(30000);

const app = createTestApp();
const SHEET = resolve(__dirname, '../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets/guerreiro.json');
let server: WsTestServer;
let gmId: string, gmEmail: string, p1Id: string, p2Id: string;
let campaignId: string, mapId: string, heroId: string;
let gm: ClientSocket, p1: ClientSocket, p2: ClientSocket;
/** Every card each reader was sent, posted or changed, in order. */
const got: Record<'gm' | 'p1' | 'p2', { event: string; id: string; type?: string; metadata: any }[]> = { gm: [], p1: [], p2: [] };

const heal = (amount: string) => ({ do: 'heal', amount, temporary: false });
const effect = (id: string, on: string, action: object, over: object = {}) => ({ id, when: { on }, if: [], do: action, limit: { kind: 'always' }, ...over });
const charges = { limit: { kind: 'charges', max: 1, recharge: 'long' } };

/** The hero wearing a ring that does this. */
async function wears(...effects: object[]): Promise<void> {
  const { id } = await prisma.campaignItem.create({ data: { campaignId, createdById: gmId, name: 'Anel de Seiva', kind: 'ring', rarity: 'uncommon', effects } as any });
  await prisma.character.update({
    where: { id: heroId },
    data: {
      data: {
        ...JSON.parse(readFileSync(SHEET, 'utf8')), hp: { current: 20, maximum: 40, temporary: 0 },
        attacks: [{ name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente' }],
        inventory: [{ id: 'ring', name: 'Anel', quantity: 1, slot: 'ring1', equipped: true, campaignItemId: id }],
      } as any,
    },
  });
}
const sheetOf = async () => (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any;
/** Waits for `cards` messages to have reached the GM's page, on a busy machine too, then for anything more to come. */
const settled = async (cards = 0) => {
  const start = Date.now();
  while (got.gm.length < cards && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 400));
  await backgroundWork.finished();
};
const ask = (who: ClientSocket, event: string, ...payload: unknown[]) => who.timeout(5000).emitWithAck(event, ...payload);
const token = (over: object) => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

const tokensOf = (goblin: object = {}) => [
  token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }),
  token({
    id: 'goblin', name: 'Goblin', position: { x: 11, y: 10 }, type: 'npc', hp: { current: 90, max: 90, temp: 0 },
    statBlock: { ac: 10, hpMax: 90, abilities: {}, creatureType: 'Morto-vivo Médio', actions: [{ name: 'Nuvem', description: 'Ataque Corpo-a-Corpo com Arma: +40 para atingir, alcance 1,5 m, um alvo. Acerto: 3 (1d4 + 1) de dano cortante.' }] },
    ...goblin,
  }),
];

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2'].map((n) => createTestUser({ displayName: `Triggers ws ${n}` })));
  [gmId, p1Id, p2Id] = users.map((u) => u.id);
  gmEmail = users[0].email;
  campaignId = (await createTestCampaign(gmId, { name: 'Triggers ws', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [[gmId, 'GM'], [p1Id, 'PLAYER'], [p2Id, 'PLAYER']].map(([userId, role]) => ({ userId, campaignId, role: role as 'GM' | 'PLAYER', characterIds: [] })),
  });
  heroId = (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Heroína', data: {} } })).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 40, height: 40, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [],
      tokens: tokensOf() as any,
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  const connect = async (id: string, who: keyof typeof got) => {
    const s = await server.connectAndAuth(await server.loginAs(id), campaignId);
    for (const event of ['chat.message', 'chat.message.updated']) s.on(event, (m: any) => got[who].push({ event, ...m }));
    return s;
  };
  gm = await connect(gmId, 'gm');
  p1 = await connect(p1Id, 'p1');
  p2 = await connect(p2Id, 'p2');
});

beforeEach(async () => {
  clearState(campaignId);
  await prisma.message.deleteMany({ where: { campaignId } });
  await prisma.map.update({ where: { id: mapId }, data: { tokens: tokensOf() as any } });
  for (const list of Object.values(got)) list.length = 0;
});

afterAll(async () => {
  for (const s of [gm, p1, p2]) s?.close();
  clearState(campaignId);
  await flushCombatWrites();
  await server?.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, p1Id, p2Id]);
  await prisma.$disconnect();
});

describe('damage dealt by hand', () => {
  it('by the GM fires, on the character\'s hit points; healing and the player\'s own change do not', async () => {
    await wears(effect('h', 'takeDamage', heal('2')));
    p1.emit('character.hp.update', { characterId: heroId, delta: -5 });
    gm.emit('character.hp.update', { characterId: heroId, delta: 1 });
    await settled();
    expect([(await sheetOf()).hp.current, got.p1.length]).toEqual([16, 0]);
    gm.emit('character.hp.update', { characterId: heroId, delta: -5 });
    await settled(1);
    expect((await sheetOf()).hp.current).toBe(13);
    expect(got.p2).toMatchObject([{ event: 'chat.message', metadata: { kind: 'action', actionName: 'Anel de Seiva', targets: [{ tokenId: 'hero', healing: 2 }] } }]);
  });

  it('on the sheet the GM saves fires; not with another maximum', async () => {
    await wears(effect('h', 'takeDamage', heal('2')));
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: gmEmail, password: TEST_PASSWORD }).expect(200);
    const { body } = await agent.get(`/api/characters/${heroId}`).expect(200);
    const save = (hp: object) => agent.put(`/api/characters/${heroId}`).send({ data: { ...body.character.data, hp } });
    const first = await save({ current: 12, maximum: 40, temporary: 0 });
    expect(first.status).toBe(200);
    await settled(1);
    expect((await sheetOf()).hp.current).toBe(14);
    await save({ current: 5, maximum: 30, temporary: 0 }).expect(200);
    await settled();
    expect((await sheetOf()).hp.current).toBe(5);
  });
});

describe('effect.answer', () => {
  it('answers a question on an action\'s card, the changed card and the new one going to each reader as they may read them', async () => {
    await wears(effect('t', 'takeDamage', { do: 'extraDamage', dice: '1d4', damageType: 'piercing' }, charges));
    // An 11 on the d20: the goblin hits.
    const dice = jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const { messageId } = await ask(gm, 'action.resolve', { mapId, actorTokenId: 'goblin', actionId: 'npc:actions:0', targetTokenId: 'hero', mode: 'normal' });
    await settled(2);
    dice.mockRestore();
    // The action first, then its question.
    expect(got.p1.map((m) => m.event)).toEqual(['chat.message', 'chat.message.updated']);
    const [prompt] = got.p1[1].metadata.prompts;
    expect(prompt).toEqual({ id: expect.any(String), characterId: heroId, itemName: 'Anel de Seiva', effect: expect.any(Object), status: 'open' });
    // Nothing changed for who does not read the question.
    expect(got.p2.map((m) => m.event)).toEqual(['chat.message']);

    expect(await ask(p2, 'effect.answer', { messageId, promptId: prompt.id, use: true })).toMatchObject({ ok: false, error: 'Not your token' });
    expect(await ask(p1, 'effect.answer', { messageId, promptId: prompt.id })).toMatchObject({ ok: false });
    expect(await ask(p1, 'effect.answer', { messageId, promptId: prompt.id, use: true })).toEqual({ ok: true, status: 'used' });
    await settled();
    expect(got.p1.slice(2)).toMatchObject([
      { event: 'chat.message.updated', id: messageId, metadata: { prompts: [{ status: 'used' }] } },
      { event: 'chat.message', metadata: { targets: [{ tokenId: 'goblin' }] } },
    ]);
    expect(JSON.stringify([got.p1, got.p2])).not.toMatch(/"(undo|asked|triggered|trigger)"/);
    expect(await ask(p1, 'effect.answer', { messageId, promptId: prompt.id, use: false })).toMatchObject({ ok: false, error: 'Essa pergunta já foi respondida.' });

    // The GM's undo of the action tells of both cards.
    await ask(gm, 'action.undo', { messageId });
    await settled();
    expect(got.p1.slice(4).map((m) => [m.event, m.metadata.undoneAt !== undefined])).toEqual([['chat.message.updated', true], ['chat.message.updated', true]]);
  });
});

describe('what a player is sent of a question', () => {
  /** The hero brings the masked goblin down: an undead, which its player must not learn. */
  const kill = async () => {
    await prisma.map.update({ where: { id: mapId }, data: { tokens: tokensOf({ obscured: true, hp: { current: 1, max: 90, temp: 0 } }) as any } });
    const dice = jest.spyOn(Math, 'random').mockReturnValue(0.9);
    const { messageId, error } = await ask(p1, 'action.resolve', { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'goblin', mode: 'normal' });
    await settled(2);
    dice.mockRestore();
    expect(error).toBeUndefined();
    return messageId as string;
  };

  it.each([false, true])('the GM alone may read is nothing, asked or answered (%s)', async (use) => {
    await wears(effect('k', 'kill', heal('5'), { ...charges, if: [{ is: 'targetCreatureType', creatureType: 'undead' }] }));
    const messageId = await kill();
    expect(got.gm.map((m) => m.event)).toEqual(['chat.message', 'chat.message.updated']);
    expect([got.p1, got.p2].map((list) => list.map((m) => m.event))).toEqual([['chat.message'], ['chat.message']]);
    const [prompt] = got.gm[1].metadata.prompts;
    expect(await ask(gm, 'effect.answer', { messageId, promptId: prompt.id, use })).toMatchObject({ ok: true, status: use ? 'used' : 'declined' });
    await settled();
    expect(got.gm[2]).toMatchObject({ event: 'chat.message.updated', metadata: { prompts: [{ status: use ? 'used' : 'declined' }] } });
    expect([got.p1.length, got.p2.length]).toEqual([1, 1]);
  });

  it('is the card as it is stored when it is sent, not as it was when it asked', async () => {
    await wears(effect('k', 'kill', heal('5'), charges));
    const { announce } = common;
    // The player answers before the table is told of the question's change.
    const slow = jest.spyOn(common, 'announce').mockImplementation(async (...args) => {
      if (args[1].userId === '') {
        const asked = await prisma.message.findFirstOrThrow({ where: { campaignId } });
        await ask(p1, 'effect.answer', { messageId: asked.id, promptId: (asked.metadata as any).prompts[0].id, use: false });
      }
      await announce(...args);
    });
    try {
      await kill();
    } finally {
      slow.mockRestore();
    }
    expect(got.p1.pop()!.metadata.prompts).toMatchObject([{ status: 'declined' }]);
    expect(got.gm.pop()!.metadata.prompts).toMatchObject([{ status: 'declined' }]);
  });
});

describe('a card told late', () => {
  it.each([['its action', '', false], ['the answer', 'p1', true]])('is undone when it was undone before the table was told of %s', async (_what, teller, asks) => {
    await wears(effect('t', 'takeDamage', { do: 'extraDamage', dice: '1d4', damageType: 'piercing' }, asks ? charges : {}));
    const { announce } = common;
    let messageId = '';
    let undone = false;
    const slow = jest.spyOn(common, 'announce').mockImplementation(async (...args) => {
      const first = await prisma.message.findFirstOrThrow({ where: { campaignId }, orderBy: { createdAt: 'asc' } });
      if (!undone && args[1].userId === (teller && p1Id)) {
        undone = true;
        expect(await ask(gm, 'action.undo', { messageId: first.id })).toMatchObject({ ok: true });
      }
      await announce(...args);
    });
    const dice = jest.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      ({ messageId } = await ask(gm, 'action.resolve', { mapId, actorTokenId: 'goblin', actionId: 'npc:actions:0', targetTokenId: 'hero', mode: 'normal' }));
      await settled();
      if (asks) {
        const [prompt] = got.p1[1].metadata.prompts;
        expect(await ask(p1, 'effect.answer', { messageId, promptId: prompt.id, use: true })).toMatchObject({ ok: true, status: 'used' });
        await settled();
      }
    } finally {
      dice.mockRestore();
      slow.mockRestore();
    }
    expect(undone).toBe(true);
    for (const list of [got.p1, got.gm]) {
      const fired = list.filter((m) => m.id !== messageId);
      expect(fired.map((m) => m.event)).toContain('chat.message');
      expect(fired.pop()!.metadata.undoneAt).toBeDefined();
    }
  });

  it.each([['new', announceMessage], ['changed', announceUpdate]])('%s is not sent to a page that moves to another campaign while it is read', async (_what, tell) => {
    const other = (await createTestCampaign(p2Id, { name: 'Triggers ws other', gameSystem: 'FIFTH_EDITION' })).id;
    await prisma.campaignMembership.create({ data: { userId: p2Id, campaignId: other, role: 'GM', characterIds: [] } });
    const page = await server.connectAndAuth(await server.loginAs(p2Id), campaignId);
    const sent: any[] = [];
    for (const event of ['chat.message', 'chat.message.updated']) page.on(event, (m: any) => sent.push(m));
    const card = { kind: 'action', actor: { tokenId: 'goblin', name: 'Goblin' }, actionName: 'Nuvem', mode: 'normal', targets: [], undo: { hp: [] } };
    const { id } = await prisma.message.create({ data: { campaignId, userId: gmId, type: 'CHARACTER_ACTION', content: 'Goblin: Nuvem', metadata: card } });
    const read = serverPrisma.message.findUnique.bind(serverPrisma.message);
    const slow = jest.spyOn(serverPrisma.message, 'findUnique').mockImplementation(((args: any) => (async () => {
      const row = await read(args);
      const moved = new Promise((r) => page.once('authenticated', r));
      page.emit('authenticate', { campaignId: other });
      await moved;
      return row;
    })()) as any);
    try {
      await (tell as any)(getSocketInstance(), campaignId, id);
      await new Promise((r) => setTimeout(r, 200));
      expect(slow).toHaveBeenCalled();
      expect(sent).toEqual([]);
      expect(got.gm).toHaveLength(1);
    } finally {
      slow.mockRestore();
      page.close();
      await cleanupCampaigns([other]);
    }
  });
});

describe('the turn in the tracker', () => {
  it('fires as the hero\'s turn begins, once for a double click', async () => {
    await wears(effect('t', 'turnStart', heal('1')));
    const entry = (tokenId: string, initiative: number, characterId: string | null) => ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc' as const, disposition: null, characterId });
    setState(campaignId, { active: false, round: 0, currentTokenId: null, combatants: [entry('goblin', 20, null), entry('hero', 10, heroId)] });
    gm.emit('initiative.start');
    await settled();
    expect(got.gm).toEqual([]);
    const from = { round: 1, currentTokenId: 'goblin' };
    gm.emit('initiative.next', from);
    gm.emit('initiative.next', from);
    await settled(1);
    expect([getState(campaignId).currentTokenId, got.gm.length, (await sheetOf()).hp.current]).toEqual(['hero', 1, 21]);
    // Round 2, the goblin gone from the order: the turn passes to the hero.
    gm.emit('initiative.next', { round: 1, currentTokenId: 'hero' });
    gm.emit('initiative.remove', { tokenId: 'goblin' });
    await settled(2);
    expect([getState(campaignId).round, got.gm.length, (await sheetOf()).hp.current]).toEqual([2, 2, 22]);
  });

  it('fires when the token whose turn it was is deleted', async () => {
    await wears(effect('t', 'turnStart', heal('1')));
    const entry = (tokenId: string, initiative: number, characterId: string | null) => ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc' as const, disposition: null, characterId });
    setState(campaignId, { active: true, round: 1, currentTokenId: 'goblin', combatants: [entry('goblin', 20, null), entry('hero', 10, heroId)] });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: gmEmail, password: TEST_PASSWORD }).expect(200);
    expect((await agent.delete(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/goblin`)).status).toBeLessThan(300);
    await settled(1);
    expect([getState(campaignId).currentTokenId, got.p1.length, (await sheetOf()).hp.current]).toEqual(['hero', 1, 21]);
  });
});

describe('the GM\'s seat handed over', () => {
  /** Hands the seat to a member, as whoever holds it. */
  const seat = async (toId: string) => {
    const agent = request.agent(app);
    // The owner may always move the seat.
    await agent.post('/api/auth/login').send({ email: gmEmail, password: TEST_PASSWORD }).expect(200);
    await agent.put(`/api/campaigns/${campaignId}/gm`).send({ userId: toId }).expect(200);
    await settled();
    for (const list of Object.values(got)) list.length = 0;
  };
  afterEach(async () => {
    if ((await prisma.campaignMembership.findUniqueOrThrow({ where: { userId_campaignId: { userId: gmId, campaignId } } })).role !== 'GM') await seat(gmId);
  });
  const listed = async (who: ClientSocket) => {
    const answer: any = await ask(who, 'action.pendingSaves');
    expect(answer.ok).toBe(true);
    return answer.pending.map((p: any) => p.messageId);
  };

  /** A question at the start of the hero's turn, which no player controls: whispered to the GM of the moment. */
  const whispered = async () => {
    await wears(effect('t', 'turnStart', heal('1'), charges));
    await prisma.character.update({ where: { id: heroId }, data: { userId: gmId } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: tokensOf().map((t: any) => (t.id === 'hero' ? { ...t, controlledBy: null } : t)) as any } });
    const entry = (tokenId: string, initiative: number, characterId: string | null) => ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc' as const, disposition: null, characterId });
    setState(campaignId, { active: true, round: 1, currentTokenId: 'goblin', combatants: [entry('goblin', 20, null), entry('hero', 10, heroId)] });
    gm.emit('initiative.next', { round: 1, currentTokenId: 'goblin' });
    await settled(1);
    const row = await prisma.message.findFirstOrThrow({ where: { campaignId } });
    expect(row).toMatchObject({ type: 'WHISPER', userId: gmId, recipientId: gmId });
    expect([got.gm.length, got.p1.length, got.p2.length]).toEqual([1, 0, 0]);
    return { messageId: row.id, promptId: (row.metadata as any).prompts[0].id as string };
  };
  afterEach(async () => { await prisma.character.update({ where: { id: heroId }, data: { userId: p1Id } }); });

  it.each([['used', true], ['declined', false]])('brings the new GM the questions whispered to the last one, and what becomes of them (%s)', async (status, use) => {
    const { messageId, promptId } = await whispered();
    expect([await listed(gm), await listed(p2)]).toEqual([[messageId], []]);
    await seat(p2Id);
    expect([await listed(gm), await listed(p1), await listed(p2)]).toEqual([[], [], [messageId]]);
    expect(await ask(gm, 'effect.answer', { messageId, promptId, use })).toMatchObject({ ok: false, error: 'Not your token' });
    expect(await ask(p2, 'effect.answer', { messageId, promptId, use })).toMatchObject({ ok: true, status });
    await settled();
    expect(got.p2[0]).toMatchObject({ event: 'chat.message.updated', id: messageId, metadata: { prompts: [{ status }] } });
    expect([got.gm, got.p1].map((list) => list.filter((m) => m.id === messageId))).toEqual([[], []]);
    expect(await listed(p2)).toEqual([]);
  });

  it('tells the new GM, and not the last one, that such a question was closed or undone', async () => {
    const { messageId, promptId } = await whispered();
    await seat(p2Id);
    // The character leaves the map.
    await prisma.map.update({ where: { id: mapId }, data: { tokens: [] } });
    expect(await ask(p2, 'effect.answer', { messageId, promptId, use: true })).toMatchObject({ ok: true, status: 'closed' });
    await settled();
    expect(await ask(p2, 'action.undo', { messageId })).toMatchObject({ ok: true });
    await settled();
    expect(got.p2.filter((m) => m.id === messageId).map((m) => [m.event, m.metadata.prompts[0].status, m.metadata.undoneAt !== undefined]))
      .toEqual([['chat.message.updated', 'closed', false], ['chat.message.updated', 'closed', true]]);
    expect([got.gm, got.p1]).toEqual([[], []]);
  });

  it('finds the questions stored while the campaign had no GM', async () => {
    const { messageId } = await whispered();
    await prisma.message.update({ where: { id: messageId }, data: { userId: null, recipientId: null } });
    expect([await listed(gm), await listed(p2)]).toEqual([[messageId], []]);
    await seat(p2Id);
    expect([await listed(gm), await listed(p2)]).toEqual([[], [messageId]]);
  });

  it('shows the new GM nothing of the whispers between people, nor of the last GM\'s other cards', async () => {
    const card = { kind: 'action', actor: { tokenId: 'goblin', name: 'Goblin' }, actionName: 'Nuvem', mode: 'normal', targets: [], undo: { hp: [] } };
    const whisper = (data: object) => prisma.message.create({ data: { campaignId, type: 'WHISPER', userId: gmId, content: 'só para você', ...data } as any });
    const rows = [await whisper({ recipientId: p1Id }), await whisper({ recipientId: gmId, metadata: card })];
    await seat(p2Id);
    expect(await listed(p2)).toEqual([]);
    for (const { id } of rows) await announceUpdate(getSocketInstance(), campaignId, id);
    await settled();
    expect(got.p2).toEqual([]);
    expect(got.gm.map((m) => m.id)).toEqual(rows.map((r) => r.id));
    const agent = request.agent(app);
    const email = (await prisma.user.findUniqueOrThrow({ where: { id: p2Id } })).email;
    await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD }).expect(200);
    const { body } = await agent.get(`/api/campaigns/${campaignId}/messages`).expect(200);
    expect(JSON.stringify(body)).not.toContain('só para você');
  });
});
