/**
 * Campaign item library — End-to-End Tests
 *
 * The GM keeps a library of custom items per campaign. Only the GM lists and
 * edits it; a player may read one item by id while a character whose sheet they
 * may read carries it. Archived items drop out of the list but stay readable
 * by id.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma,
  createTestUser,
  createTestCampaign,
  cleanupUsers,
  cleanupCampaigns,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';

const app = createTestApp();

describe('/api/campaigns/:campaignId/items', () => {
  let gmId: string;
  let playerId: string;
  let campaignId: string;
  let otherCampaignId: string;
  const emails: Record<string, string> = {};

  async function login(email: string) {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    return agent;
  }

  const body = (over: Record<string, unknown> = {}) => ({
    name: 'Lâmina da Vigília',
    description: 'Uma espada que nunca dorme.',
    kind: 'weapon',
    rarity: 'rare',
    requiresAttunement: true,
    effects: [
      {
        id: 'e1',
        when: { on: 'always' },
        if: [],
        do: { do: 'bonus', to: 'attack', amount: 1 },
        limit: { kind: 'always' },
      },
    ],
    ...over,
  });

  /** A character of `userId` in the campaign with a copy of the item. */
  const carry = (userId: string, inCampaign: string, campaignItemId: string) =>
    prisma.character.create({
      data: { userId, campaignId: inCampaign, gameSystem: 'FIFTH_EDITION', name: 'Portador', data: { inventory: [{ id: 'copia', name: 'Item', quantity: 1, campaignItemId }] } },
    });

  beforeAll(async () => {
    const stamp = Date.now();
    for (const who of ['gm', 'player']) emails[who] = `items-${who}-${stamp}@test.cozyvtt.local`;
    const [gm, player] = await Promise.all([
      createTestUser({ email: emails.gm, displayName: 'Item GM' }),
      createTestUser({ email: emails.player, displayName: 'Item Player' }),
    ]);
    gmId = gm.id;
    playerId = player.id;
    campaignId = (await createTestCampaign(gmId, { name: `Items ${stamp}` })).id;
    otherCampaignId = (await createTestCampaign(gmId, { name: `Items Other ${stamp}` })).id;
    await prisma.campaignMembership.createMany({
      data: [
        { userId: gmId, campaignId, role: 'GM', characterIds: [] },
        { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
        { userId: gmId, campaignId: otherCampaignId, role: 'GM', characterIds: [] },
      ],
    });
  });

  afterAll(async () => {
    await cleanupCampaigns([campaignId, otherCampaignId]);
    await cleanupUsers([gmId, playerId]);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.campaignItem.deleteMany({ where: { campaignId: { in: [campaignId, otherCampaignId] } } });
  });

  it('lets the GM create, list, edit, duplicate and archive an item', async () => {
    const gm = await login(emails.gm);
    const created = await gm.post(`/api/campaigns/${campaignId}/items`).send(body());
    expect(created.status).toBe(201);
    const id = created.body.item.id;
    expect(created.body.item.createdById).toBe(gmId);

    const list = await gm.get(`/api/campaigns/${campaignId}/items`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([id]);

    const edited = await gm.put(`/api/campaigns/${campaignId}/items/${id}`).send(body({ name: 'Lâmina Nova', rarity: 'legendary' }));
    expect(edited.status).toBe(200);
    expect(edited.body.item.name).toBe('Lâmina Nova');
    expect(edited.body.item.rarity).toBe('legendary');

    const dup = await gm.post(`/api/campaigns/${campaignId}/items/${id}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body.item.name).toBe('Lâmina Nova (cópia)');
    expect(dup.body.item.id).not.toBe(id);
    expect(dup.body.item.effects).toEqual(body().effects);

    const del = await gm.delete(`/api/campaigns/${campaignId}/items/${id}`);
    expect(del.status).toBe(204);
  });

  it('duplicates an item with a name near the limit into one that can be saved as it is', async () => {
    const gm = await login(emails.gm);
    for (const name of ['a'.repeat(112), 'a'.repeat(113), 'b'.repeat(120), `${'c'.repeat(111)}\u{1F525}${'c'.repeat(7)}`]) {
      const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body({ name }))).body.item.id;
      const dup = await gm.post(`/api/campaigns/${campaignId}/items/${id}/duplicate`);
      expect(dup.status).toBe(201);
      const copy = dup.body.item.name as string;
      expect(copy.length).toBeLessThanOrEqual(120);
      expect(copy.endsWith(' (cópia)')).toBe(true);
      expect(name.startsWith(copy.slice(0, -' (cópia)'.length))).toBe(true);
      expect(copy).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect((await gm.put(`/api/campaigns/${campaignId}/items/${dup.body.item.id}`).send(body({ name: copy }))).status).toBe(200);
    }
  });

  it('leaves archived items out of the list but still serves them by id', async () => {
    const gm = await login(emails.gm);
    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body())).body.item.id;
    await gm.delete(`/api/campaigns/${campaignId}/items/${id}`);

    const list = await gm.get(`/api/campaigns/${campaignId}/items`);
    expect(list.body.items).toEqual([]);

    const one = await gm.get(`/api/campaigns/${campaignId}/items/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.item.archivedAt).toEqual(expect.any(String));
  });

  it('lists the archived items for the GM and restores one', async () => {
    const gm = await login(emails.gm);
    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body())).body.item.id;
    const kept = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body({ name: 'Anel Simples' }))).body.item.id;
    await gm.delete(`/api/campaigns/${campaignId}/items/${id}`);
    const ids = async (query = '') =>
      (await gm.get(`/api/campaigns/${campaignId}/items${query}`)).body.items.map((i: { id: string }) => i.id);

    expect(await ids('?archived=true')).toEqual([id]);
    expect(await ids('?archived=true&q=anel')).toEqual([]);
    expect(await ids()).toEqual([kept]);

    const restored = await gm.post(`/api/campaigns/${campaignId}/items/${id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.item).toMatchObject({ id, archivedAt: null, effects: body().effects });
    expect(await ids('?archived=true')).toEqual([]);
    expect((await ids()).sort()).toEqual([id, kept].sort());

    // Restoring one that is not archived changes nothing.
    expect((await gm.post(`/api/campaigns/${campaignId}/items/${id}/restore`)).status).toBe(200);
  });

  it('keeps players out of the archived items, and other campaigns out of a restore', async () => {
    const gm = await login(emails.gm);
    const player = await login(emails.player);
    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body())).body.item.id;
    await gm.delete(`/api/campaigns/${campaignId}/items/${id}`);

    expect((await player.get(`/api/campaigns/${campaignId}/items?archived=true`)).status).toBe(403);
    expect((await player.post(`/api/campaigns/${campaignId}/items/${id}/restore`)).status).toBe(403);
    expect((await gm.post(`/api/campaigns/${otherCampaignId}/items/${id}/restore`)).status).toBe(404);
    expect((await prisma.campaignItem.findUnique({ where: { id } }))?.archivedAt).not.toBeNull();
  });

  it('filters by name ignoring case and accents, by kind and by rarity', async () => {
    const gm = await login(emails.gm);
    await gm.post(`/api/campaigns/${campaignId}/items`).send(body());
    await gm.post(`/api/campaigns/${campaignId}/items`).send(body({ name: 'Anel Simples', kind: 'ring', rarity: 'common', effects: [] }));

    const q = await gm.get(`/api/campaigns/${campaignId}/items?q=lamina`);
    expect(q.body.items.map((i: { name: string }) => i.name)).toEqual(['Lâmina da Vigília']);
    const kind = await gm.get(`/api/campaigns/${campaignId}/items?kind=ring`);
    expect(kind.body.items.map((i: { name: string }) => i.name)).toEqual(['Anel Simples']);
    const rarity = await gm.get(`/api/campaigns/${campaignId}/items?rarity=rare`);
    expect(rarity.body.items.map((i: { name: string }) => i.name)).toEqual(['Lâmina da Vigília']);
  });

  it('keeps players out of everything but a read of an item they may see on a sheet', async () => {
    const gm = await login(emails.gm);
    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body())).body.item.id;
    const player = await login(emails.player);

    expect((await player.get(`/api/campaigns/${campaignId}/items`)).status).toBe(403);
    expect((await player.post(`/api/campaigns/${campaignId}/items`).send(body())).status).toBe(403);
    expect((await player.put(`/api/campaigns/${campaignId}/items/${id}`).send(body())).status).toBe(403);
    expect((await player.delete(`/api/campaigns/${campaignId}/items/${id}`)).status).toBe(403);
    expect((await player.post(`/api/campaigns/${campaignId}/items/${id}/duplicate`)).status).toBe(403);

    await carry(gmId, campaignId, id);
    const one = await player.get(`/api/campaigns/${campaignId}/items/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.item.effects).toHaveLength(1);
  });

  it('answers a player 404, as for an unknown item, until a character of the campaign whose sheet they may read carries it', async () => {
    const gm = await login(emails.gm);
    const player = await login(emails.player);
    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body())).body.item.id;
    const url = `/api/campaigns/${campaignId}/items/${id}`;
    const unknown = await player.get(`/api/campaigns/${campaignId}/items/none`);
    const refused = async () => {
      const res = await player.get(url);
      expect([res.status, res.body]).toEqual([404, unknown.body]);
    };
    await refused();
    expect((await gm.get(url)).status).toBe(200);

    // Their own character, in another campaign.
    await carry(playerId, otherCampaignId, id);
    await refused();
    // A character left behind by someone who is no longer a member: its sheet is its owner's alone.
    const gone = await createTestUser({ displayName: 'Item Gone' });
    try {
      await carry(gone.id, campaignId, id);
      await refused();
    } finally {
      await cleanupUsers([gone.id]);
    }

    await carry(playerId, campaignId, id);
    expect((await player.get(url)).status).toBe(200);
    // Archived and still carried: the sheet still shows it.
    await gm.delete(url);
    const archived = await player.get(url);
    expect(archived.status).toBe(200);
    expect(archived.body.item.archivedAt).toEqual(expect.any(String));
  });

  it('keeps the description, which is written for the GM, from a player who carries the item', async () => {
    const gm = await login(emails.gm);
    const player = await login(emails.player);
    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body({ description: 'Quem a forjou volta para buscar.' }))).body.item.id;
    const url = `/api/campaigns/${campaignId}/items/${id}`;
    await carry(playerId, campaignId, id);
    expect((await gm.get(url)).body.item.description).toBe('Quem a forjou volta para buscar.');
    const seen = await player.get(url);
    expect(seen.status).toBe(200);
    expect(seen.body.item).not.toHaveProperty('description');
    expect(JSON.stringify(seen.body)).not.toContain('forjou');
  });

  it('answers 404 for an item that belongs to another campaign', async () => {
    const gm = await login(emails.gm);
    const id = (await gm.post(`/api/campaigns/${otherCampaignId}/items`).send(body())).body.item.id;
    const base = `/api/campaigns/${campaignId}/items/${id}`;

    for (const res of [
      await gm.get(base),
      await gm.put(base).send(body()),
      await gm.delete(base),
      await gm.post(`${base}/duplicate`),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Item não encontrado.');
    }
  });

  it('rejects an invalid body with 400', async () => {
    const gm = await login(emails.gm);
    const res = await gm.post(`/api/campaigns/${campaignId}/items`).send(body({ kind: 'sword' }));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: 'Item inválido.' });

    const id = (await gm.post(`/api/campaigns/${campaignId}/items`).send(body())).body.item.id;
    const put = await gm.put(`/api/campaigns/${campaignId}/items/${id}`).send({ name: '' });
    expect(put.status).toBe(400);
    expect(put.body.message).toBe('Item inválido.');
  });
});
