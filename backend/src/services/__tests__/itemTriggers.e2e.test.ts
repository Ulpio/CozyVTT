/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and stored tokens are JSON read loosely */
/**
 * Item effects that fire by themselves: on damage taken, a kill, the start of
 * a turn and a rest; the question asked when one costs a use, its answer, the
 * undo of what caused them, and what each reader is told. The library items and
 * the spell are invented here. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listPendingSaves, resolveAction, rollPendingSave, undoAction, undoTarget, type ActionRequest } from '../actionResolver';
import { answerPrompt } from '../actionResolver/prompts';
import { runTriggers, turnStarted } from '../actionResolver/triggered';
import type { TriggerEvent } from '../actionResolver/triggerEvents';
import { takeRest } from '../rest';
import { projectActionCard, type ActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import { beginTurn, clearState, flushCombatWrites, getState, nextTurn, setState, withoutCombatants, type HeldCombatState } from '../../websocket/initiativeState';

const BOOK = `item-triggers-${randomUUID().slice(0, 8)}`;

function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error(`rng exhausted after ${values.length}`);
    return values[i++];
  };
}

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}

const effect = (id: string, on: string | Record<string, unknown>, action: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  ({ id, when: typeof on === 'string' ? { on } : on, if: [], do: action, limit: { kind: 'always' }, ...over });
const heal = (amount: string, temporary = false) => ({ do: 'heal', amount, temporary });
const thorns = { do: 'extraDamage', dice: '1d4', damageType: 'piercing' };
const charges = (max: number) => ({ limit: { kind: 'charges', max, recharge: 'long' } });
const undead = { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] };

const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
function fighter(inventory: any[], over: Record<string, unknown> = {}): any {
  return {
    characterName: 'Heroína', class: 'Guerreira', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: Object.fromEntries(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'].map((name) => [name, stat(10)])),
    hp: { current: 20, maximum: 40, temporary: 0 },
    attacks: [
      { name: 'Clava', attackBonus: 5, damageRoll: '1d4+2', damageType: 'contundente' },
      { name: 'Tocha', attackBonus: 5, damageRoll: '1d4+2', damageType: 'fogo' },
    ],
    inventory,
    ...over,
  };
}

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});
const goblin = (id: string, col: number, current = 90, over: Record<string, unknown> = {}) => token({
  id, name: `Goblin ${id}`, position: { x: col, y: 10 }, type: 'npc', hp: { current, max: 90, temp: 0 },
  statBlock: {
    ac: 10, hpMax: 90, creatureType: 'Humanoide Pequeno', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    actions: [{ name: 'Cimitarra', description: 'Ataque Corpo-a-Corpo com Arma: +4 para atingir, alcance 1,5 m, um alvo. Acerto: 5 (1d6 + 2) de dano cortante.' }],
  },
  ...over,
});

let gmId: string;
let p1Id: string;
let p2Id: string;
let campaignId: string;
let mapId: string;
let heroId: string;
let allyId: string;
let gm: Viewer;
let p1: Viewer;
let p2: Viewer;

const ring = async (effects: unknown[], over: Record<string, unknown> = {}, library: Record<string, unknown> = {}) => ({
  id: 'ring', name: 'Anel', quantity: 1, slot: 'ring1', equipped: true, ...over,
  campaignItemId: (await prisma.campaignItem.create({
    data: { campaignId, createdById: gmId, name: 'Anel de Seiva', kind: 'ring', rarity: 'uncommon', effects, ...library } as any,
  })).id,
});
const store = (data: any, id = heroId) => prisma.character.update({ where: { id }, data: { data } });
const sheetOf = async (id = heroId) => (await prisma.character.findUniqueOrThrow({ where: { id } })).data as any;
const hpOf = async (id = heroId) => (await sheetOf(id)).hp.current;
const usesOf = async (id = heroId) => (await sheetOf(id)).inventory[0].effectUses ?? {};
const heroToken = (over: Record<string, unknown> = {}) => token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player', ...over });
const allyToken = (over: Record<string, unknown> = {}) => token({ id: 'ally', name: 'Aliado', position: { x: 9, y: 10 }, characterId: allyId, controlledBy: p2Id, type: 'player', ...over });
const setTokens = (...tokens: any[]) => prisma.map.update({ where: { id: mapId }, data: { tokens } });
const tokensNow = async () => (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[];
const tokenHp = async (id: string) => (await tokensNow()).find((t) => t.id === id).hp.current;

/** Every card stored so far, oldest first. */
const cards = async () => (await prisma.message.findMany({ where: { campaignId }, orderBy: { createdAt: 'asc' } }))
  .map((m) => ({ id: m.id, type: m.type, userId: m.userId, content: m.content, card: m.metadata as unknown as ActionCard }));
const cardOf = async (id: string) => (await cards()).find((c) => c.id === id)!.card;
/** Runs `check` with the ally played by the GM. */
async function gmRunsAlly(check: () => Promise<void>): Promise<void> {
  await prisma.character.update({ where: { id: allyId }, data: { userId: gmId } });
  try {
    await check();
  } finally {
    await prisma.character.update({ where: { id: allyId }, data: { userId: p2Id } });
  }
}
/** The cards of triggers, which are not `but`. */
const others = async (...but: string[]) => (await cards()).filter((c) => !but.includes(c.id));

