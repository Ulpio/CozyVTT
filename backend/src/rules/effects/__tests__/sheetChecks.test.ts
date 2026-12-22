import type { EffectAction, ItemEffect } from '../../../utils/itemEffects';
import type { FifthEditionCharacterData } from '../../../validators/game-systems/fifthEdition.schema';
import { runningStates, statesInArmour, type ActorFeature } from '../../actions/features';
import type { RollMode } from '../../actions/types';
import { effectiveSheet } from '../effectiveSheet';
import { sheetCheck, skillModifiers, type SheetCheck, type StateBenefits } from '../sheetChecks';
import type { ActiveEffect, CreatureFacts } from '../types';

type Data = FifthEditionCharacterData;

const nobody: CreatureFacts = { concentrating: false, conditions: [] };
const active = (itemName: string, action: EffectAction, over: Partial<ItemEffect> = {}): ActiveEffect => ({
  source: { itemId: itemName, itemName, effectId: 'e' },
  effect: { id: 'e', when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...over, do: action },
  usesLeft: null,
});
const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
const sheetOf = (over: Record<string, unknown> = {}): Data =>
  ({
    level: 1,
    proficiencyBonus: 2,
    stats: { strength: stat(16), dexterity: stat(10), constitution: stat(14), intelligence: stat(10), wisdom: stat(12), charisma: stat(8) },
    savingThrows: { strength: { proficient: true, bonus: 5 }, constitution: { proficient: true, bonus: 4 } },
    skills: {
      stealth: { proficient: true, expertise: false, bonus: 5 },
      perception: { proficient: false, expertise: false, bonus: 1 },
      athletics: { proficient: true, expertise: false, bonus: 5 },
    },
    ...over,
  }) as unknown as Data;

/** The check on the stored sheet as its items leave it, the way a caller asks for it. */
function check(
  asks: SheetCheck,
  { sheet = sheetOf(), items = [], states = [], asked = 'normal', self = nobody }: { sheet?: Data; items?: ActiveEffect[]; states?: StateBenefits[]; asked?: RollMode; self?: CreatureFacts } = {},
) {
  const { sheet: effective, changes } = effectiveSheet(sheet, items, { body: undefined, shield: false }, self);
  return sheetCheck(effective, items, states, asks, asked, self, changes);
}

const ability = (key: 'str' | 'dex' | 'con' | 'wis'): SheetCheck => ({ kind: 'ability', ability: key });
const save = (key: 'str' | 'dex' | 'con' | 'wis'): SheetCheck => ({ kind: 'save', ability: key });
const skill = (key: string): SheetCheck => ({ kind: 'skill', skill: key });
const custom = (name: string, key: 'str' | 'dex' | 'wis' | 'int' = 'dex'): SheetCheck => ({ kind: 'customSkill', name, ability: key });
const initiative: SheetCheck = { kind: 'initiative' };
const bonus = (to: 'skill' | 'save' | 'initiative', amount: number, over: object = {}): EffectAction => ({ do: 'bonus', to, amount, ...over });
const mode = (on: 'skill' | 'save' | 'attack', value: 'advantage' | 'disadvantage', over: object = {}): EffectAction => ({ do: 'rollMode', on, mode: value, ...over });
const dex19 = active('Luvas', { do: 'ability', ability: 'dex', mode: 'set', value: 19 });

