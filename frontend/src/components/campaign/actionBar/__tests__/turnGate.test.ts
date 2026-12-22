/** Why the bar turns an item's use or granted spell off, in the reader's words. */
import { describe, it, expect } from 'vitest';
import i18n from '@/i18n';
import type { ActionCombatTurn, ActionOption, ActionUnavailable } from '@/types/actions';
import type { EffectLimit } from '@/utils/itemEffects';
import { combatTurn } from './barHarness';
import { gateFor } from '../turnGate';

const pt = i18n.getFixedT('pt-BR');
const itemUse = (over: Partial<ActionOption> = {}, limits: EffectLimit[] = [{ kind: 'always' }]): ActionOption => ({
  id: 'item-use:p:action', name: 'Poção', group: 'items', resolution: 'item', cost: 'action',
  effects: limits.map((limit, i) => ({ key: `item:p:${i}`, effect: { id: `${i}`, when: { on: 'use', cost: 'action' }, if: [], do: { do: 'note', text: 'x' }, limit }, usesLeft: null })),
  ...over,
});
const turn = (over = {}) => combatTurn(over) as unknown as ActionCombatTurn;

describe('gateFor an item', () => {
  it.each<[ActionUnavailable, string]>([
    ['charges', 'Sem usos restantes'],
    ['equip', 'Equipe o item'],
    ['attune', 'Sintonize o item'],
    ['quantity', 'Esse item acabou'],
    ['conditions', 'As condições do item não valem agora'],
  ])('says %s in words', (unavailable, text) => {
    expect(gateFor(itemUse({ unavailable }), undefined, pt)).toContain(text);
    // It comes before what the turn forbids: waiting for the turn would not help.
    expect(gateFor(itemUse({ unavailable }), turn({ yourTurn: false }), pt)).toContain(text);
  });

  it('says how many charges a granted spell needs when some are left, but fewer', () => {
    const option = (left: number, chargeCost: number) => {
      const o = itemUse({ unavailable: 'charges', chargeCost }, [{ kind: 'charges', max: 3, recharge: 'long' }]);
      return { ...o, effects: o.effects!.map((e) => ({ ...e, usesLeft: left })) };
    };
    expect(gateFor(option(1, 2), undefined, pt)).toBe('Precisa de 2 cargas.');
    expect(gateFor(option(1, 2), undefined, i18n.getFixedT('en'))).toBe('Needs 2 charges.');
    expect(gateFor(option(0, 2), undefined, pt)).toBe('Sem usos restantes.');
    expect(gateFor(option(0, 1), undefined, pt)).toBe('Sem usos restantes.');
  });

  it('is free with nothing against it', () => {
    expect(gateFor(itemUse(), undefined, pt)).toBeUndefined();
    expect(gateFor(itemUse(), turn(), pt)).toBeUndefined();
  });

  it('says once a turn when everything it does was used this turn', () => {
    const once: EffectLimit = { kind: 'oncePerTurn' };
    const both = turn({ spend: { oncePerTurn: ['item:p:0', 'item:p:1'] } });
    expect(gateFor(itemUse({}, [once, once]), both, pt)).toMatch(/Uma vez por turno/i);
    expect(gateFor(itemUse({}, [once, once]), turn({ spend: { oncePerTurn: ['item:p:0'] } }), pt)).toBeUndefined();
    expect(gateFor(itemUse({}, [once, { kind: 'always' }]), both, pt)).toBeUndefined();
  });

  it('follows the turn like any other action', () => {
    expect(gateFor(itemUse(), turn({ spend: { action: true } }), pt)).toBeTruthy();
  });
});