type Played = { ok: boolean; messageId?: string; card?: ActionCard; events?: TriggerEvent[] };
/** What the handler does once an action is stored: its events fire. */
async function fires<T extends Played>(out: T, messageId: string, ...rolls: number[]): Promise<T> {
  await runTriggers(campaignId, out.events ?? [], { messageId }, seq(...rolls));
  return out;
}
async function act(over: Partial<ActionRequest>, by: Viewer, rolls: number[], triggerRolls: number[] = []) {
  const out = ok(await resolveAction(campaignId, by, { mapId, actorTokenId: 'hero', actionId: 'attack:0', mode: 'normal', ...over }, seq(...rolls)));
  return fires(out, out.messageId, ...triggerRolls);
}
/** The goblin's scimitar on the hero: 1d6 + 2. */
const slash = (die: number, triggerRolls: number[] = [], actor = 'near') =>
  act({ actorTokenId: actor, actionId: 'npc:actions:0', targetTokenId: 'hero' }, gm, [15, die], triggerRolls);

const promptOf = async (messageId: string) => (await cardOf(messageId)).prompts![0];
const answer = (messageId: string, promptId: string, use: boolean, by: Viewer = p1, ...rolls: number[]) =>
  answerPrompt(campaignId, by, { messageId, promptId, use }, seq(...rolls));

const combatant = (tokenId: string, initiative: number, characterId: string | null) =>
  ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'player' as const, disposition: null, characterId });
const order = () => [combatant('hero', 20, heroId), combatant('near', 10, null)];
/** Round 1, at the turn of `first`; whoever comes before it has acted. */
const fight = (first = 'hero') => setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: order(), acted: first === 'hero' ? [] : ['hero'] }, first));
/** Moves the fight on, as a handler does, and fires what starts with the turn. */
async function moves(change: (now: HeldCombatState) => HeldCombatState | null, ...rolls: number[]) {
  const before = getState(campaignId);
  setState(campaignId, change(before)!);
  await turnStarted(campaignId, before, getState(campaignId), seq(...rolls));
}

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2'].map((n) => createTestUser({ displayName: `Item triggers ${n}` })));
  [gmId, p1Id, p2Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  p2 = { role: 'PLAYER', userId: p2Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Item triggers', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Item triggers', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.create({
    data: {
      bookId: BOOK, type: 'spell', slug: 'nuvem', name: 'Nuvem', search: 'nuvem', text: 'Inventada.',
      data: {
        level: 1, school: 'evocação', range: '36 metros', castingTime: '1 ação', concentration: false,
        mechanics: { save: 'dex', halfOnSave: true, damage: [{ dice: '2d6', type: 'fogo' }], area: { shape: 'esfera', size: '3 metros' } },
      },
    },
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  const character = async (userId: string, name: string) =>
    (await prisma.character.create({ data: { userId, campaignId, gameSystem: 'FIFTH_EDITION', name, data: fighter([]) } })).id;
  heroId = await character(p1Id, 'Heroína');
  allyId = await character(p2Id, 'Aliado');
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  clearState(campaignId);
  await prisma.message.deleteMany({ where: { campaignId } });
  await store(fighter([]));
  await store(fighter([], { characterName: 'Aliado' }), allyId);
  await setTokens(heroToken(), allyToken(), goblin('near', 11), goblin('far', 20));
});

afterAll(async () => {
  clearState(campaignId);
  await flushCombatWrites();
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.deleteMany({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id, p2Id]);
  await prisma.$disconnect();
});

describe('the start of a turn', () => {
  const dawn = () => ring([effect('t', 'turnStart', heal('1d6', true))]);

  it('gives 1d6 temporary hit points on a card of its own, once a round', async () => {
    await store(fighter([await dawn()]));
    fight('near');
    // Round 2 begins with the hero.
    await moves(nextTurn, 4);
    expect((await sheetOf()).hp).toMatchObject({ current: 20, temporary: 4 });
    const [posted, ...more] = await cards();
    expect(more).toEqual([]);
    expect(posted).toMatchObject({ type: 'CHARACTER_ACTION', userId: p1Id, content: 'Heroína: Anel de Seiva' });
    expect(posted.card).toMatchObject({ actionName: 'Anel de Seiva', actor: { tokenId: 'hero', userId: p1Id }, targets: [{ tokenId: 'hero', temporaryHealing: 4, temp: 4 }] });
    await moves(nextTurn);
    expect(await cards()).toHaveLength(1);
    await moves(nextTurn, 6);
    expect((await sheetOf()).hp.temporary).toBe(6);
  });

  it('fires once a round whatever the order does: put back, taken out, or the same start told twice', async () => {
    await store(fighter([await dawn()]));
    fight('near');
    const before = getState(campaignId);
    await moves(nextTurn, 4);
    // The second click of a double click, and the hero out of the order and back at its own turn.
    await turnStarted(campaignId, before, getState(campaignId), seq());
    await moves((now) => withoutCombatants(now, (c) => c.tokenId === 'hero'));
    await moves((now) => beginTurn({ ...now, combatants: order() }, 'hero'));
    await flushCombatWrites();
    expect(await cards()).toHaveLength(1);
    // Two at once, in the next round.
    const last = getState(campaignId);
    setState(campaignId, beginTurn({ ...last, round: last.round + 1, acted: [] }, 'hero'));
    await Promise.all([1, 2].map(() => turnStarted(campaignId, last, getState(campaignId), seq(5))));
    expect(await cards()).toHaveLength(2);
  });

  it('fires once a round for a character with two tokens in the order', async () => {
    await store(fighter([await dawn()]));
    await setTokens(heroToken(), heroToken({ id: 'twin', position: { x: 12, y: 10 } }), goblin('near', 11));
    const three = [combatant('hero', 20, heroId), combatant('twin', 15, heroId), combatant('near', 10, null)];
    setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: three, acted: ['hero', 'twin'] }, 'near'));
    await moves(nextTurn, 4);
    await moves(nextTurn);
    expect([getState(campaignId).currentTokenId, (await cards()).length]).toEqual(['twin', 1]);
    await moves(nextTurn);
    await moves(nextTurn, 5);
    expect([getState(campaignId).round, (await cards()).length]).toEqual([3, 2]);
  });

  it.each([['masked', { obscured: true }], ['named', {}]])('of a %s creature of the GM\'s: what happens is on a card, and the question goes to the GM alone', async (kind, over) => {
    await gmRunsAlly(async () => {
      const both = [effect('t', 'turnStart', heal('1d6', true)), effect('c', 'turnStart', heal('5'), charges(1))];
      await store(fighter([await ring(both)], { characterName: 'Vulto' }), allyId);
      await setTokens(heroToken(), allyToken({ controlledBy: null, ...over }));
      setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: [combatant('hero', 20, heroId), combatant('ally', 10, allyId)] }, 'hero'));
      await moves(nextTurn, 3);
      const [fired, asked] = await cards();
      expect(fired).toMatchObject({ type: 'CHARACTER_ACTION', content: kind === 'masked' ? 'Algo: Um item' : 'Aliado: Anel de Seiva' });
      expect((projectActionCard(fired.card, gm) as ActionCard).actionName).toBe('Anel de Seiva');
      if (kind === 'masked') expect(JSON.stringify([projectActionCard(fired.card, p1), fired.content])).not.toMatch(/Aliado|Vulto|Anel/);
      expect(asked).toMatchObject({ type: 'WHISPER', userId: gmId, card: { prompts: [{ status: 'open' }] } });
      ok(await answer(asked.id, asked.card.prompts![0].id, true, gm));
      expect(await hpOf(allyId)).toBe(25);
    });
  });

  it('does nothing when the same turn is still going, or the fight ended', async () => {
    await store(fighter([await dawn()]));
    fight();
    await turnStarted(campaignId, getState(campaignId), getState(campaignId), seq());
    const before = getState(campaignId);
    clearState(campaignId);
    await turnStarted(campaignId, before, getState(campaignId), seq());
    expect(await cards()).toEqual([]);
  });

  it('asks on a card of its own when it costs a charge, which its undo takes back with what was used', async () => {
    await store(fighter([await ring([effect('t', 'turnStart', heal('5'), charges(2))])]));
    fight('near');
    await moves(nextTurn);
    const [asked] = await cards();
    expect(asked.card).toMatchObject({ actionName: 'Início do turno', targets: [], prompts: [{ characterId: heroId, itemName: 'Anel de Seiva', status: 'open' }] });
    expect(ok(await answer(asked.id, asked.card.prompts![0].id, true))).toMatchObject({ status: 'used' });
    expect([await hpOf(), await usesOf()]).toEqual([25, { t: 1 }]);
    ok(await undoAction(campaignId, gm, asked.id));
    expect([await hpOf(), await usesOf()]).toEqual([20, {}]);
  });

  it('of a creature nobody is sent goes to the GM alone', async () => {
    await store(fighter([await dawn()], { characterName: 'Vulto' }), allyId);
    await gmRunsAlly(async () => {
      await setTokens(heroToken(), allyToken({ controlledBy: null, visible: false }));
      setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: [combatant('hero', 20, heroId), combatant('ally', 10, allyId)] }, 'hero'));
      await moves(nextTurn, 3);
      expect(await cards()).toMatchObject([{ type: 'WHISPER', userId: gmId }]);
    });
  });
});

