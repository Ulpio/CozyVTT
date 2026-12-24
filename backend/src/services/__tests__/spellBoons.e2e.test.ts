/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * The spells that help a creature for as long as their caster holds them:
 * Shield of Faith, Bless, Mage Armor and Shield. The armour class they give is
 * the one attacks use and the sheet shows, Bless's die is rolled on attacks and
 * saves, and every way the spell ends takes it off. The entries are invented
 * minimal ones (no book text) under the slugs the code knows, in a book of
 * this file's own. Requires PostgreSQL at DATABASE_URL.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { randomUUID } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { listActions, resolveAction, rollConcentration, rollPendingSave, undoAction, type ActionRequest } from '../actionResolver';
import { endAllStates } from '../actionResolver/features';
import { turnStarted } from '../actionResolver/triggered';
import { effectiveView } from '../effectiveView';
import { takeRest } from '../rest';
import { planSheetChecks } from '../sheetCheck';
import { projectActionCard, type Viewer } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import { fifthEditionCharacterDataSchema } from '../../validators/game-systems/fifthEdition.schema';
import { beginTurn, clearState, flushCombatWrites, getState, setState, type CombatantEntry } from '../../websocket/initiativeState';

const BOOK = `boons-${randomUUID().slice(0, 8)}`;
const FAITH = `spell:${BOOK}/escudo-da-fe`;
const BLESS = `spell:${BOOK}/bencao`;
const ARMOUR = `spell:${BOOK}/armadura-arcana`;
const SHIELD = `spell:${BOOK}/escudo-arcano`;
const OTHER = `spell:${BOOK}/luz-inventada`;
const BOLT = `spell:${BOOK}/raio-inventado`;
const BLAST = `spell:${BOOK}/rajada-inventada`;

function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('ran out of seeded rolls');
    return values[i++];
  };
}

const SPELLS: [slug: string, name: string, data: object][] = [
  ['escudo-da-fe', 'Escudo Inventado', { castingTime: '1 ação bônus', range: '18 metros', duration: 'Concentração, até 10 minutos', concentration: true }],
  ['bencao', 'Bênção Inventada', { castingTime: '1 ação', range: '9 metros', duration: 'Concentração, até 1 minuto', concentration: true }],
  ['armadura-arcana', 'Armadura Inventada', { castingTime: '1 ação', range: 'Toque', duration: '8 horas', concentration: false }],
  ['escudo-arcano', 'Barreira Inventada', { castingTime: '1 reação', range: 'Pessoal', duration: '1 rodada', concentration: false }],
  ['luz-inventada', 'Luz Inventada', { castingTime: '1 ação', range: '9 metros', duration: 'Concentração, até 1 minuto', concentration: true }],
  ['raio-inventado', 'Raio Inventado', { castingTime: '1 ação', range: '36 metros', concentration: false, mechanics: { attack: 'ranged', damage: [{ dice: '1d8', type: 'radiante' }] } }],
  ['rajada-inventada', 'Rajada Inventada', { castingTime: '1 ação', range: '36 metros', concentration: false, mechanics: { save: 'dex', halfOnSave: true, damage: [{ dice: '1d8', type: 'fogo' }] } }],
];

function sheet(name: string): any {
  const raw = readFileSync(resolve(__dirname, `../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets/${name}.json`), 'utf8');
  const s = JSON.parse(raw.replace(/"book-test"/g, JSON.stringify(BOOK)));
  s.attacks = [];
  return s;
}
function casterSheet(name: string): any {
  const s = sheet(name);
  s.spellcasting.spells = SPELLS.map(([slug, spell]) => ({ level: 1, name: spell, prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug } }));
  return s;
}

const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

let gmId: string;
let p1Id: string;
let campaignId: string;
let mapId: string;
let gm: Viewer;
let p1: Viewer;
const ids: Record<'cleric' | 'wizard' | 'fighter', string> = { cleric: '', wizard: '', fighter: '' };
const SHEETS = { cleric: () => casterSheet('clerigo'), wizard: () => casterSheet('mago'), fighter: () => sheet('guerreiro') };
type Who = keyof typeof ids;

