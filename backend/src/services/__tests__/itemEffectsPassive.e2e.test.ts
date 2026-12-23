/* eslint-disable @typescript-eslint/no-explicit-any -- fixture sheets and token lists are JSON read loosely */
/**
 * The campaign library's always-on item effects as the server reads them from
 * the database: armour class, saving throws, abilities, spell save DC and
 * speed, on the action cards, the concentration roll and the character's
 * /effective route, with the stored sheet left as it was. The compendium
 * entries are invented minimal ones under a book of this file's own.
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { listActions, resolveAction, rollConcentration, rollPendingSave, undoAction, type ActionRequest } from '../actionResolver';
import { equipItem, giveItem } from '../inventory';
import { takeRest } from '../rest';
import { activeEffectsFor, effectiveFor, factsOf } from '../actionResolver/itemEffects';
import { speedFeetFor } from '../actionResolver/economy';
import { metadataFor } from '../actionMessages';
import { projectActionCard, type ActionCard, type Viewer } from '../../rules/actions/actionCard';
import { beginTurn, clearState, flushCombatWrites, setState } from '../../websocket/initiativeState';
import type { Rng } from '../../rules/actions/types';

const BOOK = `fx-pas-${randomUUID().slice(0, 8)}`;
const app = createTestApp();

/** Rolls these numbers in order, whatever the die; throws when asked for more. */
function seq(...values: number[]): Rng {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error('ran out of seeded rolls');
    return values[i++];
  };
}

function ok<T extends { ok: boolean }>(out: T): Extract<T, { ok: true }> {
  if (!out.ok) throw new Error(`expected success, got ${(out as any).error}`);
  return out as Extract<T, { ok: true }>;
}

const always = (id: string, action: Record<string, unknown>, conditions: unknown[] = []) =>
  ({ id, when: { on: 'always' }, if: conditions, do: action, limit: { kind: 'always' } });

const feature = (name: string, action: Record<string, unknown>) => ({ name, level: 1, description: 'Texto inventado.', mechanics: { action } });

/** A level 5 caster with a sword, a rapier whose finesse only the book tells, and what `inventory` holds. */
function sheetWith(inventory: any[]): any {
  const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
  return {
    characterName: 'Heroína', class: 'Mago', level: 5, proficiencyBonus: 3, armorClass: 12, speed: 30,
    stats: { strength: stat(10), dexterity: stat(14), constitution: stat(12), intelligence: stat(16), wisdom: stat(10), charisma: stat(10) },
    savingThrows: {
      strength: { proficient: false, bonus: 0 }, dexterity: { proficient: false, bonus: 2 }, constitution: { proficient: false, bonus: 1 },
      intelligence: { proficient: true, bonus: 6 }, wisdom: { proficient: true, bonus: 3 }, charisma: { proficient: false, bonus: 0 },
    },
    skills: { athletics: { proficient: false, bonus: 0 } },
    hp: { current: 40, maximum: 40, temporary: 0 },
    attacks: [
      { name: 'Espada', attackBonus: 3, damageRoll: '1d8', damageType: 'cortante' },
      { name: 'Florete', attackBonus: 5, damageRoll: '1d8+2', damageType: 'perfurante', compendiumRef: { bookId: BOOK, slug: 'florete' } },
    ],
    spellcasting: {
      ability: 'intelligence', cantrips: [], cantripRefs: [],
      slots: { '1': { total: 4, expended: 0 } },
      spells: [{ level: 1, name: 'Estouro', prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug: 'estouro' } }],
    },
    inventory,
  };
}

const statBlock = {
  ac: 13, hpMax: 60, creatureType: 'Morto-vivo Médio',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  actions: [
    { name: 'Garra', description: 'Ataque Corpo-a-Corpo com Arma: +5 para atingir, alcance 1,5 m, um alvo. Acerto: 7 (1d8 + 3) de dano cortante.' },
    { name: 'Sopro', description: 'Cada criatura num cone de 9 metros faz um teste de resistência de Destreza CD 13; em caso de falha sofre 7 (2d6) de dano de fogo, e em caso de sucesso sofre metade desse dano.' },
    { name: 'Picada', description: 'Ataque Corpo-a-Corpo com Arma: +5 para atingir, alcance 1,5 m, um alvo. Acerto: 23 (1d8 + 3) de dano perfurante, e o alvo faz um teste de resistência de Constituição CD 11, sofrendo 9 (2d8) de dano de veneno se falhar, ou metade desse dano se passar.' },
  ],
};
const token = (over: Record<string, unknown>): any => ({
  imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {}, ...over,
});

let gmId: string;
let p1Id: string;
let p2Id: string;
let outsiderId: string;
let emails: string[];
let campaignId: string;
let otherCampaignId: string;
let mapId: string;
let heroId: string;
/** A character the GM owns: no player answers for its saves. */
let npcId: string;
let gm: Viewer;
let p1: Viewer;
let p2: Viewer;

