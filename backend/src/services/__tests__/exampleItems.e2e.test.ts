/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and stored tokens are JSON read loosely */
/**
 * The example items the app offers a GM (frontend/src/data/exampleItems.json),
 * each copied into a library through the route, given, equipped and attuned by
 * its player, and then played: what it promises happens, and the card says so
 * with the item's name. The book is one of this file's own, with an invented
 * spell under the slug the example looks for. Requires PostgreSQL at
 * DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import request from 'supertest';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { listActions, resolveAction, undoAction, type ActionRequest } from '../actionResolver';
import { libraryFor, wornLibraryItems } from '../actionResolver/itemEffects';
import { runTriggers, turnStarted } from '../actionResolver/triggered';
import type { TriggerEvent } from '../actionResolver/triggerEvents';
import { attuneItem, equipItem, giveItem } from '../inventory';
import { takeRest } from '../rest';
import { projectActionCard, type ActionCard, type Viewer } from '../../rules/actions/actionCard';
import { collectEffects } from '../../rules/effects/collect';
import type { Rng } from '../../rules/actions/types';
import type { InventorySlot } from '../../utils/inventory';
import { slotsForKind } from '../../utils/itemEffects';
import { CampaignItemInputSchema } from '../../validators/campaignItems';
import { REFUSAL_MESSAGES } from '../../utils/turnEconomy';
import { beginTurn, clearState, flushCombatWrites, getState, nextTurn, setState } from '../../websocket/initiativeState';

const FRONTEND = path.resolve(__dirname, '../../../../frontend/src');
const EXAMPLES: any[] = JSON.parse(readFileSync(path.join(FRONTEND, 'data/exampleItems.json'), 'utf8'));
const WORDS = readFileSync(path.join(FRONTEND, 'i18n/locales/pt-BR.ts'), 'utf8');

/** The example's name in Portuguese, as the app offers it. */
function nameOf(key: string): string {
  const name = new RegExp(`${key}: \\{\\s*name: (['"])(.+)\\1,`).exec(WORDS)?.[2];
  if (!name) throw new Error(`no name for the example ${key}`);
  return name;
}

const BOOK = `examples-${randomUUID().slice(0, 8)}`;
const SPELL = { bookId: BOOK, slug: 'misseis-magicos', name: 'Mísseis Mágicos' };

/** What copying the example sends the server (frontend/src/utils/exampleItems.ts). */
function inputOf(key: string): Record<string, any> {
  const { key: _key, spellSlugs, effects, ...fields } = EXAMPLES.find((e) => e.key === key);
  if (spellSlugs) expect(spellSlugs).toContain(SPELL.slug);
  return {
    ...fields,
    name: nameOf(key),
    description: 'Um exemplo.',
    effects: effects.map((e: any) => (e.do.do === 'grantSpell' ? { ...e, do: { ...e.do, spell: SPELL } } : e)),
  };
}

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

const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
const fighter = (characterName: string): any => ({
  characterName, class: 'Guerreira', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
  stats: Object.fromEntries(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'].map((name) => [name, stat(10)])),
  hp: { current: 20, maximum: 40, temporary: 0 },
  attacks: [{ name: 'Clava', attackBonus: 3, damageRoll: '1d4', damageType: 'contundente' }],
  inventory: [],
});

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});
const snake = (over: Record<string, unknown> = {}) => token({
  id: 'near', name: 'Serpente', position: { x: 11, y: 10 }, type: 'npc', hp: { current: 90, max: 90, temp: 0 },
  statBlock: {
    ac: 10, hpMax: 90, creatureType: 'Fera Média', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    actions: [{ name: 'Mordida', description: 'Ataque Corpo-a-Corpo com Arma: +4 para atingir, alcance 1,5 m, um alvo. Acerto: 7 (2d6) de dano de veneno.' }],
  },
  ...over,
});

const app = createTestApp();
let gmAgent: ReturnType<typeof request.agent>;
let gmId: string;
let p1Id: string;
let campaignId: string;
let mapId: string;
let heroId: string;
let allyId: string;
let gm: Viewer;
let p1: Viewer;

