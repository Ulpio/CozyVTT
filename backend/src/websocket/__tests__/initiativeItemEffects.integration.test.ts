/**
 * Initiative rolled from the sheet as its library items leave it: a worn item
 * that raises Dexterity raises the roll, one that does not count changes
 * nothing, and rolling for the whole order reads the library once.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { createTestUser } from '../../__tests__/helpers/db';
import { getBlankTemplate } from '../../utils/character-templates';
import { GameSystem } from '../../game-systems';
import { toJson } from '../../utils/prisma-json';
import { clearState, getState, setState } from '../initiativeState';

jest.setTimeout(20000);

type Client = Awaited<ReturnType<WsTestServer['connectAndAuth']>>;
const runId = randomUUID().slice(0, 8);
let server: WsTestServer;
let gm: Client;
let gmId: string;
let campaignId: string;
let otherCampaignId: string;
let mapId: string;
/** Library items: Dexterity set to 18, the same needing attunement, the same of another campaign, and +4 while poisoned. */
let gloves: string;
let attuned: string;
let foreign: string;
let whilePoisoned: string;

const dexterity = (mode: 'set' | 'add', value: number, conditions: unknown[] = []) =>
  [{ id: 'e1', when: { on: 'always' }, if: conditions, do: { do: 'ability', ability: 'dex', mode, value }, limit: { kind: 'always' } }];

const worn = (campaignItemId: string, over: Record<string, unknown> = {}) =>
  ({ id: `i-${campaignItemId}`, name: 'Item', quantity: 1, campaignItemId, slot: 'hands', equipped: true, ...over });

/** A 5e sheet with Dexterity 14 (+2) and `extra` laid over it. */
function sheet(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const data = JSON.parse(JSON.stringify(getBlankTemplate(GameSystem.FIFTH_EDITION).data)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a fixture sheet
  data.stats.dexterity = { score: 14, modifier: 2 };
  return { ...data, inventory: [], ...extra };
}

/** Puts a token of a new character with each sheet on the map and in the order; returns the characters' ids. */
async function fight(sheets: Record<string, unknown>[], conditions: string[] = []): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, data] of sheets.entries()) {
    ids.push((await prisma.character.create({ data: { userId: gmId, campaignId, gameSystem: 'FIFTH_EDITION', name: `C${i}`, data: toJson(data) } })).id);
  }
  const tokens = ids.map((characterId, i) => ({
    id: `t${i}`, characterId, name: `T${i}`, imageUrl: '', position: { x: i, y: 1 }, size: { width: 1, height: 1 },
    layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions, metadata: {},
  }));
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
  setState(campaignId, {
    active: false, round: 0, currentTokenId: null,
    combatants: tokens.map((t) => ({ tokenId: t.id, mapId, name: t.name, imageUrl: '', initiative: null, hp: null, type: 'npc', disposition: null, characterId: t.characterId })),
  });
  return ids;
}

/** Asks for a roll and waits for as many entries of the dice history; returns their expressions by token name. */
async function expressions(count: number, event = 'initiative.roll', payload: unknown = { tokenId: 't0', mapId }): Promise<Record<string, string>> {
  gm.emit(event, payload);
  for (let i = 0; i < 200 && (await prisma.diceRoll.count({ where: { campaignId } })) < count; i += 1) await new Promise((r) => setTimeout(r, 20));
  const rolls = await prisma.diceRoll.findMany({ where: { campaignId } });
  expect(rolls).toHaveLength(count);
  return Object.fromEntries(rolls.map((r) => [r.characterName as string, r.expression]));
}

