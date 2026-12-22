/**
 * Checks a 5e sheet rolls through the server: check.roll, the typed rolls of
 * gm.secretCheck, and the initiative tracker's `bonus to initiative`. The
 * client names the check; the bonus, the mode and the origins are the
 * server's. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma as serverPrisma } from '../../config/database';
import { NO_CHARACTER } from '../../services/gmNotice';
import { toJson } from '../../utils/prisma-json';
import { clearState, setState } from '../initiativeState';
import { SOCKET_CEILINGS } from '../shared';

jest.setTimeout(60000);

type Roll = { id: string; userId: string; characterName: string | null; expression: string; result: number; purpose: string | null; secret: boolean; breakdown: { rolls: unknown[]; modifiers?: unknown[] } };
type Answer = { ok: boolean; id?: string; error?: string; results?: { characterId: string; total: number; dice: number[]; breakdown: string; modifiers?: unknown[] }[] };

let server: WsTestServer;
let ids: Record<'gm' | 'coGm' | 'ana' | 'bia' | 'spectator', string>;
let anaEmail: string;
let campaignId: string;
let otherCampaignId: string;
let mapId: string;
let anaChar: string;
let cloak: string;
let sockets: Record<keyof typeof ids, ClientSocket>;

const always = (action: object, conditions: unknown[] = []) => [{ id: 'e1', when: { on: 'always' }, if: conditions, do: action, limit: { kind: 'always' } }];
const worn = (campaignItemId: string, slot = 'cloak') => ({ id: `i-${campaignItemId}`, name: 'Item', quantity: 1, campaignItemId, slot, equipped: true });
const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
const sheet = (over: object = {}) => ({
  characterName: 'Ana', class: 'Ladino', level: 1, proficiencyBonus: 2,
  stats: { strength: stat(10), dexterity: stat(16), constitution: stat(10), intelligence: stat(10), wisdom: stat(10), charisma: stat(10) },
  skills: { stealth: { proficient: true, expertise: false, bonus: 5 }, perception: { proficient: false, expertise: false, bonus: 0 } },
  inventory: [], ...over,
});
const stealth = { kind: 'skill', skill: 'stealth' };
/** A Stealth bonus the sheet may store and the dice parser refuses. */
const tooBig = () => sheet({ skills: { stealth: { proficient: true, expertise: false, bonus: 20005, otherBonus: 20000 } } });
const TOO_BIG = 'A ficha de Ana tem um bônus inválido ou grande demais para esse teste (o máximo é 9999).';

const send = (who: keyof typeof ids, event: string, payload: unknown): Promise<Answer> => sockets[who].timeout(5000).emitWithAck(event, payload);
const roll = (who: keyof typeof ids, payload: object = {}) => send(who, 'check.roll', { characterId: anaChar, check: stealth, ...payload });
const stored = () => prisma.diceRoll.findMany({ where: { campaignId }, orderBy: { rolledAt: 'asc' } });
const setSheet = (data: object, characterId = anaChar) => prisma.character.update({ where: { id: characterId }, data: { data: toJson(data) } });
const token = (over: object = {}) => ({
  id: 't1', characterId: anaChar, name: 'Ana', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, ...over,
});
const setTokens = (...tokens: object[]) => prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
const item = async (name: string, effects: unknown[]) =>
  (await prisma.campaignItem.create({ data: { campaignId, createdById: ids.gm, name, kind: 'cloak', rarity: 'rare', effects: toJson(effects) } })).id;
const settle = () => new Promise((r) => setTimeout(r, 400));

/** The dice events each socket gets from now on. */
function listen(): Record<keyof typeof ids, { event: string; roll: Roll }[]> {
  const seen = { gm: [], coGm: [], ana: [], bia: [], spectator: [] } as Record<keyof typeof ids, { event: string; roll: Roll }[]>;
  for (const who of Object.keys(sockets) as (keyof typeof ids)[]) {
    sockets[who].onAny((event: string, data: Roll) => { if (event.startsWith('dice.')) seen[who].push({ event, roll: data }); });
  }
  return seen;
}