describe('a kill', () => {
  const reaper = effect('k', 'kill', heal('5'));

  it('heals the wearer when its attack brings a goblin down, and not when it only wounds', async () => {
    await store(fighter([await ring([reaper])]));
    await act({ targetTokenId: 'near' }, p1, [15, 1]);
    expect(await cards()).toHaveLength(1);
    await setTokens(heroToken(), goblin('near', 11, 3));
    const { messageId } = await act({ targetTokenId: 'near' }, p1, [15, 1]);
    expect([await tokenHp('near'), await hpOf()]).toEqual([0, 25]);
    const fired = (await cards()).pop()!;
    expect(fired.id).not.toBe(messageId);
    expect(fired.card.targets).toMatchObject([{ tokenId: 'hero', healing: 5, hpBefore: 20, hpAfter: 25 }]);
    // One already down is not brought down again.
    await act({ targetTokenId: 'near' }, p1, [15, 1]);
    expect(await hpOf()).toBe(25);
  });

  /** A cloud that catches near (15) and far (16), from a wand of 2d6 fire. */
  const cloudSheet = async () => fighter([
    await ring([reaper]),
    await ring([effect('g', 'always', { do: 'grantSpell', spell: { bookId: BOOK, slug: 'nuvem', name: 'Nuvem' }, dc: 15, attackBonus: 5, chargeCost: 1 })], { id: 'wand', slot: 'main' }, { name: 'Varinha', kind: 'staff' }),
  ]);
  const cloud = { actionId: 'item-spell:wand:g', area: { anchor: { x: 800, y: 4475 } } };

  it('fires twice for an area that brings two down', async () => {
    await store(await cloudSheet());
    await setTokens(heroToken(), goblin('near', 15, 3), goblin('far', 16, 3));
    const { messageId } = await act(cloud, p1, [3, 3, 2, 2]);
    expect(await others(messageId)).toHaveLength(2);
    expect(await hpOf()).toBe(30);
    ok(await undoTarget(campaignId, gm, { messageId, targetTokenId: 'far' }));
    expect([await tokenHp('near'), await tokenHp('far'), await hpOf()]).toEqual([0, 3, 25]);
    ok(await undoAction(campaignId, gm, messageId));
    expect([await tokenHp('near'), await tokenHp('far'), await hpOf()]).toEqual([3, 3, 20]);
  });

  it('undone out of order, says what was left there, then and when the whole action is undone', async () => {
    await store(await cloudSheet());
    await setTokens(heroToken(), goblin('near', 15, 3), goblin('far', 16, 3));
    const { messageId } = await act(cloud, p1, [3, 3, 2, 2]);
    // The first of the two: the second healed on top of it, so its healing stays.
    const first = ok(await undoTarget(campaignId, gm, { messageId, targetTokenId: 'near' }));
    expect([await hpOf(), first.partial, first.card.undoPartial]).toEqual([30, true, true]);
    const all = ok(await undoAction(campaignId, gm, messageId));
    expect([await hpOf(), all.partial, all.card.undoPartial]).toEqual([25, true, true]);
    // A player reads it on the item's own card.
    expect(projectActionCard(all.card, p1)).not.toHaveProperty('undoPartial');
    expect((await others(messageId)).map(({ card }) => (projectActionCard(card, p1) as any).undoPartial)).toEqual([true, undefined]);
  });

  it('whose card was undone in part on its own leaves the action undone in part', async () => {
    await store(fighter([await ring([reaper])]));
    await setTokens(heroToken(), goblin('near', 11, 3));
    const { messageId } = await act({ targetTokenId: 'near' }, p1, [15, 1]);
    const data = await sheetOf();
    await store({ ...data, hp: { ...data.hp, current: 24 } });
    const [fired] = await others(messageId);
    expect(ok(await undoAction(campaignId, gm, fired.id)).partial).toBe(true);
    expect(ok(await undoAction(campaignId, gm, messageId))).toMatchObject({ partial: true, card: { undoPartial: true } });
  });

  it('that only the GM may read of is never on an open card, even with no GM in the campaign', async () => {
    await store(fighter([await ring([effect('k', 'kill', heal('5'), undead)])]));
    await setTokens(heroToken(), goblin('near', 11, 3, { obscured: true, statBlock: { ...goblin('near', 11).statBlock, creatureType: 'Morto-vivo Médio' } }));
    await prisma.campaignMembership.deleteMany({ where: { campaignId, userId: gmId } });
    try {
      const { messageId } = await act({ targetTokenId: 'near' }, p1, [15, 1]);
      expect(await others(messageId)).toMatchObject([{ type: 'WHISPER', userId: null }]);
      ok(await undoAction(campaignId, gm, messageId));
      expect(await hpOf()).toBe(20);
    } finally {
      await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
    }
  });

  it('fires when a save rolled later brings it down', async () => {
    await store(await cloudSheet());
    await setTokens(heroToken(), goblin('near', 15, 3, { controlledBy: p2Id }));
    const { messageId } = await act(cloud, p1, [3, 3]);
    expect(await hpOf()).toBe(20);
    const rolled = ok(await rollPendingSave(campaignId, p2, { messageId, targetTokenId: 'near', mode: 'normal' }, seq(2)));
    await fires(rolled, messageId);
    expect([await tokenHp('near'), await hpOf()]).toEqual([0, 25]);
  });

  it('fires for one brought down by an item used by itself', async () => {
    const zap = { id: 'z', when: { on: 'use', cost: 'action' }, if: [], do: { do: 'extraDamage', dice: '2d6', damageType: 'fire' }, limit: { kind: 'always' } };
    await store(fighter([await ring([reaper, zap])]));
    await setTokens(heroToken(), goblin('near', 11, 3));
    await act({ actionId: 'item-use:ring:action', targetTokenId: 'near' }, p1, [3, 3]);
    expect([await tokenHp('near'), await hpOf()]).toEqual([0, 25]);
  });

  it('tells only the GM when the item asks what a masked victim was', async () => {
    await store(fighter([await ring([effect('k', 'kill', heal('5'), undead)])]));
    const statBlock = { ...goblin('near', 11).statBlock, creatureType: 'Morto-vivo Médio' };
    await setTokens(heroToken(), goblin('near', 11, 3, { obscured: true, statBlock }));
    const { messageId } = await act({ targetTokenId: 'near' }, p1, [15, 1]);
    expect(await others(messageId)).toMatchObject([{ type: 'WHISPER', userId: gmId, card: { targets: [{ healing: 5 }] } }]);
    // One that costs a charge is the GM's to answer.
    await store(fighter([await ring([effect('k', 'kill', heal('5'), { ...undead, ...charges(1) })])]));
    await setTokens(heroToken(), goblin('near', 11, 3, { obscured: true, statBlock }));
    const again = await act({ targetTokenId: 'near' }, p1, [15, 1]);
    const prompt = await promptOf(again.messageId);
    expect(projectActionCard(await cardOf(again.messageId), p1)).not.toHaveProperty('prompts');
    const missing = await answer(again.messageId, 'nenhuma', true);
    expect(await answer(again.messageId, prompt.id, true)).toEqual(missing);
    ok(await answer(again.messageId, prompt.id, true, gm));
    expect((await cards()).pop()).toMatchObject({ type: 'WHISPER', userId: gmId });
  });
});