describe('a sheet with no items', () => {
  it('rolls what the sheet shows, with nothing to name', () => {
    expect(check(ability('str'))).toEqual({ bonus: 3, mode: 'normal', modifiers: [] });
    expect(check(save('con'))).toEqual({ bonus: 4, mode: 'normal', modifiers: [] });
    expect(check(skill('stealth'))).toEqual({ bonus: 5, mode: 'normal', modifiers: [] });
    expect(check(initiative)).toEqual({ bonus: 0, mode: 'normal', modifiers: [] });
  });

  it('adds the other bonus of a save and a skill to what the scores give', () => {
    const sheet = sheetOf({
      savingThrows: { strength: { proficient: true, bonus: 99, otherBonus: 1 } },
      skills: { athletics: { proficient: true, expertise: true, bonus: 99, otherBonus: -1 } },
    });
    expect(check(save('str'), { sheet })?.bonus).toBe(6);
    expect(check(skill('athletics'), { sheet })?.bonus).toBe(6);
  });

  it('reads an ability check off the stored modifier, as the sheet rolls it', () => {
    expect(check(ability('str'), { sheet: sheetOf({ stats: { strength: { score: 16, modifier: 2 } } }) })?.bonus).toBe(2);
  });

  it('has no such check for a skill neither the book nor the sheet has', () => {
    expect(check(skill('Esgrima'))).toBeNull();
    expect(check(skill('constructor'))).toBeNull();
    expect(check(custom('Esgrima'))).toBeNull();
  });

  it('never gives NaN for an old sheet with parts missing', () => {
    const empty = {} as Data;
    for (const asks of [ability('str'), save('con'), skill('stealth'), initiative]) {
      expect(check(asks, { sheet: empty })).toEqual({ bonus: 0, mode: 'normal', modifiers: [] });
    }
    // Only the scores: they are all there is to go by.
    const scores = sheetOf({ savingThrows: undefined, skills: undefined });
    expect(check(save('con'), { sheet: scores })?.bonus).toBe(2);
    expect(check(skill('perception'), { sheet: scores })?.bonus).toBe(1);
    // Only the stored totals.
    const totals = sheetOf({ stats: undefined });
    expect(check(save('con'), { sheet: totals })?.bonus).toBe(4);
    expect(check(skill('stealth'), { sheet: totals })?.bonus).toBe(5);
  });
});

describe('bonuses to skills', () => {
  it('goes to the named skill alone', () => {
    const items = [active('Capa élfica', bonus('skill', 2, { skill: 'stealth' }))];
    expect(check(skill('stealth'), { items })).toEqual({ bonus: 7, mode: 'normal', modifiers: [{ label: 'Capa élfica', value: 2 }] });
    expect(check(skill('perception'), { items })).toEqual({ bonus: 1, mode: 'normal', modifiers: [] });
  });

  it('with no skill named, goes to every skill and to no plain ability check, save or initiative', () => {
    const items = [active('Pedra da sorte', bonus('skill', 1))];
    const sheet = sheetOf({ customSkills: [{ name: 'Ferramentas de ladrão', ability: 'dexterity', proficient: true }] });
    expect(check(skill('stealth'), { sheet, items })?.bonus).toBe(6);
    expect(check(skill('perception'), { sheet, items })?.bonus).toBe(2);
    expect(check(custom('Ferramentas de ladrão'), { sheet, items })).toEqual({ bonus: 3, mode: 'normal', modifiers: [{ label: 'Pedra da sorte', value: 1 }] });
    for (const asks of [ability('dex'), save('dex'), initiative]) expect(check(asks, { sheet, items })).toEqual({ bonus: 0, mode: 'normal', modifiers: [] });
  });

  it('with an ability, goes to the skills that use it', () => {
    const items = [active('Cinto', mode('skill', 'advantage', { ability: 'str' }))];
    expect(check(skill('athletics'), { items })).toEqual({ bonus: 5, mode: 'advantage', modifiers: [{ label: 'Cinto', mode: 'advantage' }] });
    expect(check(skill('stealth'), { items })?.mode).toBe('normal');
    expect(check(ability('str'), { items })?.mode).toBe('normal');
  });

  it('keeps a skill of the player with a book skill\'s name apart from it', () => {
    const sheet = sheetOf({ customSkills: [{ name: 'Stealth', ability: 'strength', otherBonus: 4 }, { name: 'stealth', ability: 'wisdom' }] });
    const items = [active('Capa élfica', bonus('skill', 2, { skill: 'stealth' })), active('Cinto', bonus('skill', 1, { ability: 'str' }))];
    expect(check(skill('stealth'), { sheet, items })?.bonus).toBe(7);
    expect(check(custom('Stealth', 'str'), { sheet, items })).toEqual({ bonus: 8, mode: 'normal', modifiers: [{ label: 'Cinto', value: 1 }] });
    expect(check(custom('stealth', 'wis'), { sheet, items })).toEqual({ bonus: 1, mode: 'normal', modifiers: [] });
  });

  it('tells two skills of the player with one name apart by their ability', () => {
    const sheet = sheetOf({
      customSkills: [
        { name: 'Ferramentas de ladrão', ability: 'dexterity', otherBonus: 1 },
        { name: 'Ferramentas de ladrão', ability: 'intelligence', otherBonus: 2 },
        { name: 'Ferramentas de ladrão', ability: 'intelligence', otherBonus: 9 },
      ],
    });
    expect(check(custom('Ferramentas de ladrão', 'dex'), { sheet })?.bonus).toBe(1);
    expect(check(custom('Ferramentas de ladrão', 'int'), { sheet })?.bonus).toBe(2);
    expect(check(custom('Ferramentas de ladrão', 'wis'), { sheet })).toBeNull();
  });

  it('leaves out a limited effect and one whose conditions do not hold', () => {
    const items = [
      active('Varinha', bonus('skill', 5), { limit: { kind: 'charges', max: 3, recharge: 'long' } }),
      active('Anel', bonus('skill', 1), { if: [{ is: 'selfHasCondition', condition: 'poisoned' }] }),
      active('Adaga', bonus('skill', 1), { if: [{ is: 'targetConcentrating' }] }),
    ];
    expect(check(skill('stealth'), { items })).toEqual({ bonus: 5, mode: 'normal', modifiers: [] });
    expect(check(skill('stealth'), { items, self: { concentrating: false, conditions: ['Poisoned'] } })?.modifiers).toEqual([{ label: 'Anel', value: 1 }]);
    const limited = active('Varinha', bonus('save', 5), { when: { on: 'save' }, limit: { kind: 'oncePerTurn' } });
    expect(check(save('con'), { items: [limited] })?.bonus).toBe(4);
  });

  it('gives a bonus that hangs on advantage once the mode is known', () => {
    const items = [active('Broche', bonus('skill', 2), { if: [{ is: 'rollMode', mode: 'advantage' }] })];
    expect(check(skill('stealth'), { items })?.bonus).toBe(5);
    expect(check(skill('stealth'), { items, asked: 'advantage' })?.bonus).toBe(7);
  });

  it('answers with the sources, for one moment', () => {
    const items = [active('Capa élfica', bonus('skill', 2, { skill: 'stealth' })), active('Botas', mode('skill', 'advantage', { skill: 'stealth' }))];
    expect(skillModifiers(items, { self: nobody }, 'stealth', 'dex')).toEqual({
      bonus: [{ value: 2, source: items[0].source }],
      modes: [{ value: 'advantage', source: items[1].source }],
    });
  });
});