const read = async (who: Who): Promise<any> => (await prisma.character.findUniqueOrThrow({ where: { id: ids[who] } })).data;
/** The armour class the sheet shows. */
const ac = async (who: Who) => (await effectiveView(campaignId, await read(who))).sheet.armorClass;
/** The one an attack uses, with the items named behind it: the ogre strikes and misses. */
async function attacked(who: Who) {
  const out = await ok(resolveAction(campaignId, gm, { mapId, actorTokenId: 'ogre', actionId: 'npc:actions:0', targetTokenId: who, mode: 'normal' }, seq(1)));
  return { ac: out.card.targets[0].ac, by: out.card.targets[0].acModifiers };
}
const act = (who: Who, actionId: string, over: Partial<ActionRequest> = {}, rng: Rng = seq()) =>
  resolveAction(campaignId, p1, { mapId, actorTokenId: who, actionId, mode: 'normal', ...over }, rng);
async function ok(out: ReturnType<typeof resolveAction>) {
  const done = await out;
  if (!done.ok) throw new Error(`expected success, got ${done.error}`);
  return done;
}
const listed = async (who: Who) => {
  const list = await listActions(campaignId, p1, mapId, who);
  if ('error' in list) throw new Error(list.error);
  return list.options;
};
const endOf = async (who: Who) => (await listed(who)).find((o) => o.group === 'spell' && o.active);

const combatant = (tokenId: string): CombatantEntry => ({ tokenId, mapId, name: tokenId, imageUrl: '', initiative: 10, hp: null, type: 'player', disposition: null, characterId: null });
async function turn(round: number, current: string) {
  const before = getState(campaignId);
  const after = beginTurn({ active: true, round, currentTokenId: null, combatants: ['cleric', 'wizard', 'fighter', 'ogre'].map(combatant) }, current);
  setState(campaignId, after);
  await turnStarted(campaignId, before, after);
}

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1'].map((n) => createTestUser({ displayName: `Boons ${n}` })));
  [gmId, p1Id] = users.map((u) => u.id);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Boons', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Boons test book', gameSystem: 'FIFTH_EDITION' } });
  await prisma.compendiumEntry.createMany({
    data: [
      ...SPELLS.map(([slug, name, data]) => ({ bookId: BOOK, type: 'spell', slug, name, search: name.toLowerCase(), text: 'Texto inventado.', data: { level: 1, ...data } })),
      { bookId: BOOK, type: 'armor', slug: 'cota-de-malha', name: 'Cota', search: 'cota', text: '', data: { category: 'heavy', baseAc: 16, addDex: false, stealthDisadvantage: false, cost: '1 po', weight: 5 } },
    ],
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  for (const who of Object.keys(ids) as Who[]) {
    ids[who] = (await prisma.character.create({ data: { userId: p1Id, campaignId, gameSystem: 'FIFTH_EDITION', name: who, data: SHEETS[who]() } })).id;
  }
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  const pc = (who: Who, x: number) => token({ id: who, name: who, position: { x, y: 10 }, characterId: ids[who], controlledBy: p1Id, type: 'player' });
  const ogre = { ac: 11, hpMax: 59, abilities: { str: 19, dex: 8, con: 16, int: 5, wis: 7, cha: 7 }, actions: [{ name: 'Clava', description: 'Ataque Corpo-a-Corpo com Arma: +6 para atingir, alcance 1,5 m, um alvo. Acerto: 13 (2d8 + 4) de dano de concussão.' }] };
  await prisma.map.update({ where: { id: mapId }, data: { tokens: [
    pc('cleric', 10), pc('wizard', 11), pc('fighter', 12),
    token({ id: 'ogre', name: 'Ogro', position: { x: 11, y: 11 }, type: 'npc', hp: { current: 59, max: 59, temp: 0 }, statBlock: ogre }),
  ] } });
  for (const who of Object.keys(ids) as Who[]) await prisma.character.update({ where: { id: ids[who] }, data: { data: SHEETS[who]() } });
  await prisma.message.deleteMany({ where: { campaignId } });
});

