/**
 * Hit points saved as 0 end the concentration, as damage does: on the sheet
 * route a D&D 5e character's `concentratingOn` and the mark on its tokens, on
 * the token route the mark of a creature with no sheet. Requires PostgreSQL
 * at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { readTokens } from '../../utils/prisma-json';

const app = createTestApp();
const SPELL = { name: 'Teia inventada' };

const ability = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
const sheet = (current: number) => ({
  characterName: 'Aldra', playerName: 'P', class: 'Mago', level: 3, race: 'Humana', proficiencyBonus: 2,
  stats: { strength: ability(10), dexterity: ability(10), constitution: ability(10), intelligence: ability(16), wisdom: ability(10), charisma: ability(10) },
  hp: { maximum: 20, current, temporary: 0 },
  concentratingOn: SPELL,
});
const token = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  rotation: 0, metadata: {}, type: 'npc', conditions: ['Blessed', 'Concentrating'], ...over,
});

let gmId: string;
let campaignId: string;
let mapId: string;
let characterId: string;
let gm: ReturnType<typeof request.agent>;

const stored = async (): Promise<Record<string, unknown>> =>
  (await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data as Record<string, unknown>;
const conditionsOf = async (id: string) =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens).find((t) => t.id === id)?.conditions;
const save = (data: object) => gm.put(`/api/characters/${characterId}`).send({ data });
const saveToken = (id: string, changes: object) => gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/${id}`).send(changes);

beforeAll(async () => {
  const user = await createTestUser({ isApproved: true });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Zero hp', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.create({ data: { campaignId, userId: gmId, role: 'GM', characterIds: [] } });
  characterId = (await prisma.character.create({ data: { userId: gmId, campaignId, name: 'Aldra', gameSystem: 'FIFTH_EDITION', data: sheet(20) } })).id;
  mapId = (await prisma.map.create({ data: { campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50, annotations: [], tokens: [] } })).id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

beforeEach(async () => {
  await prisma.character.update({ where: { id: characterId }, data: { data: sheet(20) } });
  await prisma.map.update({
    where: { id: mapId },
    data: { tokens: [token('hero', { characterId, type: 'player' }), token('beast', { hp: { current: 9, max: 9, temp: 0 } })] },
  });
});

afterAll(async () => {
  await prisma.character.deleteMany({ where: { id: characterId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe('a sheet saved at 0 hit points', () => {
  it('ends the concentration and takes the mark off the tokens', async () => {
    const res = await save(sheet(0));
    expect(res.status).toBe(200);
    expect(res.body.character.data.concentratingOn).toBeNull();
    expect((await stored()).concentratingOn).toBeNull();
    expect(await conditionsOf('hero')).toEqual(['Blessed']);
    expect(await conditionsOf('beast')).toEqual(['Blessed', 'Concentrating']);
  });

  it('keeps it above 0', async () => {
    expect((await save(sheet(1))).status).toBe(200);
    expect((await stored()).concentratingOn).toEqual(SPELL);
    expect(await conditionsOf('hero')).toEqual(['Blessed', 'Concentrating']);
  });
});

describe('a token saved at 0 hit points', () => {
  it('loses the mark, even sent again in the same save', async () => {
    const res = await saveToken('beast', { hp: { current: 0, max: 9, temp: 0 }, conditions: ['Blessed', 'Concentrating'] });
    expect(res.status).toBe(200);
    expect(await conditionsOf('beast')).toEqual(['Blessed']);
  });

  it('keeps it above 0, and when the save is not about hit points', async () => {
    expect((await saveToken('beast', { hp: { current: 4, max: 9, temp: 0 } })).status).toBe(200);
    expect(await conditionsOf('beast')).toEqual(['Blessed', 'Concentrating']);
    expect((await saveToken('beast', { hp: { current: 0, max: 9, temp: 0 } })).status).toBe(200);
    expect((await saveToken('beast', { conditions: ['Concentrating'] })).status).toBe(200);
    expect(await conditionsOf('beast')).toEqual(['Concentrating']);
  });
});
