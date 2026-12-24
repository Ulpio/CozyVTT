/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * What goes with healing. The Life domain adds 2 + the slot's level to each
 * creature a spell of 1st level or higher heals (Disciple of Life), told on
 * the card; a dying character's death saves start over. The entries
 * are invented minimal ones (no book text) under a book of this file's own;
 * the feature is known by its key, whatever its name. Requires PostgreSQL at
 * DATABASE_URL.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { resolveAction, undoAction, undoTarget, type ActionRequest } from '../actionResolver';
import { takeRest } from '../rest';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';

const BOOK = `life-${randomUUID().slice(0, 8)}`;

function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('ran out of seeded rolls');
    return values[i++];
  };
}

function sheet(name: string): any {
  const raw = readFileSync(resolve(__dirname, `../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets/${name}.json`), 'utf8');
  return JSON.parse(raw.replace(/"book-test"/g, JSON.stringify(BOOK)));
}

const SPELLS: [slug: string, level: number, mechanics: object][] = [
  ['toque-que-cura', 1, { healing: '1d8', healingAddsModifier: true, scaling: { perSlot: '1d8' } }],
  ['cura-de-muitos', 1, { healing: '1d4', targets: 3 }],
  ['alento', 0, { healing: '1d4' }],
  ['pancada', 1, { attack: 'ranged', damage: [{ dice: '1d8', type: 'radiante' }] }],
];

function clericSheet(): any {
  const s = sheet('clerigo');
  s.spellcasting.spells = SPELLS.map(([slug, level]) => ({ level, name: slug, prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug } }));
  return s;
}
const hurt = (hp: number) => {
  const s = sheet('guerreiro');
  s.hp = { ...s.hp, current: hp };
  return s;
};

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

let gmId: string;
let p1Id: string;
let campaignId: string;
let mapId: string;
let clericId: string;
let allyId: string;
let gm: Viewer;
let p1: Viewer;

const act = (slug: string, over: Partial<ActionRequest>, rng: Rng) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: 'cleric', actionId: `spell:${BOOK}/${slug}`, mode: 'normal', ...over }, rng);