async function libraryItem(name: string, effects: unknown[], over: Record<string, unknown> = {}): Promise<string> {
  const row = await prisma.campaignItem.create({
    data: { campaignId, createdById: gmId, name, kind: 'ring', rarity: 'uncommon', effects, ...over } as any,
  });
  return row.id;
}
/** The entry of a library item, worn unless `over` says otherwise. */
const worn = (campaignItemId: string, over: Record<string, unknown> = {}) =>
  ({ id: `e-${campaignItemId}`, name: 'Item', quantity: 1, campaignItemId, slot: 'ring1', equipped: true, ...over });

async function setSheet(id: string, data: any): Promise<void> {
  await prisma.character.update({ where: { id }, data: { data } });
}
const stored = async (id: string): Promise<any> => (await prisma.character.findUniqueOrThrow({ where: { id } })).data;

const act = (over: Partial<ActionRequest>): ActionRequest => ({ mapId, actorTokenId: 'hero', actionId: 'attack:0', mode: 'normal', ...over });
const claw = (rng: Rng) => resolveAction(campaignId, gm, act({ actorTokenId: 'beast', actionId: 'npc:actions:0', targetTokenId: 'hero' }), rng);
/** The breath, from the beast at column 11 towards the two characters at its left. */
const breath = (rng: Rng) =>
  resolveAction(campaignId, gm, act({ actorTokenId: 'beast', actionId: 'npc:actions:1', area: { anchor: { x: 525, y: 4475 }, aim: { x: 100, y: 4475 } } }), rng);

