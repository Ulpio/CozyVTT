/**
 * Which pairs of an item's effect the rules never apply
 * (backend/src/rules/effects), so the editor does not offer them.
 */

import { describe, it, expect } from 'vitest';
import type { EffectAction, EffectLimit, EffectTrigger } from '@/utils/itemEffects';
import { ACTIONS, LIMITS, TRIGGERS, defaultAction, defaultLimit, defaultTrigger } from '../effectShapes';
import { actionAt, neverApplies, offeredActions, offeredBonusTargets, offeredLimits, offeredRollOn, startingAction } from '../neverApplies';

const ALWAYS: EffectTrigger = { on: 'always' };
const FREE: EffectLimit = { kind: 'always' };
const bonus = (to: Extract<EffectAction, { do: 'bonus' }>['to']): EffectAction => ({ do: 'bonus', to, amount: 1 });
const roll = (on: 'attack' | 'save' | 'skill'): EffectAction => ({ do: 'rollMode', mode: 'advantage', on });

const PASSIVE: EffectAction[] = [
  bonus('ac'), bonus('save'), bonus('skill'), bonus('initiative'),
  defaultAction('damageDefense'), defaultAction('conditionImmunity'), defaultAction('ability'), defaultAction('speed'), defaultAction('critImmunity'),
  roll('save'), roll('skill'),
];