beforeAll(async () => {
  const names = ['gm', 'coGm', 'ana', 'bia', 'spectator'] as const;
  const users = await Promise.all(names.map((n) => createTestUser({ displayName: `Check ${n}` })));
  ids = Object.fromEntries(names.map((n, i) => [n, users[i].id])) as typeof ids;
  anaEmail = users[2].email;
  campaignId = (await createTestCampaign(ids.gm, { name: `Checks ${randomUUID().slice(0, 8)}`, gameSystem: 'FIFTH_EDITION' })).id;
  otherCampaignId = (await createTestCampaign(ids.gm, { name: 'Checks elsewhere', gameSystem: 'FIFTH_EDITION' })).id;
  const roles = { gm: 'GM', coGm: 'GM', ana: 'PLAYER', bia: 'PLAYER', spectator: 'SPECTATOR' } as const;
  await prisma.campaignMembership.createMany({
    data: [...names.map((n) => ({ userId: ids[n], campaignId, role: roles[n], characterIds: [] })), { userId: ids.ana, campaignId: otherCampaignId, role: 'PLAYER' as const, characterIds: [] }],
  });
  anaChar = (await prisma.character.create({ data: { userId: ids.ana, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Ana', data: {} } })).id;
  mapId = (await prisma.map.create({ data: { name: 'M', campaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [], tokens: [] } })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  cloak = await item('Capa élfica', always({ do: 'bonus', to: 'skill', skill: 'stealth', amount: 2 }));
  server = await createWsTestServer();
});

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 1100)); // the ceilings' second
  clearState(campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId } });
  await setTokens();
  await setSheet(sheet({ inventory: [worn(cloak)] }));
  const open = async (who: keyof typeof ids) => [who, await server.connectAndAuth(await server.loginAs(ids[who]), campaignId)] as const;
  sockets = Object.fromEntries([await open('gm'), await open('coGm'), await open('ana'), await open('bia'), await open('spectator')]) as typeof sockets;
  await settle();
});

afterEach(() => { for (const s of Object.values(sockets)) s.disconnect(); });

afterAll(async () => {
  clearState(campaignId);
  await server.close();
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await cleanupUsers(Object.values(ids));
  await prisma.$disconnect();
});