beforeAll(async () => {
  gmId = (await createTestUser({ email: `init-items-${runId}@test.cozyvtt.local`, displayName: 'GM' })).id;
  const campaign = (name: string) => prisma.campaign.create({ data: { name: `${name} ${runId}`, ownerId: gmId, vibeSettings: {}, gameSystem: 'FIFTH_EDITION' } });
  campaignId = (await campaign('Init items')).id;
  otherCampaignId = (await campaign('Init items other')).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  const item = async (of: string, effects: unknown[], requiresAttunement = false) =>
    (await prisma.campaignItem.create({ data: { campaignId: of, createdById: gmId, name: 'Luvas', kind: 'gloves', rarity: 'rare', requiresAttunement, effects: toJson(effects) } })).id;
  gloves = await item(campaignId, dexterity('set', 18));
  attuned = await item(campaignId, dexterity('set', 18), true);
  foreign = await item(otherCampaignId, dexterity('set', 18));
  whilePoisoned = await item(campaignId, dexterity('add', 4, [{ is: 'selfHasCondition', condition: 'poisoned' }]));
  mapId = (await prisma.map.create({
    data: { name: 'M', campaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [], tokens: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

beforeEach(async () => {
  clearState(campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId } });
  await prisma.character.deleteMany({ where: { campaignId } });
});
afterEach(() => { jest.restoreAllMocks(); });

afterAll(async () => {
  gm?.disconnect();
  clearState(campaignId);
  await server?.close();
  await prisma.character.deleteMany({ where: { userId: gmId } });
  await prisma.campaign.deleteMany({ where: { id: { in: [campaignId, otherCampaignId] } } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

describe('initiative and the effects of library items', () => {
  it('rolls with the Dexterity a worn item gives, and leaves the stored sheet as it was', async () => {
    const [id] = await fight([sheet({ inventory: [worn(gloves)] })]);
    const before = (await prisma.character.findUniqueOrThrow({ where: { id } })).data;
    expect(await expressions(1)).toEqual({ T0: '1d20+4' });
    expect((await prisma.character.findUniqueOrThrow({ where: { id } })).data).toEqual(before);
  });

  it('keeps the other bonus and the advantage of the sheet', async () => {
    await fight([sheet({ inventory: [worn(gloves)], initiativeBonus: 5, initiativeAdvantage: true })]);
    expect(await expressions(1)).toEqual({ T0: '2d20kh1+9' });
  });

  it('raises a sheet that stores only the total by the same difference', async () => {
    const old = sheet({ inventory: [worn(gloves)], initiative: 7 });
    delete old.initiativeBonus;
    await fight([old]);
    expect(await expressions(1)).toEqual({ T0: '1d20+9' });
  });

  it('counts an effect with a condition only while the token meets it', async () => {
    await fight([sheet({ inventory: [worn(whilePoisoned)] })]);
    expect(await expressions(1)).toEqual({ T0: '1d20+2' });
    await prisma.diceRoll.deleteMany({ where: { campaignId } });
    await fight([sheet({ inventory: [worn(whilePoisoned)] })], ['poisoned']);
    expect(await expressions(1)).toEqual({ T0: '1d20+4' });
  });

  it('rolls for the whole order with one read of the library, each item counting only where it should', async () => {
    await fight([
      sheet({ inventory: [worn(gloves)] }),
      sheet({ inventory: [worn(attuned)] }),
      sheet({ inventory: [worn(attuned, { attuned: true })] }),
      sheet({ inventory: [worn(gloves, { slot: undefined, equipped: false })] }),
      sheet({ inventory: [worn(foreign)] }),
      sheet(),
    ]);
    const library = jest.spyOn(prisma.campaignItem, 'findMany');
    const sheets = [jest.spyOn(prisma.character, 'findMany'), jest.spyOn(prisma.character, 'findFirst')];
    expect(await expressions(6, 'initiative.roll_missing', undefined)).toEqual({
      T0: '1d20+4', T1: '1d20+2', T2: '1d20+4', T3: '1d20+2', T4: '1d20+2', T5: '1d20+2',
    });
    expect(library).toHaveBeenCalledTimes(1);
    expect(sheets.reduce((n, spy) => n + spy.mock.calls.length, 0)).toBe(1);
    expect(getState(campaignId).combatants.map((c) => c.initiative)).not.toContain(null);
  });

  it('asks nothing of the library or the books for characters with no library item', async () => {
    await fight([sheet({ inventory: [{ id: 'a', name: 'Corda', quantity: 1 }] }), sheet()]);
    const reads = [jest.spyOn(prisma.campaignItem, 'findMany'), jest.spyOn(prisma.compendiumEntry, 'findMany')];
    expect(await expressions(2, 'initiative.roll_missing', undefined)).toEqual({ T0: '1d20+2', T1: '1d20+2' });
    for (const read of reads) expect(read).not.toHaveBeenCalled();
  });

  it('rolls for sheets with malformed lists, and starts the fight', async () => {
    await fight([sheet({ inventory: [null, worn(gloves)] }), sheet({ inventory: [null] }), sheet({ conditions: {} }), sheet({ attacks: {} }), sheet()]);
    expect(await expressions(5, 'initiative.roll_missing', { start: true })).toEqual({ T0: '1d20+4', T1: '1d20+2', T2: '1d20+2', T3: '1d20+2', T4: '1d20+2' });
    for (let i = 0; i < 100 && !getState(campaignId).active; i += 1) await new Promise((r) => setTimeout(r, 20));
    expect(getState(campaignId).active).toBe(true);
  });

  it('rolls a malformed sheet without its items, naming none, and the others with theirs', async () => {
    await fight([sheet({ inventory: [worn(gloves)], attacks: {} }), sheet({ inventory: [worn(gloves)], conditions: {} }), sheet({ inventory: [worn(gloves)] })]);
    expect(await expressions(3, 'initiative.roll_missing', { start: true })).toEqual({ T0: '1d20+2', T1: '1d20+2', T2: '1d20+4' });
    for (let i = 0; i < 100 && !getState(campaignId).active; i += 1) await new Promise((r) => setTimeout(r, 20));
    expect(getState(campaignId).active).toBe(true);
    const rolls = await prisma.diceRoll.findMany({ where: { campaignId } });
    expect(rolls.filter((r) => 'modifiers' in (r.breakdown as object)).map((r) => r.characterName)).toEqual(['T2']);
  });

  it('still rolls for each when reading the sheets together fails', async () => {
    await fight([sheet({ inventory: [worn(gloves)] }), sheet()]);
    jest.spyOn(prisma.character, 'findMany').mockRejectedValueOnce(new Error('database blip'));
    expect(await expressions(2, 'initiative.roll_missing', undefined)).toEqual({ T0: '1d20+4', T1: '1d20+2' });
  });
});
