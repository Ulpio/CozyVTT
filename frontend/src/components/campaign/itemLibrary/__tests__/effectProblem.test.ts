/** What keeps an effect from being saved: the server's own rules, told before it refuses. */

import { describe, it, expect } from 'vitest';
import type { EffectAction, ItemEffect } from '@/utils/itemEffects';
import { effectProblem, isDice, isHealAmount } from '../effectProblem';

const effect = (action: EffectAction, over: Partial<ItemEffect> = {}): ItemEffect =>
  ({ id: 'e', when: { on: 'always' }, if: [], do: action, limit: { kind: 'always' }, ...over });

describe('dice', () => {
  it('takes what the server takes', () => {
    for (const ok of ['1d4', '2d6', '10d10', '1d8+2', '1d8 - 1', '1d12 + 10']) expect(isDice(ok), ok).toBe(true);
    for (const bad of ['', 'd6', '1d7', '1d100', '2d', '100d6', '1d6+', '1d6+1d4', '3', 'fogo']) expect(isDice(bad), bad).toBe(false);
  });
  it('takes a plain number for healing, and only there', () => {
    for (const ok of ['1', '5', '150', '1d4+1']) expect(isHealAmount(ok), ok).toBe(true);
    for (const bad of ['0', '1000', '-3', '2,5', 'x']) expect(isHealAmount(bad), bad).toBe(false);
  });
});

describe('effectProblem', () => {
  it('names what is wrong', () => {
    expect(effectProblem(effect({ do: 'extraDamage', dice: '1d7', damageType: 'fire' }))).toBe('dice');
    expect(effectProblem(effect({ do: 'heal', amount: 'muito', temporary: false }))).toBe('heal');
    expect(effectProblem(effect({ do: 'note', text: '  ' }))).toBe('note');
    expect(effectProblem(effect({ do: 'grantSpell', spell: { bookId: '', slug: '', name: '' }, chargeCost: 1 }))).toBe('spell');
    expect(effectProblem(effect({ do: 'bonus', to: 'damage', amount: 11 }))).toBe('range');
    expect(effectProblem(effect({ do: 'speed', amount: 10 }, { limit: { kind: 'charges', max: 21, recharge: 'long' } }))).toBe('range');
    expect(effectProblem(effect({ do: 'bonus', to: 'damage', amount: 2 }, { if: [{ is: 'targetWithin', feet: 5000 }] }))).toBe('range');
    expect(effectProblem(effect({ do: 'extraDamage', dice: '1d6', damageType: 'fire' }))).toBeNull();
  });
});
