/**
 * character.hitdice.spend: one hit die is rolled, healed and taken off its
 * pool by the server, in one request, wherever it is spent from. The roll goes
 * in the dice history. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers } from '../../__tests__/helpers/db';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { HIT_DIE_IN_COMBAT } from '../../services/hitDie';
import { NO_CHARACTER } from '../../services/gmNotice';
import { toJson } from '../../utils/prisma-json';
import { clearState, setState } from '../initiativeState';

jest.setTimeout(60000);

type Answer = { ok: boolean; id?: string; error?: string };
type Roll = { id: string; characterName: string; expression: string; result: number; purpose: string; secret: boolean };
type Stored = { hp: { current: number; maximum: number; temporary: number }; hitDice: { remaining: number }[] };

let server: WsTestServer;
let ids: Record<'gm' | 'ana' | 'bia', string>;
let campaignId: string;
let mapId: string;
let hiddenMapId: string;
let anaChar: string;
let sockets: Record<keyof typeof ids, ClientSocket>;

const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
const sheet = (over: object = {}) => ({
  characterName: 'Ana', class: 'Guerreiro', level: 3,
  stats: { strength: stat(10), dexterity: stat(10), constitution: stat(14), intelligence: stat(10), wisdom: stat(10), charisma: stat(10) },
  hp: { current: 5, maximum: 100, temporary: 0 },
  hitDice: [{ class: 'Guerreiro', die: '1d10', maximum: 3, remaining: 3 }],
  inventory: [], ...over,
});
const token = (over: object = {}) => ({
  id: 't1', characterId: anaChar, name: 'Ana', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, ...over,
});
const setSheet = (data: object) => prisma.character.update({ where: { id: anaChar }, data: { data: toJson(data) } });
const setTokens = (id: string, ...tokens: object[]) => prisma.map.update({ where: { id }, data: { tokens: toJson(tokens) } });
const stored = async () => (await prisma.character.findUniqueOrThrow({ where: { id: anaChar } })).data as unknown as Stored;
const rolls = () => prisma.diceRoll.findMany({ where: { campaignId } });
const spend = (who: keyof typeof ids, over: object = {}): Promise<Answer> =>
  sockets[who].timeout(5000).emitWithAck('character.hitdice.spend', { characterId: anaChar, index: 0, ...over });
const settle = () => new Promise((r) => setTimeout(r, 400));

/** The rolls each socket is sent from now on. */
function listen(): Record<keyof typeof ids, Roll[]> {
  const seen = { gm: [], ana: [], bia: [] } as Record<keyof typeof ids, Roll[]>;
  for (const who of Object.keys(sockets) as (keyof typeof ids)[]) {
    sockets[who].onAny((event: string, data: Roll) => { if (event.startsWith('dice.')) seen[who].push(data); });
  }
  return seen;
}