afterEach(async () => {
  clearState(campaignId);
  await flushCombatWrites(campaignId);
});

afterAll(async () => {
  await prisma.message.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id]);
  await prisma.$disconnect();
});

describe('Shield of Faith', () => {
  it('gives its target 2 of armour class, on the sheet and against attacks, named', async () => {
    const out = await ok(act('cleric', FAITH, { targetTokenId: 'fighter' }));
    expect(out.card).toMatchObject({ spellEffect: { ac: 2, until: 'concentration' }, targets: [{ tokenId: 'fighter', boon: 'given' }] });
    expect(projectActionCard(out.card, { role: 'PLAYER', userId: 'other' })).toMatchObject({ spellEffect: { ac: 2 }, targets: [{ boon: 'given' }] });
    expect(await ac('fighter')).toBe(19);
    expect(await attacked('fighter')).toEqual({ ac: 19, by: [{ label: 'Escudo Inventado', value: 2 }] });
    expect(await ac('cleric')).toBe(18);
    // Kept by a save of either sheet.
    for (const who of ['cleric', 'fighter'] as const) {
      const saved = fifthEditionCharacterDataSchema.parse(await read(who)) as any;
      await prisma.character.update({ where: { id: ids[who] }, data: { data: saved } });
    }
    expect(await ac('fighter')).toBe(19);
  });

  it('is gone when the caster takes up another spell, and back when that is undone', async () => {
    await ok(act('cleric', FAITH, { targetTokenId: 'fighter' }));
    const other = await ok(act('cleric', OTHER, { replaceConcentration: true }));
    expect(await ac('fighter')).toBe(17);
    await undoAction(campaignId, gm, other.messageId);
    expect(await ac('fighter')).toBe(19);
  });

  it('is gone when a hit breaks the concentration, when undone and on a long rest', async () => {
    const cast = await ok(act('cleric', FAITH, { targetTokenId: 'cleric' }));
    expect(await ac('cleric')).toBe(20);
    const hit = await ok(resolveAction(campaignId, gm, { mapId, actorTokenId: 'ogre', actionId: 'npc:actions:0', targetTokenId: 'cleric', mode: 'normal' }, seq(19, 1, 1)));
    await rollConcentration(campaignId, p1, hit.messageId, 'cleric', seq(1));
    expect(await ac('cleric')).toBe(18);
    await undoAction(campaignId, gm, hit.messageId);
    expect(await ac('cleric')).toBe(20);
    const rest = await takeRest(campaignId, gm, [ids.cleric], 'long');
    expect(await ac('cleric')).toBe(18);
    if (rest.ok) await undoAction(campaignId, gm, rest.messageId);
    expect(await ac('cleric')).toBe(20);
    await undoAction(campaignId, gm, cast.messageId);
    expect(await ac('cleric')).toBe(18);
  });

  it('goes on after the fight, and ends with a short rest, which undone brings it back', async () => {
    await turn(1, 'cleric');
    await ok(act('cleric', FAITH, { targetTokenId: 'fighter' }));
    await turn(20, 'cleric');
    clearState(campaignId);
    await endAllStates(campaignId, gmId);
    expect(await ac('fighter')).toBe(19);
    const rest = await takeRest(campaignId, gm, [ids.cleric], 'short');
    if (!rest.ok) throw new Error(rest.error);
    expect(rest.card.extraText).toContain('fim da concentração em Escudo Inventado');
    expect(await ac('fighter')).toBe(17);
    await undoAction(campaignId, gm, rest.messageId);
    expect(await ac('fighter')).toBe(19);
  });

  it('is the only concentration a short rest ends: of the others the length is not known', async () => {
    await ok(act('cleric', OTHER));
    await takeRest(campaignId, gm, [ids.cleric], 'short');
    expect((await read('cleric')).concentratingOn).toMatchObject({ name: 'Luz Inventada' });
  });

  it('does not add up from two casters', async () => {
    await ok(act('cleric', FAITH, { targetTokenId: 'fighter' }));
    await ok(act('wizard', FAITH, { targetTokenId: 'fighter' }));
    expect(await ac('fighter')).toBe(19);
  });

  it('may be ended by its caster, its mark too, and that is undone', async () => {
    await ok(act('cleric', FAITH, { targetTokenId: 'fighter' }));
    const end = await endOf('cleric');
    expect(end).toMatchObject({ name: 'Escudo Inventado', cost: 'none' });
    const out = await ok(act('cleric', end!.id, { end: true }));
    expect((await read('cleric')).concentratingOn).toBeNull();
    expect(await ac('fighter')).toBe(17);
    expect(await endOf('cleric')).toBeUndefined();
    await undoAction(campaignId, gm, out.messageId);
    expect(await ac('fighter')).toBe(19);
  });

  it('on a creature with no sheet is left to the table, and says so', async () => {
    const out = await ok(act('cleric', FAITH, { targetTokenId: 'ogre' }));
    expect(out.card.targets).toMatchObject([{ tokenId: 'ogre', boon: 'table' }]);
    expect(await act('cleric', FAITH, { replaceConcentration: true })).toMatchObject({ ok: false });
  });
});