describe('damage taken', () => {
  it('of another type leaves an effect for fire alone', async () => {
    const warm = effect('f', 'takeDamage', heal('5'), { if: [{ is: 'damageType', damageType: 'fire' }] });
    await store(fighter([await ring([warm])]));
    await slash(4);
    expect(await hpOf()).toBe(14);
    await act({ actorTokenId: 'ally', actionId: 'attack:1', targetTokenId: 'hero' }, p2, [15, 1]);
    expect(await hpOf()).toBe(16);
  });

  it('hurts and marks who dealt it, on a card of its own, only when some damage was taken', async () => {
    const poison = { do: 'applyCondition', condition: 'poisoned' };
    await store(fighter([await ring([effect('t', 'takeDamage', thorns), effect('p', 'takeDamage', poison), effect('n', 'takeDamage', { do: 'note', text: 'Os espinhos brilham' })])]));
    const { messageId } = await slash(4, [3]);
    expect([await tokenHp('near'), (await tokensNow()).find((t) => t.id === 'near').conditions]).toEqual([87, ['Poisoned']]);
    const [fired] = await others(messageId);
    expect(fired.card).toMatchObject({
      actor: { tokenId: 'hero' }, actionName: 'Anel de Seiva', notes: ['Anel de Seiva: Os espinhos brilham'],
      targets: [{ tokenId: 'near', damage: [{ total: 3, type: 'perfurante' }], conditions: [{ name: 'Poisoned', status: 'applied' }] }],
    });
    ok(await undoAction(campaignId, gm, fired.id));
    expect([await tokenHp('near'), (await tokensNow()).find((t) => t.id === 'near').conditions]).toEqual([90, []]);
    // Immune to it all: no damage taken, nothing fires.
    await store(fighter([await ring([effect('t', 'takeDamage', thorns), effect('i', 'always', { do: 'damageDefense', defense: 'immunity', damageType: 'slashing' })])]));
    const none = await slash(4);
    expect(none.events).toBeUndefined();
  });

  it('two characters who answer each other each fire once', async () => {
    await store(fighter([await ring([effect('t', 'takeDamage', thorns)])]));
    await store(fighter([await ring([effect('t', 'takeDamage', thorns)])]), allyId);
    const { messageId } = await act({ targetTokenId: 'ally' }, p1, [15, 1], [2, 2, 2, 2]);
    // The ally took 3 and struck back once; the hero's own thorns do not answer a trigger.
    expect([await hpOf(allyId), await hpOf()]).toEqual([17, 18]);
    expect(await others(messageId)).toHaveLength(1);
    await Promise.all([
      act({ targetTokenId: 'ally' }, p1, [15, 1], [1]),
      act({ actorTokenId: 'ally', targetTokenId: 'hero' }, p2, [15, 1], [1]),
    ]);
    expect([await hpOf(allyId), await hpOf()]).toEqual([13, 14]);
  });

  it('dealt straight by the GM fires with nobody to strike back', async () => {
    await store(fighter([await ring([effect('t', 'takeDamage', thorns), effect('h', 'takeDamage', heal('2'))])]));
    await runTriggers(campaignId, [{ characterId: heroId, moment: { on: 'takeDamage', damageTypes: [], amount: 5 } }], {}, seq());
    expect(await hpOf()).toBe(22);
    expect((await cards()).map((c) => c.card.targets.map((t) => t.tokenId))).toEqual([['hero']]);
    // A question has no action's card to be on.
    await store(fighter([await ring([effect('h', 'takeDamage', heal('2'), charges(1))])]));
    await runTriggers(campaignId, [{ characterId: heroId, moment: { on: 'takeDamage', damageTypes: [], amount: 5 } }], {}, seq());
    expect((await cards()).pop()!.card).toMatchObject({ actionName: 'Dano recebido', prompts: [{ status: 'open' }] });
  });

  it('keeps an attacker out of the player\'s sight off the players\' cards', async () => {
    await store(fighter([await ring([effect('t', 'takeDamage', thorns), effect('w', 'takeDamage', heal('2'), { if: [{ is: 'targetWithin', feet: 10 }] })])]));
    await setTokens(heroToken(), goblin('near', 11, 90, { visible: false }));
    const { messageId } = await slash(4, [3]);
    const fired = await others(messageId);
    expect(fired).toHaveLength(2);
    const open = fired.find((c) => c.type === 'CHARACTER_ACTION')!;
    expect(open.card.targets).toMatchObject([{ tokenId: 'near' }]);
    expect(JSON.stringify([projectActionCard(open.card, p1), open.content])).not.toMatch(/near/);
    // How far it stands is the GM's to know.
    expect(fired.find((c) => c.type === 'WHISPER')).toMatchObject({ userId: gmId, card: { targets: [{ tokenId: 'hero', healing: 2 }] } });
  });

  it('from an attacker out of sight still tells the player what their own item did for them', async () => {
    const own = [effect('h', 'takeDamage', heal('2')), effect('n', 'takeDamage', { do: 'note', text: 'O anel pulsa' })];
    await store(fighter([await ring([effect('t', 'takeDamage', thorns), ...own])]));
    await setTokens(heroToken(), goblin('near', 11, 90, { visible: false }));
    const { messageId } = await slash(4, [3]);
    expect([await hpOf(), await tokenHp('near')]).toEqual([16, 87]);
    const fired = await others(messageId);
    expect(fired.map((c) => c.type)).toEqual(['CHARACTER_ACTION', 'CHARACTER_ACTION']);
    const seen = fired.map((c) => projectActionCard(c.card, p1) as any);
    expect(seen[1]).toMatchObject({ targets: [{ tokenId: 'hero', healing: 2 }], notes: ['Anel de Seiva: O anel pulsa'] });
    expect(JSON.stringify(seen)).not.toMatch(/near/);
    expect(fired[1].card.gmNotes).toBeUndefined();
    ok(await undoAction(campaignId, gm, messageId));
    expect([await hpOf(), await tokenHp('near')]).toEqual([20, 90]);
  });

  it('a failure leaves the action as it stands', async () => {
    await store(fighter([await ring([effect('t', 'takeDamage', thorns)])]));
    const { messageId } = await slash(4);
    expect([await hpOf(), await tokenHp('near')]).toEqual([14, 90]);
    expect(await others(messageId)).toEqual([]);
  });

  it('nothing is asked or written for a character with no library item', async () => {
    const { messageId } = await slash(4);
    expect(await others(messageId)).toEqual([]);
    expect((await cardOf(messageId))).not.toHaveProperty('prompts');
  });
});

