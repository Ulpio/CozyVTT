import type { EffectAction, ItemEffect } from '../../../utils/itemEffects';
import type { FifthEditionCharacterData } from '../../../validators/game-systems/fifthEdition.schema';
import { effectiveSheet } from '../effectiveSheet';
import { shownChanges, shownRollModes } from '../shownChanges';
import type { ActiveEffect, CreatureFacts } from '../types';

const nobody: CreatureFacts = { concentrating: false, conditions: [] };
const active = (itemName: string, action: EffectAction, over: Partial<ItemEffect> = {}): ActiveEffect => ({
  source: { itemId: itemName, itemName, effectId: 'e' },
  effect: { id: 'e', when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...over, do: action },
  usesLeft: null,
});
const sheet = {
  proficiencyBonus: 2,
  stats: { dexterity: { score: 10, modifier: 0 }, intelligence: { score: 12, modifier: 1 } },
  skills: { stealth: { proficient: true, expertise: false, bonus: 99, otherBonus: 1 }, arcana: { proficient: false, expertise: false, bonus: 1 } },
  // The nameless row is not a skill, so it takes no place in the numbering.
  customSkills: [{ name: '', ability: 'dexterity' }, { name: 'Ferramentas', ability: 'dexterity' }, { name: 'Ferramentas', ability: 'intelligence' }],
} as unknown as FifthEditionCharacterData;

function shown(items: ActiveEffect[]) {
  const { sheet: effective, changes } = effectiveSheet(sheet, items, { body: undefined, shield: false }, nobody);
  const { skills, changes: all } = shownChanges(sheet, effective, items, changes);
  return { skills, changes: Object.fromEntries(all.map((c) => [c.field, [c.from, c.to, c.sources.map((s) => s.itemName).join('+')]])), count: all.length };
}

const gloves = active('Luvas', { do: 'ability', ability: 'dex', mode: 'set', value: 18 });
const stone = active('Pedra', { do: 'bonus', to: 'skill', amount: 1 });
const sentinel = active('Sentinela', { do: 'bonus', to: 'initiative', amount: 3 });

it('changes nothing for a sheet with no such items', () => {
  const { sheet: effective, changes } = effectiveSheet(sheet, [], { body: undefined, shield: false }, nobody);
  expect(shownChanges(sheet, effective, [], changes)).toEqual({ skills: sheet.skills, changes: [] });
});

it('adds skill bonuses to the book\'s skills and the player\'s own, by their place among those on the sheet', () => {
  const { changes, skills } = shown([stone]);
  expect(changes).toEqual({
    'skills.stealth.bonus': [3, 4, 'Pedra'],
    'skills.arcana.bonus': [1, 2, 'Pedra'],
    'customSkills.0.bonus': [0, 1, 'Pedra'],
    'customSkills.1.bonus': [1, 2, 'Pedra'],
  });
  expect(skills?.stealth).toMatchObject({ otherBonus: 2 });
  expect(skills?.arcana).toMatchObject({ bonus: 2 });
});

it('puts an ability and a bonus on one number in one change', () => {
  const { changes, count } = shown([gloves, stone, sentinel]);
  expect(changes).toMatchObject({
    'skills.stealth.bonus': [3, 8, 'Luvas+Pedra'],
    'skills.arcana.bonus': [1, 2, 'Pedra'],
    'customSkills.0.bonus': [0, 5, 'Luvas+Pedra'],
    'customSkills.1.bonus': [1, 2, 'Pedra'],
    initiative: [0, 7, 'Luvas+Sentinela'],
  });
  expect(count).toBe(Object.keys(changes).length);
});

it('leaves out what hangs on a condition or has a limit', () => {
  const items = [
    active('Anel', { do: 'bonus', to: 'skill', amount: 1 }, { if: [{ is: 'selfHp', band: 'full' }] }),
    active('Varinha', { do: 'bonus', to: 'initiative', amount: 1 }, { limit: { kind: 'oncePerTurn' } }),
  ];
  expect(shown(items).changes).toEqual({});
});

describe('the advantage and disadvantage items give', () => {
  const saver = { ...sheet, savingThrows: { dexterity: { proficient: false, bonus: 0 }, wisdom: { proficient: false, bonus: 0 } } } as unknown as FifthEditionCharacterData;
  const modes = (items: ActiveEffect[]) => shownRollModes(saver, items).map((m) => [m.field, m.mode, m.sources.map((s) => s.itemName).join('+')]);

  it('is told for each save and skill it reaches, the items of one mode together', () => {
    expect(modes([
      active('Capa', { do: 'rollMode', mode: 'advantage', on: 'save' }),
      active('Anel', { do: 'rollMode', mode: 'advantage', on: 'save', ability: 'dex' }),
      active('Cota', { do: 'rollMode', mode: 'disadvantage', on: 'skill', skill: 'stealth' }),
    ])).toEqual([
      ['savingThrows.dexterity', 'advantage', 'Capa+Anel'],
      ['savingThrows.wisdom', 'advantage', 'Capa'],
      ['skills.stealth', 'disadvantage', 'Cota'],
    ]);
  });

  it('reaches the player\'s own skills, by the numbering of their bonuses', () => {
    expect(modes([active('Luvas', { do: 'rollMode', mode: 'advantage', on: 'skill', ability: 'int' })])).toEqual([
      ['skills.arcana', 'advantage', 'Luvas'],
      ['customSkills.1', 'advantage', 'Luvas'],
    ]);
  });

  it('leaves out attacks, and what hangs on a condition or has a limit', () => {
    expect(modes([
      active('Espada', { do: 'rollMode', mode: 'advantage', on: 'attack' }),
      active('Anel', { do: 'rollMode', mode: 'advantage', on: 'save' }, { if: [{ is: 'selfHp', band: 'full' }] }),
      active('Varinha', { do: 'rollMode', mode: 'advantage', on: 'save' }, { limit: { kind: 'oncePerTurn' } }),
    ])).toEqual([]);
  });
});