describe('Bless', () => {
  const three = { targetTokenIds: ['cleric', 'wizard', 'fighter'] };

  it('takes up to three targets, one more for each slot above, each once', async () => {
    expect((await listed('cleric')).find((o) => o.id === BLESS)).toMatchObject({ targeting: { kind: 'multi', count: 3, perSlot: 1, distinct: true } });
    expect(await act('cleric', BLESS, { targetTokenIds: [...three.targetTokenIds, 'ogre'] })).toEqual({ ok: false, error: 'Invalid target' });
    const out = await ok(act('cleric', BLESS, { targetTokenIds: [...three.targetTokenIds, 'ogre'], slotLevel: 2 }));
    expect(out.card).toMatchObject({ spellEffect: { die: 4, until: 'concentration' }, targets: [{ boon: 'given' }, { boon: 'given' }, { boon: 'given' }, { boon: 'table' }] });
  });

  it('adds a d4 to an attack roll, named, and counts it in the hit', async () => {
    await ok(act('cleric', BLESS, three));
    // Spell attack +5: 5 + 5 misses AC 11, and the 3 makes it hit.
    const out = await ok(act('wizard', BOLT, { targetTokenId: 'ogre' }, seq(5, 3, 6)));
    const { bonus } = { bonus: (await read('wizard')).spellcasting.spellAttackBonus as number };
    expect(out.card.targets[0]).toMatchObject({ attack: { d20s: [5], total: 5 + bonus + 3, hit: true }, modifiers: [{ label: 'Bênção Inventada', value: 3, on: 'attack' }] });
    const plain = (add: number) => [...Array(20).keys()].filter((i) => i + 1 === 20 || (i > 0 && i + 1 + bonus + add >= 11)).length / 20;
    expect(out.card.targets[0].hitChance).toBeCloseTo((plain(1) + plain(2) + plain(3) + plain(4)) / 4);
  });

  it('adds it to a saving throw, rolled by its player, to concentration and to a save off the sheet', async () => {
    await ok(act('cleric', BLESS, three));
    const cast = await ok(resolveAction(campaignId, gm, { mapId, actorTokenId: 'wizard', actionId: BLAST, targetTokenId: 'fighter', mode: 'normal' }, seq(4)));
    const rolled = await rollPendingSave(campaignId, p1, { messageId: cast.messageId, targetTokenId: 'fighter', mode: 'normal' }, seq(8, 4));
    if (!rolled.ok) throw new Error(rolled.error);
    const { save } = rolled.card.targets[0];
    expect(save).toMatchObject({ total: 8 + 2 + 4, bonus: 6, modifiers: [{ label: 'Bênção Inventada', value: 4 }] });
    const hit = await ok(resolveAction(campaignId, gm, { mapId, actorTokenId: 'ogre', actionId: 'npc:actions:0', targetTokenId: 'cleric', mode: 'normal' }, seq(19, 1, 1)));
    const kept = await rollConcentration(campaignId, p1, hit.messageId, 'cleric', seq(5, 2));
    const con = (await read('cleric')).stats.constitution.modifier as number;
    expect(kept).toMatchObject({ total: 5 + con + 2 });
    const planned = await planSheetChecks(campaignId, p1, [
      { characterId: ids.fighter, check: { kind: 'save', ability: 'dex' }, mode: 'advantage' },
      { characterId: ids.fighter, check: { kind: 'ability', ability: 'dex' }, mode: 'normal' },
    ]);
    if (!planned.ok) throw new Error(planned.error);
    expect(planned.planned.map((p) => p.expression)).toEqual(['2d20kh1+2+1d4', '1d20+2']);
    expect(planned.planned[0].modifiers).toContainEqual({ label: 'Bênção Inventada', die: 4 });
  });

  const marks = async () => ((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens as any[]).find((t) => t.id === 'cleric').conditions;
  const mark = async () => {
    const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: (tokens as any[]).map((t) => (t.id === 'cleric' ? { ...t, conditions: ['Concentrating'] } : t)) } });
  };

  it('ends ten rounds on, its mark too', async () => {
    await turn(2, 'cleric');
    await ok(act('cleric', BLESS, three));
    await mark();
    await turn(11, 'cleric');
    expect((await read('cleric')).concentratingOn).toMatchObject({ name: 'Bênção Inventada' });
    await turn(12, 'cleric');
    expect((await read('cleric')).concentratingOn).toBeNull();
    expect(await marks()).toEqual([]);
  });

  it('ends with the fight, and undoing what had replaced it brings nothing back then', async () => {
    await turn(1, 'cleric');
    await ok(act('cleric', BLESS, three));
    await turn(2, 'cleric');
    const other = await ok(act('cleric', OTHER, { replaceConcentration: true }));
    clearState(campaignId);
    await endAllStates(campaignId, gmId);
    expect((await read('cleric')).concentratingOn).toMatchObject({ name: 'Luz Inventada' });
    await undoAction(campaignId, gm, other.messageId);
    expect((await read('cleric')).concentratingOn ?? null).toBeNull();

    await ok(act('cleric', BLESS, three));
    await mark();
    await endAllStates(campaignId, gmId);
    expect((await read('cleric')).concentratingOn).toBeNull();
    expect(await marks()).toEqual([]);
  });

  it('adds nothing once the concentration is over', async () => {
    const cast = await ok(act('cleric', BLESS, three));
    await undoAction(campaignId, gm, cast.messageId);
    const out = await ok(act('wizard', BOLT, { targetTokenId: 'ogre' }, seq(19, 6)));
    expect(out.card.targets[0].modifiers).toBeUndefined();
  });
});