describe('the question', () => {
  const asking = async (over: Record<string, unknown> = {}, library: Record<string, unknown> = {}, max = 2) => {
    await store(fighter([await ring([effect('c', 'takeDamage', thorns, charges(max))], over, library)]));
    const { messageId } = await slash(4);
    return { messageId, prompt: await promptOf(messageId) };
  };

  it('is open on the action\'s card for who controls the character, and nothing happened yet', async () => {
    const { messageId, prompt } = await asking();
    expect(prompt).toMatchObject({ characterId: heroId, itemName: 'Anel de Seiva', status: 'open', effect: { id: 'c' } });
    expect([await tokenHp('near'), await usesOf(), (await others(messageId)).length]).toEqual([90, {}, 0]);
    const seen = (viewer: Viewer) => (projectActionCard(projectCard, viewer) as any).prompts;
    const projectCard = await cardOf(messageId);
    expect(seen(p1)).toEqual([{ id: prompt.id, characterId: heroId, itemName: 'Anel de Seiva', effect: prompt.effect, status: 'open' }]);
    expect([seen(p2), seen({ role: 'SPECTATOR', userId: p1Id })]).toEqual([undefined, undefined]);
  });

  it('yes spends a charge and applies; the trigger\'s own undo gives both back', async () => {
    const { messageId, prompt } = await asking();
    const out = ok(await answer(messageId, prompt.id, true, p1, 3));
    expect(out.status).toBe('used');
    expect([await tokenHp('near'), await usesOf(), (await promptOf(messageId)).status]).toEqual([87, { c: 1 }, 'used']);
    const [fired] = await others(messageId);
    expect(fired.card.targets).toMatchObject([{ tokenId: 'near', damage: [{ total: 3 }] }]);
    ok(await undoAction(campaignId, gm, fired.id));
    expect([await tokenHp('near'), await usesOf(), await hpOf()]).toEqual([90, {}, 14]);
  });

  it('no closes it; the GM may answer; another player may not', async () => {
    const first = await asking();
    expect(await answer(first.messageId, first.prompt.id, true, p2)).toEqual({ ok: false, error: 'Not your token' });
    expect(await answer(first.messageId, first.prompt.id, true, { role: 'SPECTATOR', userId: p1Id })).toEqual({ ok: false, error: 'Not your token' });
    expect(ok(await answer(first.messageId, first.prompt.id, false)).status).toBe('declined');
    expect([await tokenHp('near'), await usesOf(), (await others(first.messageId)).length]).toEqual([90, {}, 0]);
    expect(await answer(first.messageId, first.prompt.id, true)).toEqual({ ok: false, error: 'Essa pergunta já foi respondida.' });
    const second = await asking();
    expect(ok(await answer(second.messageId, second.prompt.id, true, gm, 1)).status).toBe('used');
  });

  it('is listed for who may answer while it is open, so a page loaded again asks it again', async () => {
    const { messageId, prompt } = await asking();
    const listed = async (viewer: Viewer) => (await listPendingSaves(campaignId, viewer)).map((p) => p.messageId);
    expect([await listed(p1), await listed(gm), await listed(p2), await listed({ role: 'SPECTATOR', userId: p1Id })]).toEqual([[messageId], [messageId], [], []]);
    const [{ card }] = await listPendingSaves(campaignId, p1);
    expect(card).toEqual(projectActionCard(await cardOf(messageId), p1));
    ok(await answer(messageId, prompt.id, false));
    expect([await listed(p1), await listed(gm)]).toEqual([[], []]);
    // Undone with its action, it is asked no more.
    const again = await asking();
    ok(await undoAction(campaignId, gm, again.messageId));
    expect([await listed(p1), await listed(gm)]).toEqual([[], []]);
  });

  it('that only the GM may read is listed for the GM alone', async () => {
    await gmRunsAlly(async () => {
      await store(fighter([await ring([effect('c', 'turnStart', heal('5'), charges(1))])], { characterName: 'Vulto' }), allyId);
      await setTokens(heroToken(), allyToken({ controlledBy: null }));
      setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: [combatant('hero', 20, heroId), combatant('ally', 10, allyId)] }, 'hero'));
      await moves(nextTurn);
      const [asked] = await cards();
      expect(asked).toMatchObject({ type: 'WHISPER' });
      expect((await listPendingSaves(campaignId, gm)).map((p) => p.messageId)).toEqual([asked.id]);
      expect([await listPendingSaves(campaignId, p1), await listPendingSaves(campaignId, p2)]).toEqual([[], []]);
    });
  });

  it('however many are open, none pushes out a save or a question that waits on someone', async () => {
    const { messageId } = await asking();
    const question = await cardOf(messageId);
    const older = await prisma.message.create({ data: {
      campaignId, type: 'CHARACTER_ACTION', content: 'save', createdAt: new Date(Date.now() - 60_000),
      metadata: { ...question, prompts: [], targets: [{ tokenId: 'ally', name: 'Ally', isCharacter: true, controllerUserIds: [p2Id], save: { ability: 'dex', dc: 15, status: 'pending' } }] } as any,
    } });
    const later = Date.now() + 60_000;
    // The table's: another player's questions.
    const others = { ...question, prompts: question.prompts!.map((p) => ({ ...p, asked: { ...p.asked, controllerUserIds: ['someone-else'] } })) } as any;
    await prisma.message.createMany({ data: Array.from({ length: 201 }, (_, i) => ({ campaignId, type: 'CHARACTER_ACTION' as const, content: 'q', createdAt: new Date(later + i), metadata: others })) });
    const listed = async (viewer: Viewer) => (await listPendingSaves(campaignId, viewer)).map((p) => p.messageId);
    expect(await listed(p2)).toEqual([older.id]);
    expect(await listed(p1)).toEqual([messageId]);
    expect((await listed(gm))[0]).toBe(older.id);
  });

  it('two answers at once: one counts, one charge is spent', async () => {
    const { messageId, prompt } = await asking();
    const outs = await Promise.all([p1, gm].map((by) => answer(messageId, prompt.id, true, by, 1)));
    expect(outs.filter((o) => o.ok)).toHaveLength(1);
    expect([await tokenHp('near'), await usesOf()]).toEqual([89, { c: 1 }]);
  });

  it.each<[string, string, () => Promise<unknown>]>([
    ['the item left its slot', 'item', async () => store({ ...(await sheetOf()), inventory: [{ ...(await sheetOf()).inventory[0], slot: undefined }] })],
    ['its last charge is gone', 'charges', async () => store({ ...(await sheetOf()), inventory: [{ ...(await sheetOf()).inventory[0], effectUses: { c: 2 } }] })],
    ['the library asks for attunement now', 'item', async () => prisma.campaignItem.update({ where: { id: (await sheetOf()).inventory[0].campaignItemId }, data: { requiresAttunement: true } })],
    ['the character left the map', 'gone', () => setTokens(goblin('near', 11))],
    ['who dealt the damage left the map', 'target', () => setTokens(heroToken())],
  ])('closes with the reason and spends nothing when %s', async (_what, reason, change) => {
    const { messageId, prompt } = await asking();
    await change();
    const before = await usesOf();
    expect(ok(await answer(messageId, prompt.id, true))).toMatchObject({ status: 'closed', reason });
    expect(await usesOf()).toEqual(before);
    expect(await promptOf(messageId)).toMatchObject({ status: 'closed', reason });
    expect(await others(messageId)).toEqual([]);
    expect(ok(await answer(messageId, prompt.id, true))).toMatchObject({ status: 'closed', reason });
  });

  it('does not tell the player that an attacker they are not sent left the map', async () => {
    await store(fighter([await ring([effect('c', 'takeDamage', thorns, charges(2))])]));
    await setTokens(heroToken(), goblin('near', 11, 90, { visible: false }));
    const { messageId } = await slash(4);
    const { id } = await promptOf(messageId);
    await setTokens(heroToken());
    expect(ok(await answer(messageId, id, true)).reason).toBe('unavailable');
    expect(ok(await answer(messageId, id, true)).reason).toBe('unavailable');
    const card = await cardOf(messageId);
    expect((projectActionCard(card, p1) as any).prompts).toMatchObject([{ status: 'closed', reason: 'unavailable' }]);
    expect(card.prompts).toMatchObject([{ reason: 'target' }]);
    expect(ok(await answer(messageId, id, true, gm)).reason).toBe('target');
  });

  it('an answer racing an undo of the action leaves nothing spent or done', async () => {
    for (const undoFirst of [true, false, true, false]) {
      await store(fighter([]));
      await setTokens(heroToken(), goblin('near', 11));
      const { messageId, prompt } = await asking();
      const run = [() => answer(messageId, prompt.id, true, p1, 3), () => undoAction(campaignId, gm, messageId)];
      const outs = await Promise.all((undoFirst ? run.reverse() : run).map((go) => go()));
      expect(outs.map((o) => o.ok)).toEqual([true, true]);
      expect([await hpOf(), await usesOf(), await tokenHp('near')]).toEqual([20, {}, 90]);
      expect(['used', 'closed']).toContain((await promptOf(messageId)).status);
    }
  });

  it('undoing the cause closes it, and undoes what was used', async () => {
    const open = await asking();
    const undone = ok(await undoAction(campaignId, gm, open.messageId));
    expect(undone.card.prompts).toMatchObject([{ status: 'closed', reason: 'undone' }]);
    expect(ok(await answer(open.messageId, open.prompt.id, true))).toMatchObject({ status: 'closed', reason: 'undone' });
    expect([await hpOf(), await usesOf(), await tokenHp('near')]).toEqual([20, {}, 90]);

    const used = await asking();
    ok(await answer(used.messageId, used.prompt.id, true, p1, 3));
    const back = ok(await undoAction(campaignId, gm, used.messageId));
    expect(back.partial).toBe(false);
    expect([await hpOf(), await usesOf(), await tokenHp('near')]).toEqual([20, {}, 90]);
    const [fired] = await others(open.messageId, used.messageId);
    expect(fired.card.undoneAt).toBeDefined();
    expect(back.triggered?.map((t) => t.messageId)).toEqual([fired.id]);
    expect(await undoAction(campaignId, gm, fired.id)).toEqual({ ok: false, error: 'Already undone' });
  });

  it('a trigger undone on its own is not given back twice', async () => {
    const { messageId, prompt } = await asking();
    ok(await answer(messageId, prompt.id, true, p1, 3));
    const [fired] = await others(messageId);
    ok(await undoAction(campaignId, gm, fired.id));
    ok(await undoAction(campaignId, gm, messageId));
    expect([await hpOf(), await usesOf(), await tokenHp('near')]).toEqual([20, {}, 90]);
  });

  it('an effect once a turn asks, and not again in the same turn', async () => {
    await store(fighter([await ring([effect('o', 'takeDamage', heal('2'), { limit: { kind: 'oncePerTurn' } })])]));
    fight('near');
    // Two hits come from creatures whose turn economy the fight does not bind: far is not in the order.
    await setTokens(heroToken(), goblin('near', 11), goblin('far', 9));
    const first = await slash(1, [], 'far');
    const second = await slash(1, [], 'far');
    const [a, b] = [await promptOf(first.messageId), await promptOf(second.messageId)];
    ok(await answer(first.messageId, a.id, true));
    expect(ok(await answer(second.messageId, b.id, true))).toMatchObject({ status: 'closed', reason: 'once-per-turn' });
    const third = await slash(1, [], 'far');
    expect(await cardOf(third.messageId)).not.toHaveProperty('prompts');
    // Undone, it may be used again this turn.
    ok(await undoAction(campaignId, gm, first.messageId));
    const fourth = await slash(1, [], 'far');
    expect((await promptOf(fourth.messageId)).status).toBe('open');
  });

  it('an action undone before its triggers run fires nothing', async () => {
    await store(fighter([await ring([effect('t', 'takeDamage', thorns)])]));
    const out = ok(await resolveAction(campaignId, gm, { mapId, actorTokenId: 'near', actionId: 'npc:actions:0', targetTokenId: 'hero', mode: 'normal' }, seq(15, 4)));
    ok(await undoAction(campaignId, gm, out.messageId));
    await fires(out, out.messageId, 3);
    expect(await tokenHp('near')).toBe(90);
  });
});

