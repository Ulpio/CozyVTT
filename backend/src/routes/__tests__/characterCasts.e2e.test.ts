/**
 * The spells in force on a sheet are what the table's casts made: a player's
 * save neither adds nor changes them, and a new or copied character has none.
 * What a character concentrates on may still be typed or dropped, and dropping
 * it ends what the cast gave. Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { heldCasts } from '../../rules/effects/spellBoons';
import { getBlankTemplate } from '../../utils/character-templates';
import { toJson } from '../../utils/prisma-json';

const app = createTestApp();
type Data = Record<string, unknown>;
const blank = (extra: Data = {}): Data => ({ ...(getBlankTemplate('FIFTH_EDITION').data as Data), characterName: 'Mara', ...extra });
const bless = { name: 'Bênção', compendiumRef: { bookId: 'b', slug: 'bencao' } };
const casts = {
  activeSpells: [{ id: 'arma', actionId: 'spell:b/arma', name: 'Arma', slotLevel: 2, lasts: 'fight' }],
  spellEffects: [{ castId: 'cast', casterId: 'c', slug: 'bencao', name: 'Bênção' }],
  concentratingOn: { ...bless, castId: 'cast', endsRound: 11 },
};
const forged = {
  activeSpells: [{ id: 'x', actionId: 'spell:b/raio', name: 'Raio', slotLevel: 9, lasts: 'rest' }],
  spellEffects: [{ castId: 'x', casterId: 'me', slug: 'escudo-arcano', name: 'Escudo' }],
};

let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;
let playerId: string;
let campaignId: string;
const userIds: string[] = [];

async function signedIn(displayName: string) {
  const user = await createTestUser({ displayName });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}
const stored = async (id: string) => (await prisma.character.findUniqueOrThrow({ where: { id } })).data as Data;
const character = async (data: Data) => (await prisma.character.create({ data: { userId: playerId, campaignId, name: 'Mara', gameSystem: 'FIFTH_EDITION', data: toJson(blank(data)) } })).id;
async function save(agent: typeof gm, id: string, data: Data) {
  expect((await agent.put(`/api/characters/${id}`).send({ data: blank(data) })).status).toBe(200);
  return stored(id);
}

beforeAll(async () => {
  const [g, p] = [await signedIn('GM'), await signedIn('Player')];
  gm = g.agent;
  player = p.agent;
  playerId = p.id;
  campaignId = (await createTestCampaign(g.id, { gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({ data: [
    { userId: g.id, campaignId, role: 'GM', characterIds: [] },
    { userId: p.id, campaignId, role: 'PLAYER', characterIds: [] },
  ] });
});

afterAll(async () => {
  await prisma.character.deleteMany({ where: { userId: { in: userIds } } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

it('keeps the casts as stored, whatever a player sends', async () => {
  const id = await character(casts);
  expect(await save(player, id, { ...forged, concentratingOn: { ...bless, castId: 'other', endsRound: 99 } })).toMatchObject(casts);
  // A sheet sent without them, as an older page does.
  expect(await save(player, id, { concentratingOn: bless })).toMatchObject(casts);
});

it('takes none from a player for a sheet with none', async () => {
  const data = await save(player, await character({}), { ...forged, concentratingOn: casts.concentratingOn });
  expect(data).not.toHaveProperty('activeSpells');
  expect(data).not.toHaveProperty('spellEffects');
  expect(data.concentratingOn).toEqual(bless);
});

it('lets a player drop a concentration or type another, which ends what the cast gave', async () => {
  const dropped = await save(player, await character(casts), { ...casts, concentratingOn: null });
  expect(dropped.concentratingOn).toBeNull();
  expect(heldCasts(dropped as never)).toEqual(new Set(['arma']));
  const typed = await save(player, await character(casts), { ...casts, concentratingOn: { name: 'Voo', castId: 'cast' } });
  expect(typed.concentratingOn).toEqual({ name: 'Voo' });
});

it('leaves them to the GM', async () => {
  expect(await save(gm, await character(casts), { concentratingOn: null, activeSpells: [], spellEffects: [] })).toMatchObject({ activeSpells: [], spellEffects: [] });
});

it('starts a new or copied character with none', async () => {
  const made = await player.post('/api/characters').send({ name: 'Nova', gameSystem: 'FIFTH_EDITION', data: blank({ ...casts, ...forged }) });
  expect(made.status).toBe(201);
  const copied = await player.post(`/api/characters/${await character(casts)}/copy`).send({});
  expect(copied.status).toBe(201);
  for (const { body } of [made, copied]) {
    const data = await stored(body.character.id);
    expect(data).not.toHaveProperty('activeSpells');
    expect(data).not.toHaveProperty('spellEffects');
    expect(data.concentratingOn).toEqual(bless);
  }
});