describe('Mage Armor', () => {
  it('makes an unarmoured target 13 + DEX, and adds nothing over an armour class already that high', async () => {
    const bare = SHEETS.wizard();
    bare.armorClass = 12;
    bare.stats.dexterity = { score: 14, modifier: 2 };
    await prisma.character.update({ where: { id: ids.wizard }, data: { data: bare } });
    await ok(act('wizard', ARMOUR, { targetTokenId: 'wizard' }));
    expect(await ac('wizard')).toBe(15);
    expect((await attacked('wizard')).ac).toBe(15);
    await prisma.character.update({ where: { id: ids.wizard }, data: { data: { ...(await read('wizard')), armorClass: 15 } } });
    expect(await ac('wizard')).toBe(15);
  });

  it('is refused on someone in armour, with nothing spent', async () => {
    expect(await act('wizard', ARMOUR, { targetTokenId: 'fighter' })).toEqual({ ok: false, error: 'Quem veste armadura não recebe essa magia.' });
    expect((await read('wizard')).spellcasting.slots['1'].expended).toBe(0);
  });

  it('goes on through a fight, its end and a short rest, and ends with a long one', async () => {
    await turn(1, 'wizard');
    await ok(act('wizard', ARMOUR, { targetTokenId: 'wizard' }));
    await turn(30, 'wizard');
    clearState(campaignId);
    await endAllStates(campaignId, gmId);
    expect((await takeRest(campaignId, gm, [ids.wizard], 'short')).ok).toBe(true);
    expect(await ac('wizard')).toBe(16);
    const long = await takeRest(campaignId, gm, [ids.wizard], 'long');
    if (!long.ok) throw new Error(long.error);
    expect(long.card.extraText).toContain('fim de Armadura Inventada');
    expect(await ac('wizard')).toBe(13);
    await undoAction(campaignId, gm, long.messageId);
    expect(await ac('wizard')).toBe(16);
  });

  it('holds on two creatures at once, each ended by itself, and is replaced on the same one', async () => {
    const plain = { ...SHEETS.fighter(), inventory: [], armorClass: 12 };
    await prisma.character.update({ where: { id: ids.fighter }, data: { data: plain } });
    await ok(act('wizard', ARMOUR, { targetTokenId: 'wizard' }));
    await ok(act('wizard', ARMOUR, { targetTokenId: 'fighter' }));
    await ok(act('wizard', ARMOUR, { targetTokenId: 'fighter' }));
    expect([await ac('wizard'), await ac('fighter')]).toEqual([16, 15]);
    const ends = (await listed('wizard')).filter((o) => o.active);
    expect(ends.map((o) => o.name)).toEqual(['Armadura Inventada', 'Armadura Inventada (fighter)']);
    await ok(act('wizard', ends[1].id, { end: true }));
    expect([await ac('wizard'), await ac('fighter')]).toEqual([16, 12]);
  });
});