describe('an ability an item changes', () => {
  it('is counted once in every check that uses it, and named', () => {
    const sheet = sheetOf({ customSkills: [{ name: 'Ferramentas de ladrão', ability: 'dexterity', proficient: true }] });
    const modifiers = [{ label: 'Luvas', value: 4 }];
    const items = [dex19];
    expect(check(ability('dex'), { sheet, items })).toEqual({ bonus: 4, mode: 'normal', modifiers });
    expect(check(save('dex'), { sheet, items })).toEqual({ bonus: 4, mode: 'normal', modifiers });
    expect(check(skill('stealth'), { sheet, items })).toEqual({ bonus: 9, mode: 'normal', modifiers });
    expect(check(custom('Ferramentas de ladrão'), { sheet, items })).toEqual({ bonus: 6, mode: 'normal', modifiers });
    expect(check(initiative, { sheet, items })).toEqual({ bonus: 4, mode: 'normal', modifiers });
    expect(check(skill('perception'), { sheet, items })?.modifiers).toEqual([]);
  });

  it('is not named when the character already had better', () => {
    const sheet = sheetOf({ stats: { ...sheetOf().stats, dexterity: stat(20) } });
    expect(check(ability('dex'), { sheet, items: [dex19] })).toEqual({ bonus: 5, mode: 'normal', modifiers: [] });
  });
});

describe('saving throws', () => {
  it('adds each item once, those of the effective sheet included, and names each', () => {
    const items = [active('Anel', bonus('save', 1)), active('Manto', bonus('save', 1, { ability: 'con' }))];
    expect(check(save('con'), { items })).toEqual({ bonus: 6, mode: 'normal', modifiers: [{ label: 'Anel', value: 1 }, { label: 'Manto', value: 1 }] });
    expect(check(save('str'), { items })).toEqual({ bonus: 6, mode: 'normal', modifiers: [{ label: 'Anel', value: 1 }] });
  });

  it('adds what the save itself triggers', () => {
    const items = [active('Anel', bonus('save', 1), { when: { on: 'save' } }), active('Elmo', mode('save', 'advantage', { ability: 'con' }))];
    expect(check(save('con'), { items })).toEqual({ bonus: 5, mode: 'advantage', modifiers: [{ label: 'Anel', value: 1 }, { label: 'Elmo', mode: 'advantage' }] });
  });

  it('gives the same total on an old sheet with no saves written down', () => {
    const sheet = sheetOf({ savingThrows: undefined });
    expect(check(save('con'), { sheet, items: [active('Anel', bonus('save', 1))] })).toEqual({ bonus: 3, mode: 'normal', modifiers: [{ label: 'Anel', value: 1 }] });
  });
});

