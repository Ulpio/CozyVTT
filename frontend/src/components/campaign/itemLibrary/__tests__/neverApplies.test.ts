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

  it('offers only pairs that can apply, and always offers "always"', () => {
    for (const on of TRIGGERS) {
      const when = defaultTrigger(on);
      for (const kind of offeredActions(when)) {
        const action = startingAction(kind, when);
        expect(neverApplies({ when, do: action, limit: FREE })).toBeNull();
        expect(offeredTriggers(action)).toContain('always');
        expect(offeredTriggers(action)).toContain(on);
      }
      for (const to of offeredBonusTargets(when)) expect(neverApplies({ when, do: bonus(to), limit: FREE })).toBeNull();
      for (const target of offeredRollOn(when)) expect(neverApplies({ when, do: roll(target), limit: FREE })).toBeNull();
    }
    expect(offeredActions(ALWAYS)).toEqual([...ACTIONS]);
    expect(startingAction('rollMode', { on: 'save' })).toMatchObject({ on: 'save' });
  });
});