describe('Shield', () => {
  it('gives its caster 5 until its next turn starts, as a reaction', async () => {
    await turn(1, 'ogre');
    const out = await ok(act('wizard', SHIELD));
    expect(out.card).toMatchObject({ spellEffect: { ac: 5, until: 'turn' }, targets: [{ tokenId: 'wizard', boon: 'given' }] });
    expect(getState(campaignId).spend.wizard.reaction).toBe(true);
    expect(await ac('wizard')).toBe(18);
    expect((await attacked('wizard')).ac).toBe(18);
    await turn(1, 'cleric');
    expect(await ac('wizard')).toBe(18);
    await turn(2, 'wizard');
    expect(await ac('wizard')).toBe(13);
  });

  it('ends with the fight and with its undo, and outside a fight is left to the table', async () => {
    await turn(1, 'ogre');
    const cast = await ok(act('wizard', SHIELD));
    await undoAction(campaignId, gm, cast.messageId);
    expect(await ac('wizard')).toBe(13);
    await ok(act('wizard', SHIELD));
    clearState(campaignId);
    await endAllStates(campaignId, gmId);
    expect(await ac('wizard')).toBe(13);
    const out = await ok(act('wizard', SHIELD));
    expect(out.card.targets).toMatchObject([{ boon: 'table' }]);
    expect(await ac('wizard')).toBe(13);
  });
});

describe('a spell the bar does nothing for', () => {
  it('says that the table applies it', async () => {
    const out = await ok(act('cleric', OTHER));
    expect(out.card.byTable).toEqual({ kind: 'spell' });
  });
});