async function ok(out: ReturnType<typeof resolveAction>) {
  const done = await out;
  if (!done.ok) throw new Error(`expected success, got ${done.error}`);
  return done;
}
const hpOf = async (id: string) => ((await prisma.character.findUniqueOrThrow({ where: { id } })).data as any).hp.current;

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Life ${n}` })));
  [gmId, p1Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Life domain', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Life domain test book', gameSystem: 'FIFTH_EDITION' } });
  const entry = (type: string, slug: string, name: string, data: object) => ({ bookId: BOOK, type, slug, name, search: name.toLowerCase(), text: 'Texto inventado.', data });
  await prisma.compendiumEntry.createMany({
    data: [
      ...SPELLS.map(([slug, level, mechanics]) => entry('spell', slug, slug, { level, castingTime: '1 ação', range: '18 metros', concentration: false, mechanics })),
      entry('class', 'clerigo', 'Clérigo', { features: [
        { name: 'Canalizar', description: 'Inventada.', level: 2, mechanics: { action: { key: 'channel-divinity', kind: 'none', reason: 'Só a reserva.', resources: [{ key: 'channel-divinity', max: 1, recovers: 'short' }] } } },
      ] }),
      entry('subclass', 'dominio-da-vida', 'Domínio Inventado', { parent: 'clerigo', features: [
        { name: 'Bênção Inventada', description: 'Inventada.', level: 1, mechanics: { action: { key: 'disciple-of-life', kind: 'none', reason: 'Inventado.' } } },
        { name: 'Preservar Inventado', description: 'Inventada.', level: 2, mechanics: { action: { key: 'preserve-life', kind: 'use', cost: 'action', spends: { key: 'channel-divinity' } } } },
      ] }),
    ],
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  const make = async (name: string, data: any) => (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name, data } })).id;
  clericId = await make('Clériga', clericSheet());
  allyId = await make('Aliado', hurt(5));
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  await prisma.map.update({ where: { id: mapId }, data: { tokens: [
    token({ id: 'cleric', name: 'Clériga', position: { x: 10, y: 10 }, characterId: clericId, controlledBy: p1Id, type: 'player' }),
    token({ id: 'ally', name: 'Aliado', position: { x: 11, y: 10 }, characterId: allyId, controlledBy: p1Id, type: 'player' }),
    token({ id: 'goblin', name: 'Goblin', position: { x: 12, y: 10 }, type: 'npc', hp: { current: 1, max: 30, temp: 0 }, statBlock: { ac: 5, hpMax: 30, actions: [] } }),
  ] } });
  await prisma.character.update({ where: { id: clericId }, data: { data: clericSheet() } });
  await prisma.character.update({ where: { id: allyId }, data: { data: hurt(5) } });
});

afterAll(async () => {
  await prisma.message.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id]);
  await prisma.$disconnect();
});

describe('Disciple of Life', () => {
  const line = (value: number) => ({ label: 'Bênção Inventada', value, on: 'healing' });

  it('adds 2 + the slot level to a healing spell, named on the card, and the undo takes it all back', async () => {
    const out = await ok(act('toque-que-cura', { targetTokenId: 'ally', slotLevel: 2 }, seq(4, 5)));
    expect(out.card.targets[0]).toMatchObject({ healing: 4 + 5 + 3 + 4, hpBefore: 5, hpAfter: 21, modifiers: [line(4)] });
    await undoAction(campaignId, gm, out.messageId);
    expect(await hpOf(allyId)).toBe(5);
  });

  it('adds it to each creature the spell heals', async () => {
    const out = await ok(act('cura-de-muitos', { targetTokenIds: ['ally', 'goblin'], slotLevel: 1 }, seq(2)));
    expect(out.card.targets.map((t) => [t.healing, t.modifiers])).toEqual([[5, [line(3)]], [5, [line(3)]]]);
  });

  it('adds nothing to a cantrip, to damage, or for who has not the feature', async () => {
    expect((await ok(act('alento', { targetTokenId: 'ally' }, seq(2)))).card.targets[0].healing).toBe(2);
    const hit = await ok(act('pancada', { targetTokenId: 'goblin', slotLevel: 1 }, seq(15, 6)));
    expect(hit.card.targets[0].modifiers).toBeUndefined();
    const s = clericSheet();
    delete s.origin.subclass;
    await prisma.character.update({ where: { id: clericId }, data: { data: s } });
    const out = await ok(act('toque-que-cura', { targetTokenId: 'ally', slotLevel: 1 }, seq(4)));
    expect(out.card.targets[0]).toMatchObject({ healing: 7 });
    expect(out.card.targets[0].modifiers).toBeUndefined();
  });
});

describe('death saves of a character that regains hit points', () => {
  const SAVES = { successes: 2, failures: 1 };
  const NONE = { successes: 0, failures: 0 };
  const savesOf = async () => ((await prisma.character.findUniqueOrThrow({ where: { id: allyId } })).data as any).deathSaves;
  const dying = async () => {
    await prisma.character.update({ where: { id: allyId }, data: { data: { ...hurt(0), deathSaves: SAVES } } });
  };
  const heal = (rolled: number) => ok(act('toque-que-cura', { targetTokenId: 'ally', slotLevel: 1 }, seq(rolled)));

  beforeEach(dying);

  it('start over with the healing, and come back with its undo, whole or by target', async () => {
    const out = await heal(2);
    expect(await savesOf()).toEqual(NONE);
    await undoAction(campaignId, gm, out.messageId);
    expect(await hpOf(allyId)).toBe(0);
    expect(await savesOf()).toEqual(SAVES);
    const again = await heal(2);
    await undoTarget(campaignId, gm, { messageId: again.messageId, targetTokenId: 'ally' });
    expect(await savesOf()).toEqual(SAVES);
  });

  it('are left alone by the healing of someone above 0, and by its undo', async () => {
    await heal(2);
    // Marked by hand since: nothing below touches them.
    const data = (await prisma.character.findUniqueOrThrow({ where: { id: allyId } })).data as any;
    await prisma.character.update({ where: { id: allyId }, data: { data: { ...data, deathSaves: SAVES } } });
    const out = await heal(2);
    expect(await savesOf()).toEqual(SAVES);
    await undoAction(campaignId, gm, out.messageId);
    expect(await savesOf()).toEqual(SAVES);
  });

  it.each(['long', 'short'] as const)('start over with a %s rest that heals, and come back with its undo', async (kind) => {
    const dice = kind === 'short' ? [{ characterId: allyId, index: 0, count: 1 }] : [];
    const out = await takeRest(campaignId, gm, [allyId], kind, dice, seq(5));
    if (!out.ok) throw new Error(out.error);
    expect(await savesOf()).toEqual(NONE);
    await undoAction(campaignId, gm, out.messageId);
    expect(await hpOf(allyId)).toBe(0);
    expect(await savesOf()).toEqual(SAVES);
  });
});

describe('Preserve Life', () => {
  it('says how many hit points the table is to share, since the card heals nobody', async () => {
    const out = await ok(resolveAction(campaignId, p1, { mapId, actorTokenId: 'cleric', actionId: `feature:${BOOK}/dominio-da-vida/preserve-life`, mode: 'normal' }, seq()));
    expect(out.card.byTable).toEqual({ kind: 'preserve-life', pool: 15 });
    expect(projectActionCard(out.card, p1)).toMatchObject({ byTable: { kind: 'preserve-life', pool: 15 } });
    expect(((await prisma.character.findUniqueOrThrow({ where: { id: clericId } })).data as any).featureUses).toEqual({ 'channel-divinity': 1 });
  });
});