describe('neverApplies', () => {
  it('refuses a limit on what is always in force', () => {
    for (const action of PASSIVE) {
      expect(neverApplies({ when: ALWAYS, do: action, limit: FREE })).toBeNull();
      for (const kind of ['charges', 'oncePerTurn', 'oncePerRest'] as const) {
        expect(neverApplies({ when: ALWAYS, do: action, limit: defaultLimit(kind) })).toBe('limit');
      }
      expect(offeredLimits(action)).toEqual(['always']);
    }
  });

  it('takes a limit on what the player chooses to use', () => {
    for (const action of [bonus('attack'), bonus('damage'), bonus('spellDc'), defaultAction('extraDamage'), defaultAction('heal'), defaultAction('applyCondition'), defaultAction('critRange'), defaultAction('grantSpell'), defaultAction('note'), roll('attack')]) {
      expect(neverApplies({ when: ALWAYS, do: action, limit: defaultLimit('charges') })).toBeNull();
      expect(offeredLimits(action)).toEqual([...LIMITS]);
    }
  });

  it('refuses a condition applied by casting a spell', () => {
    const action = defaultAction('applyCondition');
    expect(neverApplies({ when: { on: 'castSpell' }, do: action, limit: FREE })).toBe('castCondition');
    expect(neverApplies({ when: { on: 'hit', scope: 'any' }, do: action, limit: FREE })).toBeNull();
    expect(offeredActions({ on: 'castSpell' })).not.toContain('applyCondition');
  });

  it('refuses a moment the action is not read at', () => {
    const at = (on: EffectTrigger['on'], action: EffectAction) => neverApplies({ when: defaultTrigger(on), do: action, limit: FREE });
    expect(at('hit', bonus('ac'))).toBe('trigger');
    expect(at('save', bonus('save'))).toBeNull();
    expect(at('hit', bonus('attack'))).toBe('trigger');
    expect(at('attack', bonus('attack'))).toBeNull();
    expect(at('crit', defaultAction('critRange'))).toBe('trigger');
    expect(at('hit', bonus('damage'))).toBeNull();
    expect(at('castSpell', bonus('spellDc'))).toBeNull();
    expect(at('hit', bonus('spellDc'))).toBe('trigger');
  });

  /**
   * What each moment reads, taken down by hand from the engine
   * (backend/src/rules/effects):
   *  - modifiers.ts attackModifiers (always, attack): bonus attack and spellAttack, rollMode attack, critRange
   *  - modifiers.ts hitEffects (always, attack, hit, crit): bonus damage, extraDamage, heal, note, applyCondition
   *  - modifiers.ts spellEffects (always, castSpell): bonus spellDc and damage, extraDamage, heal, note
   *  - modifiers.ts saveModifiers (always, save): bonus save, rollMode save
   *  - triggers.ts answersTo: heal and note at takeDamage, kill, turnStart and rest; extraDamage and applyCondition at takeDamage alone
   *  - itemActions.ts ON_USE (use): heal, extraDamage, applyCondition, note
   *  - itemActions.ts itemSpellOptions: a granted spell is cast at any moment
   *  - the sheet and the defences (always): everything else
   */
  const ON_A_HIT = { do: ['bonus', 'extraDamage', 'applyCondition', 'heal', 'grantSpell', 'note'], bonus: ['damage'], roll: [] };
  const STRIKES = { do: ['extraDamage', 'applyCondition', 'heal', 'grantSpell', 'note'], bonus: [], roll: [] };
  const OWN = { do: ['heal', 'grantSpell', 'note'], bonus: [], roll: [] };
  const ENGINE: Record<EffectTrigger['on'], { do: string[]; bonus: string[]; roll: string[] }> = {
    always: {
      do: ['bonus', 'extraDamage', 'damageDefense', 'conditionImmunity', 'rollMode', 'applyCondition', 'heal', 'ability', 'grantSpell', 'speed', 'critRange', 'critImmunity', 'note'],
      bonus: ['attack', 'damage', 'ac', 'save', 'spellDc', 'spellAttack', 'skill', 'initiative'],
      roll: ['attack', 'save', 'skill'],
    },
    attack: {
      do: ['bonus', 'extraDamage', 'rollMode', 'applyCondition', 'heal', 'grantSpell', 'critRange', 'note'],
      bonus: ['attack', 'damage', 'spellAttack'],
      roll: ['attack'],
    },
    hit: ON_A_HIT,
    crit: ON_A_HIT,
    castSpell: { do: ['bonus', 'extraDamage', 'heal', 'grantSpell', 'note'], bonus: ['damage', 'spellDc'], roll: [] },
    save: { do: ['bonus', 'rollMode', 'grantSpell'], bonus: ['save'], roll: ['save'] },
    takeDamage: STRIKES,
    kill: OWN,
    turnStart: OWN,
    rest: OWN,
    use: STRIKES,
  };

  it.each(TRIGGERS)('the menus at "%s" offer what the engine reads there', (on) => {
    const when = defaultTrigger(on);
    expect(offeredActions(when)).toEqual(ENGINE[on].do);
    expect(offeredBonusTargets(when)).toEqual(ENGINE[on].bonus);
    expect(offeredRollOn(when)).toEqual(ENGINE[on].roll);
    // The same table, read from the action's side.
    const works = (action: EffectAction) => neverApplies({ when, do: action, limit: FREE }) === null;
    for (const kind of ACTIONS) {
      if (kind === 'bonus' || kind === 'rollMode') continue;
      expect(works(defaultAction(kind)), kind).toBe(ENGINE[on].do.includes(kind));
    }
    for (const to of ENGINE.always.bonus) expect(works(bonus(to as never)), to).toBe(ENGINE[on].bonus.includes(to));
    for (const target of ENGINE.always.roll) expect(works(roll(target as never)), target).toBe(ENGINE[on].roll.includes(target));
  });

  it('starts an action on what works at that moment', () => {
    expect(startingAction('bonus', { on: 'save' })).toMatchObject({ to: 'save' });
    expect(startingAction('rollMode', { on: 'save' })).toMatchObject({ on: 'save' });
    expect(startingAction('bonus', { on: 'hit', scope: 'any' })).toMatchObject({ to: 'damage' });
  });

  it('finds what fits a moment: what was wanted, the same kind on something else, or another', () => {
    const cast = { on: 'castSpell' } as const;
    expect(actionAt(cast, bonus('damage'))).toEqual(bonus('damage'));
    expect(actionAt({ on: 'save' }, { do: 'bonus', to: 'damage', amount: 3 })).toEqual({ do: 'bonus', to: 'save', amount: 3 });
    expect(actionAt({ on: 'save' }, { do: 'rollMode', mode: 'disadvantage', on: 'attack' })).toEqual({ do: 'rollMode', mode: 'disadvantage', on: 'save' });
    for (const on of TRIGGERS) for (const kind of ACTIONS) {
      const when = defaultTrigger(on);
      expect(neverApplies({ when, do: actionAt(when, defaultAction(kind)), limit: FREE }), `${on} ${kind}`).toBeNull();
    }
  });

  it('warns on a stored effect that a saving throw never sets off', () => {
    for (const action of [bonus('damage'), defaultAction('extraDamage'), defaultAction('heal'), defaultAction('note'), defaultAction('applyCondition')]) {
      expect(neverApplies({ when: { on: 'save' }, do: action, limit: FREE })).toBe('trigger');
    }
  });

  it('warns on a stored effect no trigger applies', () => {
    for (const on of ['kill', 'turnStart', 'rest'] as const) {
      for (const kind of ['extraDamage', 'applyCondition'] as const) {
        expect(neverApplies({ when: defaultTrigger(on), do: defaultAction(kind), limit: FREE }), `${kind} ${on}`).toBe('trigger');
      }
    }
    for (const on of ['takeDamage', 'kill', 'turnStart', 'rest', 'use'] as const) {
      expect(neverApplies({ when: defaultTrigger(on), do: bonus('damage'), limit: FREE }), on).toBe('trigger');
    }
  });

  it('warns on an item no slot takes when the effect is not one of its use', () => {
    for (const kind of ['consumable', 'other'] as const) {
      expect(neverApplies({ when: { on: 'turnStart' }, do: defaultAction('heal'), limit: FREE }, kind)).toBe('notWorn');
      expect(neverApplies({ when: ALWAYS, do: bonus('ac'), limit: FREE }, kind)).toBe('notWorn');
      expect(neverApplies({ when: defaultTrigger('use'), do: defaultAction('heal'), limit: FREE }, kind)).toBeNull();
      expect(neverApplies({ when: ALWAYS, do: defaultAction('grantSpell'), limit: FREE }, kind)).toBeNull();
    }
    expect(neverApplies({ when: { on: 'turnStart' }, do: defaultAction('heal'), limit: FREE }, 'ring')).toBeNull();
  });

  it('warns on a granted spell that costs more charges than the item holds', () => {
    const spell = { ...defaultAction('grantSpell'), chargeCost: 5 } as EffectAction;
    const three: EffectLimit = { kind: 'charges', max: 3, recharge: 'long' };
    expect(neverApplies({ when: ALWAYS, do: spell, limit: three }, 'staff')).toBe('chargeCost');
    expect(neverApplies({ when: ALWAYS, do: { ...spell, chargeCost: 3 } as EffectAction, limit: three }, 'staff')).toBeNull();
    // The charges of a consumable are not counted.
    expect(neverApplies({ when: ALWAYS, do: spell, limit: three }, 'consumable')).toBeNull();
  });

  it('warns on a condition the moment has nothing to compare with', () => {
    const heal = defaultAction('heal');
    const target = { is: 'targetConcentrating' } as const;
    const mode = { is: 'rollMode', mode: 'advantage' } as const;
    const fire = { is: 'damageType', damageType: 'fire' } as const;
    const at = (on: EffectTrigger['on'], condition: typeof target | typeof mode | typeof fire) =>
      neverApplies({ when: defaultTrigger(on), if: [condition], do: heal, limit: FREE });
    for (const on of ['turnStart', 'rest'] as const) for (const c of [target, mode, fire]) expect(at(on, c), on).toBe('condition');
    expect(at('kill', target)).toBeNull();
    expect(at('kill', fire)).toBe('condition');
    expect(at('takeDamage', fire)).toBeNull();
    expect(at('use', mode)).toBe('condition');
    expect(at('hit', mode)).toBeNull();
    // A granted spell leaves out what it cannot ask.
    expect(neverApplies({ when: { on: 'turnStart' }, if: [mode], do: defaultAction('grantSpell'), limit: FREE })).toBeNull();
  });

  it('warns on "with this weapon" when the item has no attack of its own', () => {
    const effect = { when: { on: 'hit', scope: 'thisWeapon' }, do: bonus('damage'), limit: FREE } as const;
    for (const kind of ['ring', 'gloves', 'ammo', 'shield'] as const) expect(neverApplies(effect, kind, true), kind).toBe('thisWeapon');
    for (const kind of ['weapon', 'staff'] as const) {
      expect(neverApplies(effect, kind, false), kind).toBe('noBaseWeapon');
      expect(neverApplies(effect, kind, true), kind).toBeNull();
    }
    expect(neverApplies({ ...effect, when: { on: 'hit', scope: 'anyWeapon' } }, 'ring', false)).toBeNull();
    // Never worn at all comes first.
    expect(neverApplies(effect, 'consumable', false)).toBe('notWorn');
  });

  /**
   * What the engine knows when it reads each of these, taken down by hand:
   *  - sheetChecks.ts withModifiers: modes are asked for before the roll has one, bonuses once it has
   *  - characterSave: the wearer, the save, its damage; no other creature
   *  - sheetChecks.ts skillModifiers, initiativeBonuses: the wearer and the mode
   *  - effectiveSheet.ts (ability, speed) and itemConditions.ts immuneTo: the wearer alone
   *  - common.ts takeDamage: the wearer, who dealt it and from how far, its type; no mode
   *  - attackItems.ts armourAgainst: all of them
   *  - spellItems.ts castItems: no mode
   */
  it('warns on a condition the action itself has nothing to compare with', () => {
    const target = { is: 'targetWithin', feet: 5 } as const;
    const concentrating = { is: 'targetConcentrating' } as const;
    const mode = { is: 'rollMode', mode: 'advantage' } as const;
    const fire = { is: 'damageType', damageType: 'fire' } as const;
    const self = { is: 'selfConcentrating' } as const;
    const why = (action: EffectAction, when: EffectTrigger = ALWAYS) =>
      [target, concentrating, mode, fire, self].map((c) => neverApplies({ when, if: [c], do: action, limit: FREE }));
    const no = 'actionCondition';
    for (const when of [ALWAYS, { on: 'save' }] as const) {
      expect(why(bonus('save'), when)).toEqual([no, no, null, null, null]);
      expect(why(roll('save'), when)).toEqual([no, no, 'ownMode', null, null]);
    }
    for (const kind of ['conditionImmunity', 'ability', 'speed'] as const) expect(why(defaultAction(kind)), kind).toEqual([no, no, no, no, null]);
    for (const to of ['skill', 'initiative'] as const) expect(why(bonus(to)), to).toEqual([no, no, null, no, null]);
    expect(why(roll('skill'))).toEqual([no, no, 'ownMode', no, null]);
    expect(why(roll('attack'))).toEqual([null, null, 'ownMode', null, null]);
    expect(why(roll('attack'), { on: 'attack', scope: 'any' })).toEqual([null, null, 'ownMode', null, null]);
    expect(why({ do: 'damageDefense', defense: 'resistance', damageType: 'fire' })).toEqual([null, null, no, null, null]);
    expect(why(bonus('ac'))).toEqual([null, null, null, null, null]);
    expect(why(bonus('spellDc'))).toEqual([null, null, no, null, null]);
    expect(why(bonus('damage'), { on: 'castSpell' })).toEqual([null, null, 'condition', null, null]);
    for (const action of [bonus('attack'), bonus('damage'), defaultAction('critRange'), defaultAction('extraDamage')]) expect(why(action), action.do).toEqual([null, null, null, null, null]);
  });

  it('warns on a school of magic there is none of, and takes one written in Portuguese as the rules do', () => {
    const cast = (school: string) => neverApplies({ when: { on: 'castSpell', school }, do: bonus('damage'), limit: FREE });
    expect(cast('evocacão mágica')).toBe('school');
    for (const school of ['evocation', 'Evocação', 'evocacao', ' NECROMANCIA ']) expect(cast(school), school).toBeNull();
    // A granted spell is cast at any moment.
    expect(neverApplies({ when: { on: 'castSpell', school: 'x' }, do: defaultAction('grantSpell'), limit: FREE })).toBeNull();
  });

  it('warns on a spell attack bonus for the attacks of weapons, and does not offer it there', () => {
    for (const on of ['attack'] as const) {
      for (const scope of ['anyWeapon', 'rangedWeapon', 'thrown', 'unarmed'] as const) {
        expect(neverApplies({ when: { on, scope }, do: bonus('spellAttack'), limit: FREE }), scope).toBe('spellScope');
        expect(offeredBonusTargets({ on, scope }), scope).toEqual(['attack', 'damage']);
      }
      for (const scope of ['melee', 'ranged', 'spell', 'any'] as const) {
        expect(neverApplies({ when: { on, scope }, do: bonus('spellAttack'), limit: FREE }), scope).toBeNull();
        expect(offeredBonusTargets({ on, scope }), scope).toContain('spellAttack');
      }
    }
    expect(neverApplies({ when: { on: 'attack', scope: 'unarmed' }, do: bonus('attack'), limit: FREE })).toBeNull();
  });

  it('warns on conditions that exclude each other', () => {
    const hp = (band: 'full' | 'belowHalf' | 'zero') => ({ is: 'selfHp', band }) as const;
    const mode = (m: 'advantage' | 'disadvantage') => ({ is: 'rollMode', mode: m }) as const;
    const type = (damageType: string) => ({ is: 'damageType', damageType }) as const;
    const why = (...conditions: NonNullable<Parameters<typeof neverApplies>[0]['if']>) => neverApplies({ when: { on: 'hit', scope: 'any' }, if: conditions, do: bonus('damage'), limit: FREE });
    expect(why(hp('full'), hp('belowHalf'))).toBe('opposed');
    expect(why(hp('zero'), hp('full'))).toBe('opposed');
    expect(why(mode('advantage'), type('fire'), mode('disadvantage'))).toBe('opposed');
    // No points is below half, and an attack may do two types.
    for (const both of [[hp('belowHalf'), hp('zero')], [hp('full'), hp('full')], [mode('advantage'), mode('advantage')], [type('fire'), type('cold')]]) expect(why(...both)).toBeNull();
  });

  it('warns on a granted spell whose conditions exclude each other', () => {
    const spell = (...bands: ('full' | 'zero')[]) => neverApplies({ when: ALWAYS, if: bands.map((band) => ({ is: 'selfHp', band })), do: defaultAction('grantSpell'), limit: FREE });
    expect(spell('full', 'zero')).toBe('opposed');
    expect(spell('zero')).toBeNull();
  });

  it('warns on a defence against one damage type that asks for another', () => {
    const against = (damageType: string, asked: string) =>
      neverApplies({ when: ALWAYS, if: [{ is: 'damageType', damageType: asked }], do: { do: 'damageDefense', defense: 'resistance', damageType }, limit: FREE });
    expect(against('fire', 'cold')).toBe('otherDamage');
    expect(against('fire', 'fire')).toBeNull();
    // A word written by hand is the engine's to compare.
    expect(against('fire', 'fogo')).toBeNull();
  });
});