describe('check.roll', () => {
  it('rolls a player\'s own skill for the whole table, with where the bonus came from', async () => {
    const seen = listen();
    const answer = await roll('ana', { purpose: 'Teste de Furtividade', expression: '1d20+99', bonus: 99 });
    expect(answer).toMatchObject({ ok: true, id: expect.any(String) });
    await settle();
    const modifiers = [{ label: 'Capa élfica', value: 2 }];
    for (const who of ['gm', 'coGm', 'ana', 'bia', 'spectator'] as const) {
      expect(seen[who]).toHaveLength(1);
      expect(seen[who][0]).toMatchObject({ event: 'dice.rolled', roll: { id: answer.id, userId: ids.ana, characterName: 'Ana', expression: '1d20+7', purpose: 'Teste de Furtividade', secret: false, breakdown: { modifiers } } });
    }
    const [row] = await stored();
    expect(row).toMatchObject({ id: answer.id, expression: '1d20+7', result: seen.ana[0].roll.result, breakdown: { total: row.result, modifiers } });
  });

  it('answers the origins again from the history, and none on a roll without them', async () => {
    await roll('ana');
    await roll('ana', { check: { kind: 'skill', skill: 'perception' } });
    await send('ana', 'dice.roll', { expression: '1d6' });
    const agent = request.agent(createTestApp());
    expect((await agent.post('/api/auth/login').send({ email: anaEmail, password: TEST_PASSWORD })).status).toBe(200);
    const { rolls } = (await agent.get(`/api/campaigns/${campaignId}/dice-rolls`)).body as { rolls: Roll[] };
    const byExpression = Object.fromEntries(rolls.map((r) => [r.expression, r.breakdown]));
    expect(byExpression['1d20+7'].modifiers).toEqual([{ label: 'Capa élfica', value: 2 }]);
    expect(byExpression['1d20+0']).not.toHaveProperty('modifiers');
    expect(byExpression['1d6']).not.toHaveProperty('modifiers');
  });

  describe('asked from a token', () => {
    const SECRET_NAME = 'criatura desconhecida';
    const modifiers = [{ label: 'Capa élfica', value: 2 }];
    const t1 = () => ({ tokenId: 't1', mapId });
    const everyone = ['gm', 'coGm', 'ana', 'bia', 'spectator'] as const;

    it('takes no name from the client, and hides nothing for one', async () => {
      const seen = listen();
      await setTokens(token({ controlledBy: ids.ana }));
      for (const extra of [{}, { token: t1() }]) {
        expect((await roll('ana', { publicName: SECRET_NAME, characterName: SECRET_NAME, obscured: true, ...extra })).ok).toBe(true);
      }
      await settle();
      for (const who of everyone) {
        expect(seen[who]).toHaveLength(2);
        for (const { roll: r } of seen[who]) expect(r).toMatchObject({ characterName: 'Ana', breakdown: { modifiers } });
      }
      for (const row of await stored()) expect(row).toMatchObject({ characterName: 'Ana', secret: false, breakdown: { modifiers } });
    });

    it('is named as a renamed token is, to everyone and in the history, items as initiative tells them', async () => {
      const seen = listen();
      await setTokens(token({ name: 'Guarda' }));
      expect((await roll('gm', { token: t1() })).ok).toBe(true);
      await settle();
      for (const who of everyone) expect(seen[who]).toMatchObject([{ event: 'dice.rolled', roll: { characterName: 'Guarda', breakdown: { modifiers } } }]);
      expect(await stored()).toMatchObject([{ characterName: 'Guarda', secret: false, breakdown: { modifiers } }]);
      expect(JSON.stringify([seen, await stored()])).not.toContain('"Ana"');
    });

    it('names an obscured token and its items to the roller alone', async () => {
      const seen = listen();
      await setTokens(token({ obscured: true, controlledBy: ids.ana }));
      for (const [roller, n] of [['gm', 0], ['ana', 1]] as const) {
        expect((await roll(roller, { token: t1() })).ok).toBe(true);
        await settle();
        for (const who of everyone) {
          expect(seen[who]).toHaveLength(n + 1);
          const { event, roll: r } = seen[who][n];
          expect(event).toBe('dice.rolled');
          expect(r.characterName).toBe(who === roller ? 'Ana' : SECRET_NAME);
          if (who === roller) expect(r.breakdown.modifiers).toEqual(modifiers);
          else expect(r.breakdown).not.toHaveProperty('modifiers');
        }
      }
      for (const row of await stored()) {
        expect(row).toMatchObject({ characterName: SECRET_NAME, secret: false });
        expect(row.breakdown).not.toHaveProperty('modifiers');
      }
    });

    it.each([
      ['hidden', { visible: false }],
      ['on the spirit plane', { layer: 'spirit' }],
    ])('is secret from a token %s, whatever the client asks', async (_what, over) => {
      const seen = listen();
      await setTokens(token(over));
      expect((await roll('gm', { token: t1(), secret: false })).ok).toBe(true);
      await settle();
      expect(seen.gm).toMatchObject([{ event: 'dice.rolled', roll: { characterName: 'Ana', secret: true } }]);
      expect(seen.coGm).toMatchObject([{ event: 'dice.rolled.secret', roll: { characterName: 'Ana', breakdown: { modifiers } } }]);
      expect([...seen.ana, ...seen.bia, ...seen.spectator]).toEqual([]);
      expect(await stored()).toMatchObject([{ secret: true }]);
    });

    it('is secret from a token on a map the table is not on, which no player may roll from', async () => {
      const prepared = await prisma.map.create({ data: { name: 'P', campaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [], tokens: toJson([token({ controlledBy: ids.ana })]) } });
      const seen = listen();
      const from = { token: { tokenId: 't1', mapId: prepared.id } };
      expect((await roll('gm', from)).ok).toBe(true);
      expect(await roll('ana', from)).toEqual({ ok: false, error: NO_CHARACTER });
      await settle();
      expect([...seen.ana, ...seen.bia, ...seen.spectator]).toEqual([]);
      expect((await stored()).map((r) => r.secret)).toEqual([true]);
    });

    it('counts the conditions of the token it is asked from', async () => {
      const ring = await item('Anel', always({ do: 'bonus', to: 'skill', amount: 4 }, [{ is: 'selfHasCondition', condition: 'poisoned' }]));
      await setSheet(sheet({ inventory: [worn(ring)] }));
      await setTokens(token(), token({ id: 't2', conditions: ['Poisoned'] }));
      await roll('gm', { token: { tokenId: 't2', mapId } });
      expect((await stored()).map((r) => r.expression)).toEqual(['1d20+9']);
    });

    it('refuses with the same words a token of another character, one not there, of another campaign, or not theirs to see', async () => {
      const other = (await prisma.character.create({ data: { userId: ids.bia, campaignId, gameSystem: 'FIFTH_EDITION', name: 'Bia', data: toJson(sheet()) } })).id;
      const elsewhere = await prisma.map.create({ data: { name: 'E', campaignId: otherCampaignId, imageUrl: '/x.png', baseLayerUrl: '/x.png', width: 20, height: 20, annotations: [], tokens: toJson([token({ controlledBy: ids.ana })]) } });
      await setTokens(
        token({ id: 'bias', characterId: other, controlledBy: ids.bia, obscured: true }),
        token({ id: 'hidden', visible: false, controlledBy: ids.ana }),
        // Masked for its owner, who does not control it.
        token({ id: 'masked', obscured: true }),
      );
      const seen = listen();
      const refusal = { ok: false, error: NO_CHARACTER };
      for (const from of [{ tokenId: 'bias', mapId }, { tokenId: 'nobody', mapId }, { tokenId: 't1', mapId: elsewhere.id }, { tokenId: 't1', mapId: randomUUID() }, { tokenId: 'hidden', mapId }, { tokenId: 'masked', mapId }]) {
        expect(await roll('ana', { token: from })).toEqual(refusal);
      }
      expect(await roll('gm', { token: { tokenId: 'bias', mapId } })).toEqual(refusal);
      expect(await roll('gm', { token: { tokenId: 't1', mapId: elsewhere.id } })).toEqual(refusal);
      expect((await roll('ana', { token: { tokenId: 't1' } })).ok).toBe(false);
      await settle();
      expect(Object.values(seen).flat()).toEqual([]);
      expect(await stored()).toEqual([]);
    });
  });

  it('names in the purpose the mode rolled, not the one asked for', async () => {
    const purpose = 'Teste de Furtividade';
    const mail = await item('Cota', always({ do: 'rollMode', mode: 'disadvantage', on: 'skill', skill: 'stealth' }));
    await roll('ana', { mode: 'advantage', purpose });
    await setSheet(sheet({ inventory: [worn(mail)] }));
    await roll('ana', { mode: 'advantage', purpose });
    await roll('ana', { purpose });
    await roll('ana');
    expect((await stored()).map((r) => [r.expression, r.purpose])).toEqual([
      ['2d20kh1+7', `${purpose} (Vantagem)`], ['1d20+5', purpose], ['2d20kl1+5', `${purpose} (Desvantagem)`], ['2d20kl1+5', null],
    ]);
  });

  it('puts the mode asked for and an item\'s together', async () => {
    const mail = await item('Cota', always({ do: 'rollMode', mode: 'disadvantage', on: 'skill', skill: 'stealth' }));
    await setSheet(sheet({ inventory: [worn(mail)] }));
    await roll('ana', { mode: 'advantage' });
    await roll('ana');
    await roll('ana', { check: { kind: 'skill', skill: 'perception' }, mode: 'advantage' });
    expect((await stored()).map((r) => r.expression)).toEqual(['1d20+5', '2d20kl1+5', '2d20kh1+0']);
  });

  it('rolls the custom skill of the button, by its name and ability', async () => {
    await setSheet(sheet({ customSkills: [{ name: 'Ferramentas', ability: 'dexterity' }, { name: 'Ferramentas', ability: 'intelligence' }] }));
    await roll('ana', { check: { kind: 'customSkill', name: 'Ferramentas', ability: 'int' } });
    await roll('ana', { check: { kind: 'customSkill', name: 'Ferramentas', ability: 'dex' } });
    expect((await stored()).map((r) => r.expression)).toEqual(['1d20+0', '1d20+3']);
    expect((await roll('ana', { check: { kind: 'customSkill', name: 'Ferramentas', ability: 'wis' } })).ok).toBe(false);
  });

  it('counts the conditions of the character\'s token on the map on screen', async () => {
    const ring = await item('Anel', always({ do: 'bonus', to: 'skill', amount: 4 }, [{ is: 'selfHasCondition', condition: 'poisoned' }]));
    await setSheet(sheet({ inventory: [worn(ring)] }));
    await roll('ana');
    await setTokens(token({ conditions: ['Poisoned'] }));
    await roll('ana');
    expect((await stored()).map((r) => r.expression)).toEqual(['1d20+5', '1d20+9']);
  });

  it('refuses another player\'s character, one of another campaign and one that does not exist with the same words', async () => {
    const elsewhere = (await prisma.character.create({ data: { userId: ids.ana, campaignId: otherCampaignId, gameSystem: 'FIFTH_EDITION', name: 'Longe', data: {} } })).id;
    const refusal = { ok: false, error: NO_CHARACTER };
    expect(await roll('bia')).toEqual(refusal);
    expect(await roll('ana', { characterId: elsewhere })).toEqual(refusal);
    expect(await roll('gm', { characterId: elsewhere })).toEqual(refusal);
    expect(await roll('bia', { characterId: randomUUID() })).toEqual(refusal);
    expect(await roll('bia', { characterId: 7 })).toEqual(refusal);
    // Nor does a check the sheet lacks tell the two apart.
    expect(await roll('bia', { check: { kind: 'customSkill', name: 'x', ability: 'dex' } })).toEqual(refusal);
    expect(await stored()).toEqual([]);
  });

  it('lets the GM roll any character, and a player one whose token on the map they control', async () => {
    expect((await roll('gm')).ok).toBe(true);
    await setTokens(token({ controlledBy: ids.bia }));
    expect((await roll('bia')).ok).toBe(true);
    // On a map the table is not showing, the token lets nobody but the GM and the owner roll.
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
    try {
      expect(await roll('bia')).toEqual({ ok: false, error: NO_CHARACTER });
      expect((await roll('ana')).ok).toBe(true);
    } finally {
      await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    }
  });

  it('refuses a spectator, a malformed check and a sheet of another system, in Portuguese', async () => {
    expect(await roll('spectator')).toEqual({ ok: false, error: 'Espectadores não rolam dados.' });
    for (const bad of [{ check: null }, { check: { kind: 'attack' } }, { check: { kind: 'save', ability: 'luck' } }, { mode: 'best' }, { secret: 'yes' }, { purpose: 'x'.repeat(301) }]) {
      const answer = await roll('ana', bad);
      expect(answer.ok).toBe(false);
      expect(answer.error).toMatch(/inválido|300 caracteres/);
    }
    const other = (await prisma.character.create({ data: { userId: ids.ana, campaignId, gameSystem: 'HORROR_D100', name: 'Outro', data: {} } })).id;
    expect(await roll('ana', { characterId: other })).toEqual({ ok: false, error: 'Só fichas de D&D 5e rolam testes por aqui.' });
    expect(await roll('ana', { check: { kind: 'skill', skill: 'Esgrima' } })).toEqual({ ok: false, error: 'Essa ficha não tem esse teste.' });
    expect(await stored()).toEqual([]);
  });

  it('refuses a bonus the dice cannot take, in Portuguese', async () => {
    await setSheet(tooBig());
    expect(await roll('ana')).toEqual({ ok: false, error: TOO_BIG });
    expect(await stored()).toEqual([]);
  });

  it('refuses a character that leaves the campaign while the roll waits for its sheet', async () => {
    const transaction = serverPrisma.$transaction.bind(serverPrisma) as (...args: unknown[]) => Promise<unknown>;
    const spy = jest.spyOn(serverPrisma, '$transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await prisma.character.update({ where: { id: anaChar }, data: { campaignId: otherCampaignId } });
      return transaction(...args);
    }) as never);
    try {
      expect(await roll('ana')).toEqual({ ok: false, error: NO_CHARACTER });
      expect(spy).toHaveBeenCalled();
      expect(await stored()).toEqual([]);
    } finally {
      spy.mockRestore();
      await prisma.character.update({ where: { id: anaChar }, data: { campaignId } });
    }
  });

  it('sends a secret roll, origins included, to its roller and the GMs alone', async () => {
    const seen = listen();
    expect((await roll('ana', { secret: true })).ok).toBe(true);
    await settle();
    expect(seen.ana.map((s) => s.event)).toEqual(['dice.rolled']);
    for (const who of ['gm', 'coGm'] as const) expect(seen[who]).toMatchObject([{ event: 'dice.rolled.secret', roll: { breakdown: { modifiers: [{ label: 'Capa élfica', value: 2 }] } } }]);
    expect([...seen.bia, ...seen.spectator]).toEqual([]);
    expect((await stored())[0].secret).toBe(true);
  });

  it('makes two rolls of two clicks, and shares the dice ceiling with dice.roll', async () => {
    const [one, two] = await Promise.all([roll('ana'), roll('ana')]);
    expect(one.ok && two.ok).toBe(true);
    expect(one.id).not.toBe(two.id);
    await new Promise((r) => setTimeout(r, 1100));
    const flood = await Promise.all(Array.from({ length: 53 }, (_, i) => (i % 2 ? roll('ana', { check: null }) : send('ana', 'dice.roll', { expression: 5 }))));
    expect(flood.filter((a) => a.error === SOCKET_CEILINGS['dice.roll'].refusal).length).toBeGreaterThanOrEqual(3);
  });
});