beforeAll(async () => {
  const names = ['gm', 'ana', 'bia'] as const;
  const users = await Promise.all(names.map((n) => createTestUser({ displayName: `Hit die ${n}` })));
  ids = Object.fromEntries(names.map((n, i) => [n, users[i].id])) as typeof ids;
  campaignId = (await createTestCampaign(ids.gm, { name: `Hit dice ${randomUUID().slice(0, 8)}`, gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: names.map((n) => ({ userId: ids[n], campaignId, role: n === 'gm' ? 'GM' as const : 'PLAYER' as const, characterIds: [] })),
  });
  anaChar = (await prisma.character.create({ data: { userId: ids.ana, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Ana', data: {} } })).id;
  const map = (name: string) => prisma.map.create({ data: { name, campaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [], tokens: [] } });
  mapId = (await map('On screen')).id;
  hiddenMapId = (await map('Being prepared')).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  const open = async (who: keyof typeof ids) => [who, await server.connectAndAuth(await server.loginAs(ids[who]), campaignId)] as const;
  sockets = Object.fromEntries([await open('gm'), await open('ana'), await open('bia')]) as typeof sockets;
});

beforeEach(async () => {
  clearState(campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId } });
  await setTokens(mapId);
  await setTokens(hiddenMapId);
  await setSheet(sheet());
  for (const s of Object.values(sockets)) s.offAny();
});

afterAll(async () => {
  clearState(campaignId);
  for (const s of Object.values(sockets ?? {})) s.disconnect();
  await server.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers(Object.values(ids));
  await prisma.$disconnect();
});

describe('character.hitdice.spend', () => {
  it('rolls once, heals what it rolled and takes one die off the pool', async () => {
    const seen = listen();
    const answer = await spend('ana', { purpose: 'Gastar um dado de vida (Guerreiro)' });
    expect(answer).toEqual({ ok: true, id: expect.any(String) });
    await settle();
    const [roll, ...others] = await rolls();
    expect(others).toEqual([]);
    expect(roll).toMatchObject({ id: answer.id, expression: '1d10+2', characterName: 'Ana', purpose: 'Gastar um dado de vida (Guerreiro)', secret: false });
    expect(roll.result).toBeGreaterThanOrEqual(3);
    const now = await stored();
    expect(now.hp.current).toBe(5 + roll.result);
    expect(now.hitDice[0].remaining).toBe(2);
    for (const who of ['gm', 'ana', 'bia'] as const) expect(seen[who]).toMatchObject([{ id: answer.id, result: roll.result }]);
  });

  it('tells the table the new hit points and the sheet', async () => {
    const heard: string[] = [];
    sockets.bia.onAny((event: string) => { heard.push(event); });
    await spend('ana');
    await settle();
    expect(heard).toEqual(expect.arrayContaining(['character.updated', 'character.hp.updated', 'dice.rolled']));
  });

  it('stops at the maximum', async () => {
    await setSheet(sheet({ hp: { current: 99, maximum: 100, temporary: 0 } }));
    expect((await spend('ana')).ok).toBe(true);
    expect((await stored()).hp.current).toBe(100);
  });

  it('heals nothing, and takes nothing away, on a total below 0', async () => {
    await setSheet(sheet({ stats: { constitution: stat(1) }, hitDice: [{ class: 'Mago', die: '1d4', maximum: 3, remaining: 3 }] }));
    expect((await spend('ana')).ok).toBe(true);
    expect(await stored()).toMatchObject({ hp: { current: 5 }, hitDice: [{ remaining: 2 }] });
  });

  it('spends the last die once when it is asked for twice at once', async () => {
    await setSheet(sheet({ hitDice: [{ class: 'Guerreiro', die: '1d10', maximum: 3, remaining: 1 }] }));
    const answers = await Promise.all([spend('ana'), spend('ana')]);
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.find((a) => !a.ok)?.error).toBe('Não restam dados de vida para gastar.');
    const [roll, ...others] = await rolls();
    expect(others).toEqual([]);
    expect(await stored()).toMatchObject({ hp: { current: 5 + roll.result }, hitDice: [{ remaining: 0 }] });
  });

  it('is refused in a fight, as a rest is, and keeps the die', async () => {
    setState(campaignId, { active: true, round: 1, currentTokenId: null, combatants: [] });
    expect(await spend('ana')).toEqual({ ok: false, error: HIT_DIE_IN_COMBAT });
    expect(await stored()).toMatchObject({ hp: { current: 5 }, hitDice: [{ remaining: 3 }] });
    expect(await rolls()).toEqual([]);
  });

  it('keeps the die when it cannot be read', async () => {
    await setSheet(sheet({ hitDice: [{ class: 'Guerreiro', die: 'dez', maximum: 3, remaining: 3 }] }));
    expect((await spend('ana')).ok).toBe(false);
    expect((await stored()).hitDice[0].remaining).toBe(3);
    expect(await rolls()).toEqual([]);
  });

  it('names an obscured token to the roller alone', async () => {
    await setTokens(mapId, token({ name: 'Ana', obscured: true, controlledBy: ids.ana }));
    const seen = listen();
    expect((await spend('ana', { token: { tokenId: 't1', mapId } })).ok).toBe(true);
    await settle();
    expect(seen.ana[0].characterName).toBe('Ana');
    expect(seen.bia[0].characterName).toBe('criatura desconhecida');
    expect((await rolls())[0].characterName).toBe('criatura desconhecida');
  });

  it('is a secret roll from a map the table is not on, which only the GM may spend from', async () => {
    await setTokens(hiddenMapId, token());
    const asked = { token: { tokenId: 't1', mapId: hiddenMapId } };
    expect(await spend('ana', asked)).toEqual({ ok: false, error: NO_CHARACTER });
    expect((await stored()).hitDice[0].remaining).toBe(3);
    const seen = listen();
    expect((await spend('gm', asked)).ok).toBe(true);
    await settle();
    expect(seen.gm).toHaveLength(1);
    expect([...seen.ana, ...seen.bia]).toEqual([]);
    expect((await rolls())[0].secret).toBe(true);
  });

  it('answers another player with the refusal, and changes nothing', async () => {
    expect(await spend('bia')).toEqual({ ok: false, error: 'Você não tem permissão para gastar os dados de vida deste personagem.' });
    expect((await stored()).hitDice[0].remaining).toBe(3);
  });
});
