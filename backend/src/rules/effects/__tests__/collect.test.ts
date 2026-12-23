import { ITEM_CHARGES, type ItemEffect } from '../../../utils/itemEffects';
import type { Item } from '../../../utils/inventory';
import { collectEffects, effectKey } from '../collect';
import type { LibraryEffects } from '../types';

const effect = (id: string, over: Partial<ItemEffect> = {}): ItemEffect => ({
  id,
  when: { on: 'always' },
  if: [],
  do: { do: 'bonus', to: 'ac', amount: 1 },
  limit: { kind: 'always' },
  ...over,
});
const library = (over: Partial<LibraryEffects> = {}): Map<string, LibraryEffects> =>
  new Map([['lib-ring', { name: 'Anel da Guarda', requiresAttunement: false, effects: [effect('e1')], ...over }]]);
const ring = (over: Partial<Item> = {}): Item => ({ id: 'inv-1', name: 'Anel', campaignItemId: 'lib-ring', slot: 'ring1', ...over });

describe('collectEffects', () => {
  it('gives the effects of a worn library item, named as the library names it', () => {
    expect(collectEffects([ring()], library())).toEqual([
      { source: { itemId: 'inv-1', itemName: 'Anel da Guarda', effectId: 'e1' }, effect: effect('e1'), usesLeft: null },
    ]);
  });

  it('gives nothing for an absent inventory, an item in no slot, one with no library entry and one the library does not have', () => {
    expect(collectEffects(undefined, library())).toEqual([]);
    expect(collectEffects([ring({ slot: undefined, equipped: true })], library())).toEqual([]);
    expect(collectEffects([ring({ campaignItemId: undefined })], library())).toEqual([]);
    expect(collectEffects([ring({ campaignItemId: 'other-campaign' })], library())).toEqual([]);
  });

  it('asks for attunement by the live library flag, not by the copy on the entry', () => {
    const asks = library({ requiresAttunement: true });
    expect(collectEffects([ring({ requiresAttunement: false })], asks)).toEqual([]);
    expect(collectEffects([ring({ attuned: false })], asks)).toEqual([]);
    expect(collectEffects([ring({ attuned: true })], asks)).toHaveLength(1);
    expect(collectEffects([ring({ requiresAttunement: true })], library())).toHaveLength(1);
  });

  it('gives every effect of one item, each with its own uses left', () => {
    const effects = [
      effect('always'),
      effect('charges', { limit: { kind: 'charges', max: 3, recharge: 'long' } }),
      effect('rest', { limit: { kind: 'oncePerRest', rest: 'short' } }),
      effect('fresh', { limit: { kind: 'oncePerRest', rest: 'short' } }),
      effect('turn', { limit: { kind: 'oncePerTurn' } }),
      effect('lowered', { limit: { kind: 'charges', max: 2, recharge: 'none' } }),
    ];
    const uses = { always: 4, charges: 1, rest: 1, turn: 1, lowered: 5 };
    const got = collectEffects([ring({ effectUses: uses })], library({ effects }));
    expect(got.map((a) => [a.source.effectId, a.usesLeft])).toEqual([
      ['always', null], ['charges', 2], ['rest', 0], ['fresh', 1], ['turn', null], ['lowered', 0],
    ]);
  });

  it('counts two worn copies apart', () => {
    const got = collectEffects([ring(), ring({ id: 'inv-2', slot: 'ring2' })], library());
    expect(got.map((a) => effectKey(a.source))).toEqual(['item:inv-1:e1', 'item:inv-2:e1']);
  });

  it('counts the uses of effects that share the charges of the item together, beside those that have their own', () => {
    const shared = { kind: 'charges', max: 10, recharge: 'long', shared: true } as const;
    const effects = [effect('a', { limit: shared }), effect('b', { limit: shared }), effect('own', { limit: { kind: 'charges', max: 3, recharge: 'long' } })];
    const left = (effectUses?: Record<string, number>) => collectEffects([ring({ effectUses })], library({ effects })).map((a) => a.usesLeft);
    expect(left()).toEqual([10, 10, 3]);
    expect(left({ [ITEM_CHARGES]: 7, own: 1, a: 2 })).toEqual([3, 3, 2]);
    // The size was lowered since.
    expect(left({ [ITEM_CHARGES]: 12 })).toEqual([0, 0, 3]);
  });
});