describe('gm.secretCheck with typed checks', () => {
  const typed = (over: object = {}) => ({ characterId: anaChar, check: stealth, ...over });

  it('takes them beside the expressions of today', async () => {
    const seen = listen();
    const answer = await send('gm', 'gm.secretCheck', { rolls: [typed({ mode: 'advantage', purpose: 'Teste secreto' }), { characterId: anaChar, expression: '1d20+1', purpose: 'Livre', characterName: 'Ana' }] });
    expect(answer.ok).toBe(true);
    expect(answer.results).toMatchObject([{ characterId: anaChar, dice: [expect.any(Number)], modifiers: [{ label: 'Capa élfica', value: 2 }] }, { characterId: anaChar }]);
    expect(answer.results![0].total).toBe(answer.results![0].dice[0] + 7);
    expect(answer.results![1]).not.toHaveProperty('modifiers');
    await settle();
    expect((await stored()).map((r) => [r.expression, r.characterName, r.purpose, r.secret])).toEqual([['2d20kh1+7', 'Ana', 'Teste secreto', true], ['1d20+1', 'Ana', 'Livre', true]]);
    expect(seen.coGm.map((s) => s.event)).toEqual(['dice.rolled.secret', 'dice.rolled.secret']);
    expect([...seen.ana, ...seen.bia, ...seen.spectator]).toEqual([]);
  });

  it('rolls nothing when one of them cannot be rolled', async () => {
    const good = { characterId: anaChar, expression: '1d20', purpose: 'Livre', characterName: 'Ana' };
    for (const bad of [typed({ check: { kind: 'dance' } }), typed({ characterId: randomUUID() }), typed({ check: { kind: 'customSkill', name: 'Nada', ability: 'dex' } })]) {
      expect((await send('gm', 'gm.secretCheck', { rolls: [good, typed(), bad] })).ok).toBe(false);
    }
    expect(await stored()).toEqual([]);
  });

  it('stores and sends nothing when a later check has a bonus the dice cannot take', async () => {
    await setSheet(tooBig());
    const seen = listen();
    const rolls = [typed({ check: { kind: 'ability', ability: 'dex' } }), { characterId: anaChar, expression: '1d20', purpose: 'Livre', characterName: 'Ana' }, typed()];
    expect(await send('gm', 'gm.secretCheck', { rolls })).toEqual({ ok: false, error: TOO_BIG });
    await settle();
    expect(await stored()).toEqual([]);
    expect(Object.values(seen).flat()).toEqual([]);
  });
});