const sheetOf = async () => (await prisma.character.findUniqueOrThrow({ where: { id: heroId } })).data as any;
const setTokens = (...others: any[]) => prisma.map.update({
  where: { id: mapId },
  data: {
    tokens: [
      token({ id: 'hero', name: 'Heroína', position: { x: 10, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }),
      token({ id: 'ally', name: 'Aliado', position: { x: 9, y: 10 }, characterId: allyId, controlledBy: gmId, type: 'player' }),
      ...others,
    ],
  },
});
const near = async () => ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).find((t) => t.id === 'near');
const activeNow = async () => {
  const sheet = await sheetOf();
  return collectEffects(wornLibraryItems(sheet), await libraryFor(campaignId, [sheet]));
};

/** The example copied, given to `characterId`, put on and, when it asks, attuned: nothing works before the last step. */
async function wears(key: string): Promise<{ name: string; entryId: string }> {
  const input = inputOf(key);
  const made = await gmAgent.post(`/api/campaigns/${campaignId}/items`).send(input);
  expect(made.status).toBe(201);
  expect(made.body.item).toMatchObject({ name: input.name, kind: input.kind, rarity: input.rarity, effects: input.effects, archivedAt: null });
  const { itemId } = ok(await giveItem(campaignId, gm, heroId, { campaignItemId: made.body.item.id }, 1));
  expect(await activeNow()).toEqual([]);
  ok(await equipItem(campaignId, p1, heroId, itemId, slotsForKind(input.kind)[0] as InventorySlot));
  if (input.requiresAttunement) {
    expect(await activeNow()).toEqual([]);
    ok(await attuneItem(campaignId, p1, heroId, itemId, true));
  }
  expect(await activeNow()).toHaveLength(input.effects.length);
  return { name: input.name, entryId: itemId };
}