describe('initiative', () => {
  it('is Dexterity, the sheet\'s other bonus and the items\' initiative bonus, never a skill one', () => {
    const items = [dex19, active('Sentinela', bonus('initiative', 3)), active('Pedra da sorte', bonus('skill', 1))];
    expect(check(initiative, { sheet: sheetOf({ initiativeBonus: 5 }), items })).toEqual({
      bonus: 12,
      mode: 'normal',
      modifiers: [{ label: 'Luvas', value: 4 }, { label: 'Sentinela', value: 3 }],
    });
  });

  it('keeps the other bonus of an old sheet that stores only the total', () => {
    const sheet = sheetOf({ initiative: 5 });
    expect(check(initiative, { sheet })?.bonus).toBe(5);
    expect(check(initiative, { sheet, items: [dex19] })?.bonus).toBe(9);
  });

  it('takes the advantage the sheet marks, unless something on it cancels it', () => {
    expect(check(initiative, { sheet: sheetOf({ initiativeAdvantage: true }) })).toEqual({ bonus: 0, mode: 'advantage', modifiers: [] });
    expect(check(initiative, { sheet: sheetOf({ initiativeAdvantage: true }), asked: 'disadvantage' })?.mode).toBe('normal');
    const tired = sheetOf({ initiativeAdvantage: true, exhaustionLevel: 1 });
    expect(check(initiative, { sheet: tired })?.mode).toBe('normal');
    expect(check(initiative, { sheet: tired, asked: 'advantage' })?.mode).toBe('normal');
  });
});

describe('advantage and disadvantage', () => {
  const lens = active('Lente', mode('skill', 'advantage'));
  const boots = active('Botas', mode('skill', 'advantage', { skill: 'stealth' }));
  const mail = active('Cota', mode('skill', 'disadvantage', { skill: 'stealth' }));

  it('cancel however many there are, and all are named', () => {
    expect(check(skill('stealth'), { items: [lens, boots, mail] })).toEqual({
      bonus: 5,
      mode: 'normal',
      modifiers: [{ label: 'Lente', mode: 'advantage' }, { label: 'Botas', mode: 'advantage' }, { label: 'Cota', mode: 'disadvantage' }],
    });
  });

  it('count what the player asked for', () => {
    expect(check(skill('stealth'), { items: [mail] })?.mode).toBe('disadvantage');
    expect(check(skill('stealth'), { items: [mail], asked: 'advantage' })?.mode).toBe('normal');
    expect(check(skill('perception'), { asked: 'disadvantage' })?.mode).toBe('disadvantage');
  });
});

describe('Rage', () => {
  const feature = { id: 'feature:livro/barbaro/rage', name: 'Fúria', level: 1, action: { kind: 'state', key: 'rage' } } as unknown as ActorFeature;
  const running = runningStates([feature], sheetOf({ activeStates: [feature.id] }));

  it('gives advantage on Strength checks, the skills that use it and its saves', () => {
    const sheet = sheetOf({ customSkills: [{ name: 'Queda de braço', ability: 'strength' }] });
    const states = statesInArmour(running, false);
    for (const asks of [ability('str'), skill('athletics'), custom('Queda de braço', 'str'), save('str')]) {
      expect(check(asks, { sheet, states })).toMatchObject({ mode: 'advantage', modifiers: [{ label: 'Fúria', mode: 'advantage' }] });
    }
    for (const asks of [ability('dex'), skill('stealth'), save('con'), initiative]) expect(check(asks, { sheet, states })).toMatchObject({ mode: 'normal', modifiers: [] });
  });

  it('gives nothing in heavy armour', () => {
    const states = statesInArmour(running, true);
    for (const asks of [ability('str'), skill('athletics'), save('str')]) expect(check(asks, { states })).toMatchObject({ mode: 'normal', modifiers: [] });
  });
});
