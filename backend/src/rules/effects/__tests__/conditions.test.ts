import type { AttackScope, EffectCondition } from '../../../utils/itemEffects';
import { conditionsHold, inEffectiveSheet, sameCondition, sameDamageType, scopeMatches } from '../conditions';
import type { CreatureFacts, MomentContext } from '../types';

const nobody: CreatureFacts = { concentrating: false, conditions: [] };
const holds = (condition: EffectCondition, ctx: Partial<MomentContext> = {}) => conditionsHold([condition], { self: nobody, ...ctx });

describe('sameCondition', () => {
  it.each([
    ['poisoned', 'Poisoned'],
    ['exhaustion', 'Exhausted'],
    ['poisoned', 'Envenenado'],
    ['invisible', 'INVISIVEL'],
    ['prone', 'Caído'],
    ['restrained', 'Impedido'],
    ['restrained', 'contido'],
    ['exhaustion', 'Exausto'],
    ['exhaustion', 'Exaustão'],
    ['blinded', 'Cega'],
    ['Amaldiçoado', 'amaldicoado'],
  ])('takes %s and %s as one', (a, b) => {
    expect(sameCondition(a, b)).toBe(true);
    expect(sameCondition(b, a)).toBe(true);
  });

  it('keeps two conditions apart', () => {
    expect(sameCondition('poisoned', 'Paralyzed')).toBe(false);
    expect(sameCondition('stunned', 'Inconsciente')).toBe(false);
  });
});

describe('sameDamageType', () => {
  it.each([
    ['fire', 'Fogo'], ['bludgeoning', 'concussão'], ['bludgeoning', 'Contundente'], ['force', 'energia'],
    ['lightning', 'elétrico'], ['acid', 'ACIDO'], ['thunder', 'trovejante'], ['slashing', 'slashing'],
  ])('takes %s and %s as one', (a, b) => expect(sameDamageType(a, b)).toBe(true));

  it('keeps two types apart', () => expect(sameDamageType('fire', 'frio')).toBe(false));
});

describe('conditionsHold', () => {
  it('holds with no condition, and only when every condition does', () => {
    expect(conditionsHold([], { self: nobody })).toBe(true);
    const both: EffectCondition[] = [{ is: 'selfConcentrating' }, { is: 'targetConcentrating' }];
    const busy = { ...nobody, concentrating: true };
    expect(conditionsHold(both, { self: busy, target: nobody })).toBe(false);
    expect(conditionsHold(both, { self: busy, target: busy })).toBe(true);
  });

  it('reads conditions off the right creature', () => {
    const poisoned = { ...nobody, conditions: ['Poisoned'] };
    expect(holds({ is: 'targetHasCondition', condition: 'poisoned' }, { target: poisoned })).toBe(true);
    expect(holds({ is: 'targetHasCondition', condition: 'poisoned' }, { self: poisoned, target: nobody })).toBe(false);
    expect(holds({ is: 'selfHasCondition', condition: 'poisoned' }, { self: poisoned })).toBe(true);
  });

  it.each([
    ['undead', 'Morto-vivo Médio (metamorfo)', true],
    ['undead', 'Medium undead (shapechanger)', true],
    ['undead', 'undead', true],
    ['fiend', 'Corruptor Grande (demônio)', true],
    ['ooze', 'Limo Grande', true],
    ['beast', 'Enxame Médio de bestas Miúdas', true],
    ['beast', 'Besta Média', true],
    ['construct', 'Constructo Grande', true],
    ['fey', 'Fada Miúda', true],
    ['dragon', 'Humanoide Médio (dragão)', false],
    ['giant', 'Humanoide Médio', false],
  ])('looks for %s in the stat block line "%s"', (creatureType, line, expected) => {
    expect(holds({ is: 'targetCreatureType', creatureType }, { target: { ...nobody, creatureType: line } })).toBe(expected);
  });

  it('is false, with no error, for a target with no creature type and for no target at all', () => {
    const about: EffectCondition[] = [
      { is: 'targetCreatureType', creatureType: 'undead' },
      { is: 'targetHasCondition', condition: 'prone' },
      { is: 'targetConcentrating' },
      { is: 'targetWithin', feet: 30 },
    ];
    for (const condition of about) {
      expect(holds(condition, { target: nobody })).toBe(false);
      expect(holds(condition)).toBe(false);
    }
  });

  it.each([
    [10, 10, ['full']],
    [12, 10, ['full']],
    [5, 10, []],
    [4, 10, ['belowHalf']],
    [5, 11, ['belowHalf']],
    [0, 10, ['belowHalf', 'zero']],
    [-3, 10, ['belowHalf', 'zero']],
  ])('puts %d of %d hit points in the bands %j', (current, max, bands) => {
    const self = { ...nobody, hp: { current, max } };
    const held = (['full', 'belowHalf', 'zero'] as const).filter((band) => holds({ is: 'selfHp', band }, { self }));
    expect(held).toEqual(bands);
  });

  it('is false for hit points nobody recorded', () => {
    expect(holds({ is: 'selfHp', band: 'full' })).toBe(false);
  });

  it('reads the roll mode, the distance and the damage types of the moment', () => {
    expect(holds({ is: 'rollMode', mode: 'advantage' }, { rollMode: 'advantage' })).toBe(true);
    expect(holds({ is: 'rollMode', mode: 'advantage' }, { rollMode: 'normal' })).toBe(false);
    expect(holds({ is: 'targetWithin', feet: 10 }, { distanceFeet: 10 })).toBe(true);
    expect(holds({ is: 'targetWithin', feet: 10 }, { distanceFeet: 15 })).toBe(false);
    expect(holds({ is: 'damageType', damageType: 'fire' }, { damageTypes: ['cortante', 'fogo'] })).toBe(true);
    expect(holds({ is: 'damageType', damageType: 'fire' }, { spell: { level: 1, damageTypes: ['fogo'] } })).toBe(true);
    expect(holds({ is: 'damageType', damageType: 'fire' }, { damageTypes: ['frio'] })).toBe(false);
    expect(holds({ is: 'damageType', damageType: 'fire' })).toBe(false);
  });
});