describe('the initiative tracker', () => {
  /** Rolls through the tracker and gives the stored roll. */
  async function tracked(event: string, payload: unknown) {
    setState(campaignId, {
      active: false, round: 0, currentTokenId: null,
      combatants: [{ tokenId: 't1', mapId, name: 'Ana', imageUrl: '', initiative: null, hp: null, type: 'player', disposition: null, characterId: anaChar }],
    });
    const arrived = waitForEvent<Roll>(sockets.bia, 'dice.rolled');
    sockets.gm.emit(event, payload);
    const live = await arrived;
    const [row] = await stored();
    return { live, row };
  }

  it('adds a bonus to initiative, keeps the sheet\'s advantage and names the item', async () => {
    const sentinel = await item('Sentinela', always({ do: 'bonus', to: 'initiative', amount: 3 }));
    await setSheet(sheet({ inventory: [worn(sentinel), worn(cloak, 'neck')], initiativeAdvantage: true }));
    await setTokens(token());
    for (const [event, payload] of [['initiative.roll', { tokenId: 't1', mapId }], ['initiative.roll_missing', {}]] as const) {
      await prisma.diceRoll.deleteMany({ where: { campaignId } });
      const { live, row } = await tracked(event, payload);
      expect(row.expression).toBe('2d20kh1+6');
      for (const breakdown of [live.breakdown, row.breakdown]) expect(breakdown).toMatchObject({ modifiers: [{ label: 'Sentinela', value: 3 }] });
    }
  });

  it('names no item when the bonus cannot be rolled and a plain d20 is', async () => {
    const sentinel = await item('Sentinela', always({ do: 'bonus', to: 'initiative', amount: 3 }));
    await setSheet(sheet({ inventory: [worn(sentinel)], initiativeBonus: 20000 }));
    await setTokens(token());
    const { live, row } = await tracked('initiative.roll', { tokenId: 't1', mapId });
    expect(row.expression).toBe('1d20');
    for (const breakdown of [live.breakdown, row.breakdown]) expect(breakdown).not.toHaveProperty('modifiers');
  });

  it('does not name the items of a combatant the table sees under a placeholder', async () => {
    const sentinel = await item('Sentinela', always({ do: 'bonus', to: 'initiative', amount: 3 }));
    await setSheet(sheet({ inventory: [worn(sentinel)] }));
    await setTokens(token({ obscured: true }));
    const seen = listen();
    const { live, row } = await tracked('initiative.roll', { tokenId: 't1', mapId });
    expect(row.expression).toBe('1d20+6');
    expect(live.breakdown).not.toHaveProperty('modifiers');
    expect(row.breakdown).not.toHaveProperty('modifiers');
    await settle();
    expect(seen.gm[0].roll.breakdown.modifiers).toEqual([{ label: 'Sentinela', value: 3 }]);
  });
});
