/**
 * Which pairs of an item's effect the rules never apply
 * (backend/src/rules/effects), so the editor does not offer them.
 */

import { describe, it, expect } from 'vitest';
import type { EffectAction, EffectLimit, EffectTrigger } from '@/utils/itemEffects';
import { ACTIONS, LIMITS, TRIGGERS, defaultAction, defaultLimit, defaultTrigger } from '../effectShapes';
import { neverApplies, offeredActions, offeredBonusTargets, offeredLimits, offeredRollOn, offeredTriggers, startingAction } from '../neverApplies';

const ALWAYS: EffectTrigger = { on: 'always' };
const FREE: EffectLimit = { kind: 'always' };
const bonus = (to: Extract<EffectAction, { do: 'bonus' }>['to']): EffectAction => ({ do: 'bonus', to, amount: 1 });
const roll = (on: 'attack' | 'save' | 'skill'): EffectAction => ({ do: 'rollMode', mode: 'advantage', on });

const PASSIVE: EffectAction[] = [
  bonus('ac'), bonus('save'), bonus('skill'), bonus('initiative'),
  defaultAction('damageDefense'), defaultAction('conditionImmunity'), defaultAction('ability'), defaultAction('speed'),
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
    expect(offeredTriggers(action)).not.toContain('castSpell');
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
   * (backend/src/rules/effects/modifiers.ts):
   *  - attackModifiers (always, attack): bonus attack and spellAttack, rollMode attack, critRange
   *  - hitEffects (always, attack, hit, crit): bonus damage, extraDamage, heal, note, applyCondition
   *  - spellEffects (always, castSpell): bonus spellDc and damage, extraDamage, heal, note
   *  - saveModifiers (always, save): bonus save, rollMode save
   *  - the sheet and the defences (always): everything else
   * Nothing reads takeDamage, kill, turnStart, rest and use yet: the table
   * settles those by hand, so what is not passive stays. grantSpell is read
   * nowhere yet and stays at any moment.
   */
  const ON_A_HIT = { do: ['bonus', 'extraDamage', 'applyCondition', 'heal', 'grantSpell', 'note'], bonus: ['damage'], roll: [] };
  const BY_HAND = ON_A_HIT;
  const ENGINE: Record<EffectTrigger['on'], { do: string[]; bonus: string[]; roll: string[] }> = {
    always: {
      do: ['bonus', 'extraDamage', 'damageDefense', 'conditionImmunity', 'rollMode', 'applyCondition', 'heal', 'ability', 'grantSpell', 'speed', 'critRange', 'note'],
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
    takeDamage: BY_HAND,
    kill: BY_HAND,
    turnStart: BY_HAND,
    rest: BY_HAND,
    use: BY_HAND,
  };

  it.each(TRIGGERS)('the menus at "%s" offer what the engine reads there', (on) => {
    const when = defaultTrigger(on);
    expect(offeredActions(when)).toEqual(ENGINE[on].do);
    expect(offeredBonusTargets(when)).toEqual(ENGINE[on].bonus);
    expect(offeredRollOn(when)).toEqual(ENGINE[on].roll);
    // The same table, read from the action's side: the "When" menu.
    for (const kind of ACTIONS) {
      if (kind === 'bonus' || kind === 'rollMode') continue;
      expect(offeredTriggers(defaultAction(kind)).includes(on), kind).toBe(ENGINE[on].do.includes(kind));
    }
    for (const to of ENGINE.always.bonus) expect(offeredTriggers(bonus(to as never)).includes(on), to).toBe(ENGINE[on].bonus.includes(to));
    for (const target of ENGINE.always.roll) expect(offeredTriggers(roll(target as never)).includes(on), target).toBe(ENGINE[on].roll.includes(target));
  });

  it('starts an action on what works at that moment', () => {
    expect(startingAction('bonus', { on: 'save' })).toMatchObject({ to: 'save' });
    expect(startingAction('rollMode', { on: 'save' })).toMatchObject({ on: 'save' });
    expect(startingAction('bonus', { on: 'hit', scope: 'any' })).toMatchObject({ to: 'damage' });
  });

  it('warns on a stored effect that a saving throw never sets off', () => {
    for (const action of [bonus('damage'), defaultAction('extraDamage'), defaultAction('heal'), defaultAction('note'), defaultAction('applyCondition')]) {
      expect(neverApplies({ when: { on: 'save' }, do: action, limit: FREE })).toBe('trigger');
    }
  });
});