describe('scopeMatches', () => {
  const source = { itemId: 'sword', itemName: 'Espada', effectId: 'e' };
  const all: AttackScope[] = ['thisWeapon', 'anyWeapon', 'melee', 'ranged', 'rangedWeapon', 'thrown', 'unarmed', 'spell', 'any'];
  const matching = (attack: MomentContext['attack']) => all.filter((scope) => scopeMatches(scope, source, attack));

  it('matches each attack with its own scopes', () => {
    expect(matching({ itemId: 'sword', kind: 'melee', spell: false })).toEqual(['thisWeapon', 'anyWeapon', 'melee', 'any']);
    expect(matching({ itemId: 'bow', kind: 'ranged', spell: false })).toEqual(['anyWeapon', 'ranged', 'any']);
    expect(matching({ kind: 'melee', spell: false })).toEqual(['anyWeapon', 'melee', 'any']);
    expect(matching({ kind: 'ranged', spell: true })).toEqual(['ranged', 'spell', 'any']);
    expect(matching(undefined)).toEqual([]);
    expect(matching({ kind: 'ranged', spell: false, form: ['ranged'] })).toEqual(['anyWeapon', 'ranged', 'rangedWeapon', 'any']);
    expect(matching({ kind: 'ranged', spell: false, form: ['thrown'] })).toEqual(['anyWeapon', 'ranged', 'thrown', 'any']);
    expect(matching({ kind: 'ranged', spell: false, form: ['ranged', 'thrown'] })).toEqual(['anyWeapon', 'ranged', 'rangedWeapon', 'thrown', 'any']);
    expect(matching({ kind: 'melee', spell: false, form: ['unarmed'] })).toEqual(['anyWeapon', 'melee', 'unarmed', 'any']);
  });
});

describe('inEffectiveSheet', () => {
  const bonus = { id: 'e', when: { on: 'always' as const }, do: { do: 'bonus' as const, to: 'ac' as const, amount: 1 }, limit: { kind: 'always' as const } };
  it('is for what always applies and asks at most about the wearer', () => {
    expect(inEffectiveSheet({ ...bonus, if: [] })).toBe(true);
    expect(inEffectiveSheet({ ...bonus, if: [{ is: 'selfHp', band: 'full' }] })).toBe(true);
    expect(inEffectiveSheet({ ...bonus, if: [{ is: 'targetConcentrating' }] })).toBe(false);
    expect(inEffectiveSheet({ ...bonus, if: [], limit: { kind: 'oncePerTurn' } })).toBe(false);
    expect(inEffectiveSheet({ ...bonus, if: [], when: { on: 'save' } })).toBe(false);
  });
});