beforeAll(async () => {
  const users = await Promise.all(['GM', 'P1', 'P2', 'Out'].map((n) => createTestUser({ displayName: `Passive ${n}` })));
  [gmId, p1Id, p2Id, outsiderId] = users.map((u) => u.id);
  emails = users.map((u) => u.email);
  gm = { role: 'GM', userId: gmId };
  p1 = { role: 'PLAYER', userId: p1Id };
  p2 = { role: 'PLAYER', userId: p2Id };
  campaignId = (await createTestCampaign(gmId, { name: 'Passive effects', gameSystem: 'FIFTH_EDITION' })).id;
  otherCampaignId = (await createTestCampaign(gmId, { name: 'Passive effects, another', gameSystem: 'FIFTH_EDITION' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  await prisma.compendiumBook.create({ data: { id: BOOK, name: 'Passive effects book', gameSystem: 'FIFTH_EDITION' } });
  const entry = (type: string, slug: string, name: string, data: unknown) => ({ bookId: BOOK, type, slug, name, search: slug, text: '', data: data as object });
  await prisma.compendiumEntry.createMany({
    data: [
      entry('weapon', 'florete', 'Florete', { range: 'melee', damage: { dice: '1d8', type: 'perfurante' }, properties: ['acuidade'] }),
      entry('weapon', 'rede', 'Rede', { range: 'ranged', damage: { dice: '0d0', type: 'concussão' }, properties: ['especial', 'arremesso'], normalRange: 1.5, longRange: 4.5 }),
      entry('armor', 'couro', 'Couro', { category: 'light', baseAc: 11, addDex: true }),
      entry('armor', 'placas', 'Placas', { category: 'heavy', baseAc: 18, addDex: false }),
      entry('spell', 'cura', 'Cura', { level: 1, range: 'Toque', concentration: false, mechanics: { healing: '1d8', healingAddsModifier: true, damage: [] } }),
      entry('spell', 'cura-dupla', 'Cura Dupla', { level: 1, range: '18 metros', concentration: false, mechanics: { healing: '1d4', healingAddsModifier: true, damage: [], targets: 2 } }),
      entry('spell', 'seta', 'Seta', { level: 0, range: '18 metros', concentration: false, mechanics: { attack: 'ranged', damage: [{ dice: '1d8', type: 'fogo' }], damageAddsModifier: true } }),
      entry('spell', 'onda', 'Onda', { level: 0, range: '18 metros', concentration: false, mechanics: { save: 'str', damage: [{ dice: '1d8', type: 'fogo' }], damageAddsModifier: true } }),
      entry('class', 'inventada', 'Inventada', { features: [
        feature('Socos', { key: 'socos', kind: 'attacks', cost: 'none', attacks: { count: 1, unarmedDice: { '1': '1d4' } } }),
        feature('Alento', { key: 'alento', kind: 'heal', cost: 'none', resources: [{ key: 'alento', max: { ability: 'cha', min: 1 }, recovers: 'long' }], spends: { key: 'alento' }, dice: { '1': '1d6' }, addAbility: 'cha' }),
      ] }),
      entry('spell', 'estouro', 'Estouro', { level: 1, range: '18 metros', concentration: false, mechanics: { save: 'con', damage: [{ dice: '2d6', type: 'fogo' }], halfOnSave: true } }),
    ],
  });
  await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
  const character = (userId: string, name: string) =>
    prisma.character.create({ data: { userId, campaignId, gameSystem: 'FIFTH_EDITION', name, data: sheetWith([]) } });
  heroId = (await character(p1Id, 'Heroína')).id;
  npcId = (await character(gmId, 'Aliada')).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Arena', imageUrl: '', baseLayerUrl: '', width: 100, height: 100, gridSize: 50, feetPerSquare: 5, diagonalRule: 'flat', annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

beforeEach(async () => {
  await setSheet(heroId, sheetWith([]));
  await setSheet(npcId, sheetWith([]));
  await prisma.map.update({
    where: { id: mapId },
    data: {
      tokens: [
        token({ id: 'hero', name: 'Heroína', position: { x: 9, y: 10 }, characterId: heroId, controlledBy: p1Id, type: 'player' }),
        token({ id: 'ally', name: 'Aliada', position: { x: 8, y: 10 }, characterId: npcId, type: 'npc' }),
        token({ id: 'beast', name: 'Fera', position: { x: 10, y: 10 }, type: 'npc', hp: { current: 60, max: 60, temp: 0 }, statBlock }),
      ],
    },
  });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await prisma.compendiumBook.delete({ where: { id: BOOK } });
  await cleanupUsers([gmId, p1Id, p2Id, outsiderId]);
  await prisma.$disconnect();
});

describe('armour class', () => {
  const ring = () => libraryItem('Anel do Escudo', [always('ac', { do: 'bonus', to: 'ac', amount: 1 })]);

  it('a worn ring of +1 turns a hit on the old AC into a miss, and only the GM reads the AC and the ring', async () => {
    expect(ok(await claw(seq(7, 4))).card.targets[0]).toMatchObject({ ac: 12, attack: { total: 12, hit: true } });
    await setSheet(heroId, sheetWith([worn(await ring())]));
    const { card } = ok(await claw(seq(7)));
    expect(card.targets[0]).toMatchObject({ ac: 13, attack: { total: 12, hit: false }, acModifiers: [{ label: 'Anel do Escudo', value: 1 }] });
    for (const viewer of [p1, p2]) {
      const text = JSON.stringify(projectActionCard(card, viewer));
      expect(text).not.toContain('Anel do Escudo');
      expect(text).not.toMatch(/"ac(Modifiers)?":/);
    }
  });

  it('a ring in the backpack, one not attuned, or one of another campaign changes nothing', async () => {
    const plain = await ring();
    const attunable = await libraryItem('Anel', [always('ac', { do: 'bonus', to: 'ac', amount: 1 })], { requiresAttunement: true });
    const foreign = await libraryItem('Anel', [always('ac', { do: 'bonus', to: 'ac', amount: 1 })], { campaignId: otherCampaignId });
    for (const entry of [worn(plain, { slot: undefined, equipped: false }), worn(attunable), worn(foreign)]) {
      await setSheet(heroId, sheetWith([entry]));
      const target = ok(await claw(seq(7, 4))).card.targets[0];
      expect(target).toMatchObject({ ac: 12, attack: { hit: true } });
      expect(target.acModifiers).toBeUndefined();
    }
  });

  it('a raised DEX reaches the AC through light armour, not through heavy', async () => {
    const gloves = await libraryItem('Luvas Ágeis', [always('dex', { do: 'ability', ability: 'dex', mode: 'set', value: 18 })]);
    const armour = (slug: string) => ({ id: 'arm', name: slug, quantity: 1, slot: 'armor', equipped: true, compendiumRef: { bookId: BOOK, slug } });
    const ac = async (slug: string) => (await effectiveFor(campaignId, { ...sheetWith([worn(gloves), armour(slug)]), armorClass: 15 })).sheet.armorClass;
    expect(await ac('couro')).toBe(17);
    expect(await ac('placas')).toBe(15);
  });
});

describe('a library weapon built on a net', () => {
  const net = async (...effects: unknown[]) => {
    const { itemId } = ok(await giveItem(campaignId, gm, heroId, { campaignItemId: await libraryItem('Rede Viva', effects, { kind: 'weapon', baseWeaponRef: { bookId: BOOK, slug: 'rede' } }) }, 1));
    ok(await equipItem(campaignId, p1, heroId, itemId, 'main'));
  };
  const stick = { id: 'preso', when: { on: 'hit', scope: 'thisWeapon' }, if: [], do: { do: 'applyCondition', condition: 'restrained' }, limit: { kind: 'always' } };

  it.each(['', '0d0+2'])('attacks with DEX, deals nothing and does what it does on a hit (stored damage "%s")', async (damageRoll) => {
    await net(stick);
    const sheet = await stored(heroId);
    const row = sheet.attacks.length - 1;
    expect(sheet.attacks[row]).toMatchObject({ name: 'Rede Viva', attackBonus: 5, damageRoll: '' });
    sheet.attacks[row] = { ...sheet.attacks[row], damageRoll };
    await setSheet(heroId, sheet);
    const { card } = ok(await resolveAction(campaignId, p1, act({ actionId: `attack:${row}`, targetTokenId: 'beast' }), seq(10)));
    expect(card.targets[0]).toMatchObject({ attack: { total: 15, hit: true }, hpAfter: 60, conditions: [{ name: 'Restrained', status: 'applied' }] });
    expect(card.targets[0].damage).toBeUndefined();
  });

  it('follows a changed DEX and not a changed STR, as the book says of a net', async () => {
    await net();
    const bonusWith = async (ability: string) => {
      const sheet = await stored(heroId);
      sheet.inventory.push(worn(await libraryItem(ability, [always(ability, { do: 'ability', ability, mode: 'set', value: 20 })])));
      return (await effectiveFor(campaignId, sheet)).sheet.attacks!.find((a) => a.name === 'Rede Viva')!.attackBonus;
    };
    expect(await bonusWith('str')).toBe(5);
    expect(await bonusWith('dex')).toBe(8);
    await prisma.campaignBook.delete({ where: { campaignId_bookId: { campaignId, bookId: BOOK } } });
    try {
      expect(await bonusWith('dex')).toBe(5);
    } finally {
      await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
    }
  });
});

describe('abilities, attacks and spells', () => {
  it('STR 19 changes the attack and the damage of a weapon, and the stored sheet keeps its numbers', async () => {
    const belt = await libraryItem('Cinto do Gigante', [always('str', { do: 'ability', ability: 'str', mode: 'set', value: 19 })]);
    const before = sheetWith([worn(belt)]);
    await setSheet(heroId, before);
    const { card } = ok(await resolveAction(campaignId, p1, act({ targetTokenId: 'beast' }), seq(10, 5)));
    expect(card.targets[0].attack!.total).toBe(17);
    expect(card.targets[0].damage![0].total).toBe(9);
    expect(await stored(heroId)).toEqual(before);
  });

  it('a book weapon with finesse follows DEX though its row does not say it has finesse', async () => {
    const gloves = await libraryItem('Luvas Ágeis', [always('dex', { do: 'ability', ability: 'dex', mode: 'set', value: 18 })]);
    await setSheet(heroId, sheetWith([worn(gloves)]));
    const { card } = ok(await resolveAction(campaignId, p1, act({ actionId: 'attack:1', targetTokenId: 'beast' }), seq(10, 5)));
    expect(card.targets[0].attack!.total).toBe(17);
    expect(card.targets[0].damage![0].total).toBe(9);
  });

  it('a weapon of a book the campaign has turned off is read off its row alone', async () => {
    const gloves = await libraryItem('Luvas Ágeis', [always('dex', { do: 'ability', ability: 'dex', mode: 'set', value: 18 })]);
    const rapier = async () => (await effectiveFor(campaignId, sheetWith([worn(gloves)]))).sheet.attacks![1].attackBonus;
    expect(await rapier()).toBe(7);
    await prisma.campaignBook.delete({ where: { campaignId_bookId: { campaignId, bookId: BOOK } } });
    try {
      expect(await rapier()).toBe(5);
    } finally {
      await prisma.campaignBook.create({ data: { campaignId, bookId: BOOK } });
    }
  });

  it('a spell DC bonus is on the card, with its item for the GM and the caster only', async () => {
    const wand = await libraryItem('Varinha Firme', [always('dc', { do: 'bonus', to: 'spellDc', amount: 2 })]);
    await setSheet(heroId, sheetWith([worn(wand)]));
    // 2d6, then the beast's save: 15 passes DC 14, not 16.
    const { card } = ok(await resolveAction(campaignId, p1, act({ actionId: `spell:${BOOK}/estouro`, targetTokenId: 'beast' }), seq(3, 3, 15)));
    expect(card.save).toMatchObject({ dc: 16, modifiers: [{ label: 'Varinha Firme', value: 2 }] });
    expect(card.targets[0].save).toMatchObject({ dc: 16, total: 15, success: false });
    expect(projectActionCard(card, p1).save).toMatchObject({ dc: 16, modifiers: [{ label: 'Varinha Firme', value: 2 }] });
    expect(JSON.stringify(projectActionCard(card, p2))).not.toContain('Varinha');
    // The slot is spent on the stored sheet, whose other bonus is still absent.
    const after = await stored(heroId);
    expect(after.spellcasting.slots['1'].expended).toBe(1);
    expect(after.spellcasting.spellSaveDCOtherBonus).toBeUndefined();
  });

  it('speed counts in the movement budget', async () => {
    const boots = await libraryItem('Botas Velozes', [always('sp', { do: 'speed', amount: 10 })], { kind: 'boots' });
    const { sheet } = await effectiveFor(campaignId, sheetWith([worn(boots, { slot: 'feet' })]));
    expect(speedFeetFor(token({ id: 'hero' }), sheet)).toBe(40);

    await setSheet(heroId, sheetWith([worn(boots, { slot: 'feet' })]));
    setState(campaignId, beginTurn({
      active: true, round: 1, currentTokenId: null,
      combatants: [{ tokenId: 'hero', mapId, name: 'Heroína', imageUrl: '', initiative: 10, hp: null, type: 'player', disposition: null, characterId: heroId }],
    }, 'hero'));
    try {
      expect(await listActions(campaignId, p1, mapId, 'hero')).toMatchObject({ combat: { budgetFeet: 40 } });
    } finally {
      clearState(campaignId);
    }
    await flushCombatWrites();
  });
});

describe('numbers a raised ability changes', () => {
  /** The hero of the invented class, knowing the invented spells, wearing an item that sets each ability named. */
  async function raised(...abilities: [string, number][]) {
    const item = await libraryItem('Tiara', abilities.map(([ability, value]) => always(ability, { do: 'ability', ability, mode: 'set', value })));
    const data = sheetWith([worn(item)]);
    data.origin = { class: { bookId: BOOK, slug: 'inventada' } };
    data.hp.current = 10;
    data.spellcasting.spells = ['cura', 'cura-dupla', 'seta', 'onda'].map((slug) => (
      { level: slug.startsWith('cura') ? 1 : 0, name: slug, prepared: true, ritual: false, concentration: false, compendiumRef: { bookId: BOOK, slug } }));
    await setSheet(heroId, data);
  }
  const spell = (slug: string, over: Partial<ActionRequest>, rng: Rng) => resolveAction(campaignId, p1, act({ actionId: `spell:${BOOK}/${slug}`, ...over }), rng);
  const featureId = (key: string) => `feature:${BOOK}/inventada/${key}`;
  const tiara = (value: number, on: string) => ({ label: 'Tiara', value, on });

  it('names the item behind a spell healing, on every target, for the GM and the caster only', async () => {
    await raised(['int', 20]);
    const one = ok(await spell('cura', { targetTokenId: 'hero' }, seq(4))).card;
    expect(one.targets[0]).toMatchObject({ healing: 9, modifiers: [tiara(2, 'healing')] });
    expect((projectActionCard(one, p1) as any).targets[0].modifiers).toEqual([tiara(2, 'healing')]);
    expect(JSON.stringify(projectActionCard(one, p2))).not.toContain('Tiara');
    const two = ok(await spell('cura-dupla', { targetTokenIds: ['hero', 'ally'] }, seq(4))).card;
    expect(two.targets.map((t) => [t.healing, t.modifiers])).toEqual([[9, [tiara(2, 'healing')]], [9, [tiara(2, 'healing')]]]);
  });

  it('names the item behind the modifier a spell adds to its damage', async () => {
    await raised(['int', 20]);
    const attack = ok(await spell('seta', { targetTokenId: 'beast' }, seq(15, 3))).card;
    expect(attack.targets[0].damage![0].total).toBe(8);
    expect(attack.targets[0].modifiers).toContainEqual(tiara(2, 'damage'));
    // The damage of a save is rolled once for every target, so its origin is the card's.
    const save = ok(await spell('onda', { targetTokenId: 'beast' }, seq(3, 2))).card;
    expect(save.damageRoll![0].total).toBe(8);
    expect(save.modifiers).toEqual([tiara(2, 'damage')]);
    expect((projectActionCard(save, p1) as any).modifiers).toEqual([tiara(2, 'damage')]);
    expect(JSON.stringify(projectActionCard(save, p2))).not.toContain('Tiara');
  });

  it('names the item behind an unarmed strike, by the ability the strike uses', async () => {
    const strike = async (rng: Rng) => ok(await resolveAction(campaignId, p1, act({ actionId: featureId('socos'), targetTokenIds: ['beast'] }), rng)).card.targets[0];
    await raised(['str', 20]);
    // STR +5 in place of DEX +2, with proficiency +3.
    const hit = await strike(seq(10, 2));
    expect(hit).toMatchObject({ attacks: [{ total: 18, hit: true }], damage: [{ total: 7 }], modifiers: [tiara(3, 'attack'), tiara(3, 'damage')] });
    expect((await strike(seq(2))).modifiers).toEqual([tiara(3, 'attack')]);
    // STR 12 is still below DEX: the strike does not change.
    await raised(['str', 12]);
    expect(await strike(seq(10, 2))).toMatchObject({ attacks: [{ total: 15 }], damage: [{ total: 4 }] });
    expect((await strike(seq(10, 2))).modifiers).toBeUndefined();
  });

  it('a raised CHA counts in a feature healing and in its pool, through use, rest and undo', async () => {
    await raised(['cha', 16]);
    const breathe = () => resolveAction(campaignId, p1, act({ actionId: featureId('alento') }), seq(1));
    const pool = async () => ((await listActions(campaignId, p1, mapId, 'hero')) as any).options.find((o: any) => o.id === featureId('alento')).uses;
    expect(await pool()).toEqual({ left: 3, max: 3 });
    const cards = [ok(await breathe()), ok(await breathe()), ok(await breathe())];
    expect(cards[0].card.targets[0]).toMatchObject({ healing: 4, modifiers: [tiara(3, 'healing')] });
    expect(await breathe()).toEqual({ ok: false, error: 'Sem usos restantes.' });
    const rested = ok(await takeRest(campaignId, gm, [heroId], 'long'));
    expect(await pool()).toEqual({ left: 3, max: 3 });
    ok(await undoAction(campaignId, gm, rested.messageId));
    expect(await pool()).toEqual({ left: 0, max: 3 });
    ok(await undoAction(campaignId, gm, cards[2].messageId));
    expect(await pool()).toEqual({ left: 1, max: 3 });
  });
});

describe('saving throws', () => {
  const helm = () => libraryItem('Elmo do Vigia', [
    always('adv', { do: 'rollMode', mode: 'advantage', on: 'save', ability: 'dex' }),
    always('plus', { do: 'bonus', to: 'save', amount: 1, ability: 'dex' }),
  ]);
  const origin = [{ label: 'Elmo do Vigia', value: 1 }, { label: 'Elmo do Vigia', mode: 'advantage' }];

  it('advantage and a bonus on DEX saves count in the pending save and in the one rolled at once', async () => {
    const item = await helm();
    await setSheet(heroId, sheetWith([worn(item)]));
    await setSheet(npcId, sheetWith([worn(item)]));
    // 2d6, then the ally's two d20s; the hero waits for its player.
    const { card, messageId } = ok(await breath(seq(3, 3, 2, 10)));
    const of = (c: ActionCard, id: string) => c.targets.find((t) => t.tokenId === id)!.save!;
    expect(of(card, 'ally')).toMatchObject({ status: 'rolled', mode: 'advantage', d20s: [2, 10], bonus: 3, total: 13, success: true, modifiers: origin });
    expect(of(card, 'hero')).toMatchObject({ status: 'pending', bonus: 3, modifiers: origin });
    const saveSeen = (viewer: Viewer, id: string) => (projectActionCard(card, viewer) as any).targets.find((t: any) => t.tokenId === id).save;
    expect(saveSeen(p1, 'hero').modifiers).toEqual(origin);
    expect(saveSeen(p1, 'ally').modifiers).toBeUndefined();
    expect(JSON.stringify(projectActionCard(card, p2))).not.toContain('Elmo');

    const rolled = ok(await rollPendingSave(campaignId, p1, { messageId, targetTokenId: 'hero', mode: 'normal' }, seq(4, 11)));
    expect(of(rolled.card, 'hero')).toMatchObject({ mode: 'advantage', d20s: [4, 11], total: 14, success: true });
  });

  it('a disadvantage picked cancels any number of advantages, and an item taken off before the roll no longer counts', async () => {
    const item = await helm();
    await setSheet(heroId, sheetWith([worn(item), worn(item, { id: 'second', slot: 'ring2' })]));
    const first = ok(await breath(seq(3, 3, 10)));
    const cancelled = ok(await rollPendingSave(campaignId, p1, { messageId: first.messageId, targetTokenId: 'hero', mode: 'disadvantage' }, seq(4)));
    expect(cancelled.card.targets.find((t) => t.tokenId === 'hero')!.save).toMatchObject({ mode: 'normal', d20s: [4], bonus: 4 });

    const second = ok(await breath(seq(3, 3, 10)));
    await setSheet(heroId, sheetWith([]));
    const plain = ok(await rollPendingSave(campaignId, p1, { messageId: second.messageId, targetTokenId: 'hero', mode: 'normal' }, seq(4))).card.targets.find((t) => t.tokenId === 'hero')!.save!;
    expect(plain).toMatchObject({ mode: 'normal', bonus: 2, total: 6 });
    expect(plain.modifiers).toBeUndefined();
  });

  it('an effect that asks for low hit points counts once the same action has taken them', async () => {
    const charm = await libraryItem('Amuleto Teimoso', [always('low', { do: 'bonus', to: 'save', amount: 5 }, [{ is: 'selfHp', band: 'belowHalf' }])]);
    await setSheet(npcId, { ...sheetWith([worn(charm)]), hp: { current: 22, maximum: 40, temporary: 0 } });
    await prisma.map.update({
      where: { id: mapId },
      data: { tokens: [token({ id: 'ally', name: 'Aliada', position: { x: 9, y: 10 }, characterId: npcId, type: 'npc' }), token({ id: 'beast', name: 'Fera', position: { x: 10, y: 10 }, type: 'npc', statBlock })] },
    });
    // Hits for 8+3 (22 to 11), 2d8 of poison, then the CON save at 1+5.
    const { card } = ok(await resolveAction(campaignId, gm, act({ actorTokenId: 'beast', actionId: 'npc:actions:2', targetTokenId: 'ally' }), seq(15, 8, 2, 2, 5)));
    expect(card.targets[0].save).toMatchObject({ bonus: 6, total: 11, success: true, modifiers: [{ label: 'Amuleto Teimoso', value: 5 }] });
  });

  it('+1 on CON saves and an advantage keep a concentration, and only the GM and its player read the items', async () => {
    const holding = (inventory: any[]) => ({ ...sheetWith(inventory), concentratingOn: { name: 'Teia' } });
    const stone = await libraryItem('Pedra da Sorte', [always('con', { do: 'bonus', to: 'save', amount: 1, ability: 'con' })]);
    const check = async (inventory: any[], rng: Rng) => {
      await setSheet(heroId, holding(inventory));
      const hit = ok(await claw(seq(15, 4)));
      return ok(await rollConcentration(campaignId, p1, hit.messageId, 'hero', rng));
    };
    const without = await check([], seq(8));
    expect(without).toMatchObject({ total: 9, kept: false });
    expect(without.card).not.toHaveProperty('modifiers');
    expect(without.card).not.toHaveProperty('d20s');

    const kept = await check([worn(stone)], seq(8));
    expect(kept).toMatchObject({ total: 10, kept: true, card: { bonus: 2, modifiers: [{ label: 'Pedra da Sorte', value: 1 }] } });
    expect(metadataFor(kept.card, gm)).toMatchObject({ modifiers: [{ label: 'Pedra da Sorte', value: 1 }] });
    expect(metadataFor(kept.card, p1)).toMatchObject({ total: 10, modifiers: [{ label: 'Pedra da Sorte', value: 1 }] });
    expect(metadataFor(kept.card, p1)).not.toHaveProperty('controllerUserIds');
    expect(metadataFor(kept.card, p2)).toMatchObject({ total: 10 });
    expect(JSON.stringify(metadataFor(kept.card, p2))).not.toContain('Pedra');

    const steady = await libraryItem('Broche Firme', [always('adv', { do: 'rollMode', mode: 'advantage', on: 'save' })]);
    expect((await check([worn(steady)], seq(2, 12))).card).toMatchObject({ d20s: [2, 12], d20: 12, mode: 'advantage', kept: true });
  });
});

describe('what is read', () => {
  it('a sheet with no library item in a slot costs no query and is returned as it is', async () => {
    const noDb = new Proxy({}, { get: () => { throw new Error('no query expected'); } }) as any;
    const sheet = sheetWith([{ id: 'a', name: 'Corda', quantity: 1, slot: 'main' }, worn('some-item', { slot: undefined })]);
    expect(await activeEffectsFor(campaignId, sheet, noDb)).toEqual([]);
    expect((await effectiveFor(campaignId, sheet, undefined, noDb)).sheet).toBe(sheet);
  });

  it('facts come from the sheet and the token of a character, and from the token of a monster', () => {
    const marked = token({ id: 'x', conditions: ['Poisoned', 'Concentrating'], hp: { current: 5, max: 9 }, statBlock });
    expect(factsOf(marked, null)).toEqual({ concentrating: true, conditions: ['Poisoned', 'Concentrating'], creatureType: 'Morto-vivo Médio', hp: { current: 5, max: 9 } });
    const sheet = { ...sheetWith([]), conditions: ['Prone'], concentratingOn: { name: 'Teia' } };
    expect(factsOf(token({ id: 'x', conditions: ['Poisoned'] }), sheet)).toEqual({ concentrating: true, conditions: ['Prone', 'Poisoned'], hp: { current: 40, max: 40 } });
  });

  it('the bar offers the spell with the DC the items give', async () => {
    const wand = await libraryItem('Varinha Firme', [always('dc', { do: 'bonus', to: 'spellDc', amount: 2 })]);
    await setSheet(heroId, sheetWith([worn(wand)]));
    const listed = await listActions(campaignId, p1, mapId, 'hero');
    if ('error' in listed) throw new Error(listed.error);
    expect(listed.options.find((o) => o.id === `spell:${BOOK}/estouro`)!.saveDc).toBe(16);
  });
});

describe('GET /api/characters/:id/effective', () => {
  async function get(email: string, path: string) {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    return agent.get(path);
  }

  it('answers the numbers and what changed them, to whoever may read the sheet', async () => {
    const ring = await libraryItem('Anel do Escudo', [always('ac', { do: 'bonus', to: 'ac', amount: 1 })]);
    const before = sheetWith([worn(ring)]);
    await setSheet(heroId, before);
    for (const email of [emails[0], emails[1]]) {
      const res = await get(email, `/api/characters/${heroId}/effective`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        armorClass: 13, speed: 30, stats: before.stats, savingThrows: before.savingThrows, skills: before.skills, spellSaveDc: 14, spellAttackBonus: 6,
        changes: [{ field: 'armorClass', from: 12, to: 13, sources: [{ itemId: `e-${ring}`, itemName: 'Anel do Escudo', effectId: 'ac' }] }],
        rollModes: [],
      });
    }
    expect(await stored(heroId)).toEqual(before);
  });

  it('answers the skill, custom skill and initiative totals the server rolls', async () => {
    const stone = await libraryItem('Pedra da Sorte', [always('skill', { do: 'bonus', to: 'skill', amount: 1 }), always('init', { do: 'bonus', to: 'initiative', amount: 2 })]);
    await setSheet(heroId, { ...sheetWith([worn(stone)]), customSkills: [{ name: 'Ferramentas', ability: 'dexterity' }] });
    const { body } = await get(emails[0], `/api/characters/${heroId}/effective`);
    expect(body.changes.map((c: any) => [c.field, c.from, c.to])).toEqual([
      ['skills.athletics.bonus', 0, 1], ['customSkills.0.bonus', 2, 3], ['initiative', 2, 4],
    ]);
    expect(body.skills.athletics.bonus).toBe(1);
  });

  it('answers the advantage an item gives on saves', async () => {
    const mantle = await libraryItem('Manto', [always('save', { do: 'rollMode', mode: 'advantage', on: 'save', ability: 'dex' })]);
    await setSheet(heroId, { ...sheetWith([worn(mantle)]), savingThrows: { dexterity: { proficient: false, bonus: 2 } } });
    const { body } = await get(emails[0], `/api/characters/${heroId}/effective`);
    expect(body.rollModes).toEqual([{ field: 'savingThrows.dexterity', mode: 'advantage', sources: [{ itemId: `e-${mantle}`, itemName: 'Manto', effectId: 'save' }] }]);
  });

  it('refuses an outsider as the sheet does', async () => {
    const [effective, sheet] = [await get(emails[3], `/api/characters/${heroId}/effective`), await get(emails[3], `/api/characters/${heroId}`)];
    expect(effective.status).toBe(404);
    expect([effective.status, effective.body]).toEqual([sheet.status, sheet.body]);
  });

  it('counts, for an attack row, the bonuses of its rolls that always apply, and the roll of the bar gives the same number', async () => {
    const on = (trigger: string, scope: string) => ({ when: { on: trigger, scope } });
    const bonus = (id: string, to: string, amount: number, over: Record<string, unknown> = {}) => ({ ...always(id, { do: 'bonus', to, amount }), ...over });
    const sword = await libraryItem('Lâmina', [
      bonus('hit', 'attack', 1, on('attack', 'thisWeapon')),
      bonus('dmg', 'damage', 2, on('hit', 'thisWeapon')),
      bonus('if', 'attack', 5, { ...on('attack', 'thisWeapon'), if: [{ is: 'targetConcentrating' }] }),
      bonus('few', 'attack', 9, { ...on('attack', 'thisWeapon'), limit: { kind: 'charges', max: 1, recharge: 'long' } }),
      bonus('far', 'attack', 7, on('attack', 'ranged')),
    ], { kind: 'weapon' });
    const ring = await libraryItem('Anel', [bonus('all', 'attack', 1)]);
    const sheet = sheetWith([worn(sword, { id: 'blade', slot: 'main' }), worn(ring)]);
    sheet.attacks[0] = { ...sheet.attacks[0], itemId: 'blade', additionalDamage: [{ label: 'Duas mãos', damageRoll: '1d10', damageType: 'cortante' }, { label: 'Fogo', damageRoll: '1d6', damageType: 'fogo' }] };
    await setSheet(heroId, sheet);
    const { changes } = (await get(emails[1], `/api/characters/${heroId}/effective`)).body;
    const changed = (field: string) => changes.find((c: any) => c.field === field);
    expect(changed('attacks.0.attackBonus')).toMatchObject({ from: 3, to: 5 });
    expect(changed('attacks.0.attackBonus').sources.map((s: any) => s.itemName).sort()).toEqual(['Anel', 'Lâmina']);
    expect(changed('attacks.0.damageRoll')).toMatchObject({ from: 0, to: 2 });
    expect(changed('attacks.0.additionalDamage.0.damageRoll')).toMatchObject({ from: 0, to: 2 });
    expect(changed('attacks.0.additionalDamage.1.damageRoll')).toBeUndefined();
    expect(changed('attacks.1.attackBonus')).toMatchObject({ from: 5, to: 6 });
    expect(changed('attacks.1.damageRoll')).toBeUndefined();
    // The resolver adds them itself: the sheet it starts from has none.
    expect((await effectiveFor(campaignId, sheet)).changes).toEqual([]);
    const { card } = ok(await resolveAction(campaignId, p1, act({ targetTokenId: 'beast' }), seq(10, 4, 4)));
    expect(card.targets[0].attack!.total).toBe(10 + 5);
    expect(await stored(heroId)).toMatchObject({ attacks: [{ attackBonus: 3 }, { attackBonus: 5 }] });
  });

  it('adds them to what an ability an item raises already changed of the row', async () => {
    const both = await libraryItem('Luvas', [always('str', { do: 'ability', ability: 'str', mode: 'set', value: 18 }), { ...always('hit', { do: 'bonus', to: 'attack', amount: 1 }), when: { on: 'attack', scope: 'anyWeapon' } }]);
    await setSheet(heroId, sheetWith([worn(both)]));
    const { changes } = (await get(emails[1], `/api/characters/${heroId}/effective`)).body;
    expect(changes.filter((c: any) => c.field === 'attacks.0.attackBonus')).toMatchObject([{ from: 3, to: 8 }]);
    expect(changes.find((c: any) => c.field === 'attacks.0.damageRoll')).toMatchObject({ from: 0, to: 4 });
  });
});