describe('a rest', () => {
  const rested = (kind: 'short' | 'long') => effect('r', { on: 'rest', rest: kind }, heal('5'));

  it('heals on the rest\'s own card, after the recharge, and its undo takes it back', async () => {
    await store(fighter([await ring([rested('short'), effect('n', { on: 'rest', rest: 'short' }, { do: 'note', text: 'Sonhos calmos' })])]));
    const rest = ok(await takeRest(campaignId, p1, [heroId], 'short', [], seq()));
    expect(await hpOf()).toBe(25);
    expect(rest.card.extraText).toBe('Heroína: Anel de Seiva: +5 PV, Anel de Seiva: Sonhos calmos');
    expect(projectActionCard(rest.card, p1).extraText).toBe(rest.card.extraText);
    expect(projectActionCard(rest.card, p2).extraText).toBe('Heroína: descansou');
    expect(await cards()).toHaveLength(1);
    ok(await undoAction(campaignId, gm, rest.messageId));
    expect(await hpOf()).toBe(20);
  });

  it('of several characters does what each one\'s items do, and asks each', async () => {
    await store(fighter([await ring([rested('short')])]));
    await store(fighter([await ring([rested('short'), effect('c', { on: 'rest', rest: 'short' }, heal('3'), charges(1))])]), allyId);
    const rest = ok(await takeRest(campaignId, gm, [heroId, allyId], 'short', [], seq()));
    expect([await hpOf(), await hpOf(allyId)]).toEqual([25, 25]);
    expect(rest.card.extraText).toBe('Heroína: Anel de Seiva: +5 PV\nAliado: Anel de Seiva: +5 PV');
    expect(rest.card.prompts).toMatchObject([{ characterId: allyId, asked: { controllerUserIds: [p2Id] } }]);
    expect(projectActionCard(rest.card, p1)).not.toHaveProperty('prompts');
    expect(projectActionCard(rest.card, p1).extraText).toBe('Heroína: Anel de Seiva: +5 PV\nAliado: descansou');
    ok(await answer(rest.messageId, rest.card.prompts![0].id, true, p2));
    expect([await hpOf(allyId), await usesOf(allyId)]).toEqual([28, { c: 1 }]);
    ok(await undoAction(campaignId, gm, rest.messageId));
    expect([await hpOf(), await hpOf(allyId), await usesOf(allyId)]).toEqual([20, 20, {}]);
  });

  it('answers only to its own kind of rest; temporary hit points come after a long rest takes the old ones', async () => {
    await store(fighter([await ring([rested('short'), effect('t', { on: 'rest', rest: 'long' }, heal('1d6', true))])], { hp: { current: 20, maximum: 40, temporary: 3 } }));
    const rest = ok(await takeRest(campaignId, p1, [heroId], 'long', [], seq(2)));
    expect((await sheetOf()).hp).toMatchObject({ current: 40, temporary: 2 });
    ok(await undoAction(campaignId, gm, rest.messageId));
    expect((await sheetOf()).hp).toMatchObject({ current: 20, temporary: 3 });
  });

  it('asks on the rest\'s card with the charges it gave back', async () => {
    await store(fighter([await ring([effect('c', { on: 'rest', rest: 'long' }, heal('1d6', true), charges(1))], { effectUses: { c: 1 } })]));
    const rest = ok(await takeRest(campaignId, p1, [heroId], 'long', [], seq()));
    const prompt = await promptOf(rest.messageId);
    expect([prompt.status, await usesOf()]).toEqual(['open', {}]);
    ok(await answer(rest.messageId, prompt.id, true, p1, 4));
    expect([(await sheetOf()).hp.temporary, await usesOf()]).toEqual([4, { c: 1 }]);
    ok(await undoAction(campaignId, gm, rest.messageId));
    expect([(await sheetOf()).hp, await usesOf()]).toEqual([{ current: 20, maximum: 40, temporary: 0 }, { c: 1 }]);
  });
});
