/** Asking before a heal that looks like a mistake, for the items that heal by touch. */
import { describe, it, expect } from 'vitest';
import { TokenDisposition } from '@/types';
import type { ActionOption } from '@/types/actions';
import type { EffectAction } from '@/utils/itemEffects';
import { healDoubt } from '../healDoubt';

const heal = (temporary: boolean): EffectAction => ({ do: 'heal', amount: '5', temporary });
const item = (actions: EffectAction[], reach: ActionOption['reach'] = { kind: 'touch' }): ActionOption => ({
  id: 'item-use:p:action', name: 'Potion', group: 'items', resolution: 'item', cost: 'action', reach,
  effects: actions.map((action, i) => ({ key: `item:p:${i}`, effect: { id: `${i}`, when: { on: 'use', cost: 'action' }, if: [], do: action, limit: { kind: 'always' } }, usesLeft: null })),
});
const friend = { disposition: TokenDisposition.FRIENDLY };
const enemy = { disposition: TokenDisposition.HOSTILE };
const full = { current: 10, max: 10, temp: 0 } as never;

describe('healDoubt of an item', () => {
  it('asks about a hostile creature and about full hit points', () => {
    expect(healDoubt(item([heal(false)]), friend, enemy, null)).toBe('hostile');
    expect(healDoubt(item([heal(false)]), friend, friend, full)).toBe('full');
    expect(healDoubt(item([heal(false)]), friend, friend, { current: 3, max: 10, temp: 0 } as never)).toBeNull();
  });

  it('does not mind full hit points when it gives temporary ones', () => {
    expect(healDoubt(item([heal(true)]), friend, friend, full)).toBeNull();
    expect(healDoubt(item([heal(true), heal(false)]), friend, friend, full)).toBeNull();
    expect(healDoubt(item([heal(true)]), friend, enemy, null)).toBe('hostile');
  });

  it('asks nothing of an item aimed at whom it hurts: its healing is the user\'s', () => {
    const drain = item([{ do: 'extraDamage', dice: '1d6', damageType: 'fire' }, heal(false)], { kind: 'feet', normal: 60 });
    expect(healDoubt(drain, friend, enemy, full)).toBeNull();
  });
});