/** An action as the handler runs it: once stored, what it caused fires. */
async function act(over: Partial<ActionRequest>, by: Viewer, rolls: number[], triggerRolls: number[] = []) {
  const out = ok(await resolveAction(campaignId, by, { mapId, actorTokenId: 'hero', actionId: 'attack:0', mode: 'normal', ...over }, seq(...rolls)));
  await runTriggers(campaignId, (out as { events?: TriggerEvent[] }).events ?? [], { messageId: out.messageId }, seq(...triggerRolls));
  return out;
}
const strike = (rolls: number[], over: Partial<ActionRequest> = {}, triggerRolls: number[] = []) => act({ targetTokenId: 'near', ...over }, p1, rolls, triggerRolls);
/** The card of an item that fired by itself, the last one stored. */
const lastCard = async () => (await prisma.message.findMany({ where: { campaignId }, orderBy: { createdAt: 'asc' } })).pop()!.metadata as unknown as ActionCard;
/** What the item's own player reads of a card. */
const read = (card: ActionCard) => JSON.stringify(projectActionCard(card, p1));

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Example items ${n}` })));
  [gmId, p1Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  gmAgent = request.agent(app);
  expect((await gmAgent.post('/api/auth/login').send({ email: users[0].email, password: TEST_PASSWORD })).status).toBe(200);
  campaignId = (await createTestCampaign(gmId, { name: 'Example items', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Example items', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.create({
    data: {
      bookId: BOOK, type: 'spell', slug: SPELL.slug, name: SPELL.name, search: 'misseis magicos', text: 'Inventada.',
      data: {
        level: 1, school: 'evocação', range: '36 metros', castingTime: '1 ação', concentration: false,
        mechanics: { autoHit: true, damage: [{ dice: '1d4+1', type: 'energia' }], rays: { count: 3, perSlot: 1 } },
      },
    },
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  const character = async (userId: string, name: string) =>
    (await prisma.character.create({ data: { userId, campaignId, gameSystem: 'FIFTH_EDITION', name, data: fighter(name) } })).id;
  heroId = await character(p1Id, 'Heroína');
  allyId = await character(gmId, 'Aliado');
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
  await prisma.character.update({ where: { id: heroId }, data: { data: fighter('Heroína') } });
  await prisma.character.update({ where: { id: allyId }, data: { data: fighter('Aliado') } });
  await setTokens(snake());
});

afterAll(async () => {
  clearState(campaignId);
  await flushCombatWrites();
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.deleteMany({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id]);
  await prisma.$disconnect();
});

it('has eight examples, each one the server takes as a library item, and each one played below', () => {
  expect(EXAMPLES.map((e) => e.key)).toEqual(['severedThread', 'bitterMarsh', 'stubbornWasps', 'lateHarvest', 'stoneMule', 'patientEmber', 'shortsightedOwl', 'quickRoot']);
  for (const { key } of EXAMPLES) {
    const parsed = CampaignItemInputSchema.safeParse(inputOf(key));
    expect([key, parsed.error?.issues ?? []]).toEqual([key, []]);
    // Nothing of the example is dropped on the way in.
    expect(parsed.data).toEqual(inputOf(key));
  }
});

it('the severed thread: 1d6 psychic more against a concentrating target, and nothing against another', async () => {
  const { name } = await wears('severedThread');
  expect((await strike([15, 2])).card.targets[0].damage).toHaveLength(1);
  await setTokens(snake({ conditions: ['Concentrating'] }));
  const { card } = await strike([15, 2, 5]);
  expect(card.targets[0]).toMatchObject({ damage: [{ total: 2 }, { total: 5, type: 'psíquico', label: name }], hpAfter: 83 });
  expect(read(card)).toContain(name);
});

it('the bitter marsh: half the poison damage, and never poisoned', async () => {
  const { name } = await wears('bitterMarsh');
  const { card } = await act({ actorTokenId: 'near', actionId: 'npc:actions:0', targetTokenId: 'hero' }, gm, [15, 4, 5]);
  expect(card.targets[0]).toMatchObject({ damage: [{ total: 9, taken: { total: 4, reason: 'resistance' } }], hpBefore: 20, hpAfter: 16 });
  expect(read(card)).toContain(name);

  const venom = await prisma.campaignItem.create({
    data: {
      campaignId, createdById: gmId, name: 'Presa', kind: 'ring', rarity: 'common',
      effects: [{ id: 'v', when: { on: 'hit', scope: 'any' }, if: [], do: { do: 'applyCondition', condition: 'poisoned' }, limit: { kind: 'always' } }],
    },
  });
  await prisma.character.update({
    where: { id: allyId },
    data: { data: { ...fighter('Aliado'), inventory: [{ id: 'fang', name: 'Presa', quantity: 1, slot: 'ring1', equipped: true, campaignItemId: venom.id }] } },
  });
  const bitten = await act({ actorTokenId: 'ally', targetTokenId: 'hero' }, gm, [15, 1]);
  expect(bitten.card.targets[0].conditions).toMatchObject([{ name: 'Poisoned', status: 'immune', immuneBy: name }]);
  expect(read(bitten.card)).toContain(name);
});

it('the stubborn wasps: three casts of the spell with no slot, back after a long rest', async () => {
  const { name, entryId } = await wears('stubbornWasps');
  const actionId = `item-spell:${entryId}:e1`;
  const option = async () => {
    const list = await listActions(campaignId, p1, mapId, 'hero');
    if ('error' in list) throw new Error(list.error);
    return list.options.find((o) => o.id === actionId);
  };
  const cast = (rolls: number[]) => act({ actionId, targetTokenIds: ['near', 'near', 'near'] }, p1, rolls);
  expect(await option()).toMatchObject({ name: SPELL.name, source: { itemName: name }, chargeCost: 1 });
  const { card } = await cast([1, 2, 3]);
  expect(card).toMatchObject({ actionName: `${SPELL.name} (${name})`, targets: [{ tokenId: 'near', rays: 3, hpAfter: 81 }] });
  await cast([1, 1, 1]);
  await cast([1, 1, 1]);
  expect(await option()).toMatchObject({ unavailable: 'charges' });
  ok(await takeRest(campaignId, gm, [heroId], 'long'));
  expect((await option())!.unavailable).toBeUndefined();
});

it('the late harvest: 1d6 hit points when an enemy falls to its wearer, given back by the undo', async () => {
  const { name } = await wears('lateHarvest');
  await setTokens(snake({ hp: { current: 3, max: 90, temp: 0 } }));
  await strike([15, 2]);
  expect((await sheetOf()).hp.current).toBe(20);
  const { messageId } = await strike([15, 2], {}, [4]);
  expect([(await near()).hp.current, (await sheetOf()).hp.current]).toEqual([0, 24]);
  expect(await lastCard()).toMatchObject({ actionName: name, targets: [{ tokenId: 'hero', healing: 4, hpAfter: 24 }] });
  ok(await undoAction(campaignId, gm, messageId));
  expect((await sheetOf()).hp.current).toBe(20);
});

it('the stone mule: Strength 19 on the attack and the damage, named beside both', async () => {
  const before = (await strike([10, 2])).card.targets[0];
  const { name } = await wears('stoneMule');
  const { card } = await strike([10, 2]);
  expect([before.attack!.total, before.damage![0].total]).toEqual([13, 2]);
  expect([card.targets[0].attack!.total, card.targets[0].damage![0].total]).toEqual([17, 6]);
  expect(card.targets[0].modifiers).toEqual(expect.arrayContaining([{ label: name, value: 4, on: 'attack' }, { label: name, value: 4, on: 'damage' }]));
  expect(read(card)).toContain(name);
  expect((await sheetOf()).stats.strength.score).toBe(10);
});

it('the patient ember: 1d4 temporary hit points as its wearer\'s turn starts', async () => {
  const { name } = await wears('patientEmber');
  const combatant = (tokenId: string, initiative: number, characterId: string | null) =>
    ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'player' as const, disposition: null, characterId });
  setState(campaignId, beginTurn({ active: true, round: 1, currentTokenId: null, combatants: [combatant('near', 20, null), combatant('hero', 10, heroId)] }, 'near'));
  const before = getState(campaignId);
  setState(campaignId, nextTurn(before)!);
  await turnStarted(campaignId, before, getState(campaignId), seq(3));
  expect((await sheetOf()).hp).toMatchObject({ current: 20, temporary: 3 });
  expect(await lastCard()).toMatchObject({ actionName: name, targets: [{ tokenId: 'hero', temporaryHealing: 3 }] });
});

it('the shortsighted owl: a 19 is a critical, and the card names what made it one', async () => {
  expect((await strike([19, 2])).card.targets[0].attack!.critical).toBe(false);
  const { name } = await wears('shortsightedOwl');
  const { card } = await strike([19, 2, 3]);
  expect(card.targets[0]).toMatchObject({ attack: { critical: true }, damage: [{ total: 5 }] });
  expect(card.targets[0].modifiers).toContainEqual({ label: name, critMin: 19, on: 'attack' });
  expect(read(card)).toContain(name);
});

it('the quick root: chosen for a melee hit, holds a target that fails the save, once a turn', async () => {
  const { name, entryId } = await wears('quickRoot');
  const key = `item:${entryId}:e1`;
  // Not chosen, it does nothing.
  expect((await strike([15, 2])).card.targets[0].conditions).toBeUndefined();
  const failed = await strike([15, 2, 12], { itemEffects: [key] });
  expect(failed.card).toMatchObject({
    save: { ability: 'str', dc: 13 },
    targets: [{ save: { success: false }, conditions: [{ name: 'Restrained', label: name, rounds: 1, status: 'applied' }] }],
  });
  expect((await near()).conditions).toEqual(['Restrained']);
  expect(read(failed.card)).toContain(name);
  ok(await undoAction(campaignId, gm, failed.messageId));
  expect((await near()).conditions).toEqual([]);
  const saved = await strike([15, 2, 13], { itemEffects: [key] });
  expect(saved.card.targets[0]).toMatchObject({ save: { success: true }, conditions: [{ status: 'saved' }] });

  setState(campaignId, beginTurn({
    active: true, round: 1, currentTokenId: null,
    combatants: [{ tokenId: 'hero', mapId, name: 'hero', imageUrl: '', initiative: 20, hp: null, type: 'player', disposition: null, characterId: heroId }],
  }, 'hero'));
  const aimed = { mapId, actorTokenId: 'hero', actionId: 'attack:0', targetTokenId: 'near', mode: 'normal' as const, itemEffects: [key] };
  await strike([15, 2, 12], { itemEffects: [key] });
  expect(await resolveAction(campaignId, p1, aimed, seq())).toEqual({ ok: false, error: REFUSAL_MESSAGES['once-per-turn'] });
});
