import type { EffectAction, EffectLimit, ItemEffect, LibraryItemKind } from '../../../utils/itemEffects';
import type { Item } from '../../../utils/inventory';
import { itemUseOptions } from '../itemActions';
import type { LibraryEffects } from '../types';

const heal: EffectAction = { do: 'heal', amount: '1d4+1', temporary: false };
const burn: EffectAction = { do: 'extraDamage', dice: '2d6', damageType: 'fire' };
const note: EffectAction = { do: 'note', text: 'Brilha' };
const poison: EffectAction = { do: 'applyCondition', condition: 'poisoned' };
const charges = (max: number): EffectLimit => ({ kind: 'charges', max, recharge: 'long' });
const onUse = (id: string, action: EffectAction, over: Partial<ItemEffect> = {}): ItemEffect =>
  ({ id, when: { on: 'use', cost: 'action' }, if: [], do: action, limit: { kind: 'always' }, ...over });

const optionsOf = (entry: Partial<Item>, effects: ItemEffect[], over: Partial<LibraryEffects & { kind: LibraryItemKind }> = {}) =>
  itemUseOptions(
    [{ id: 'inv-1', name: 'Coisa', campaignItemId: 'lib', ...entry }],
    new Map([['lib', { name: 'Varinha do Broto', kind: 'staff' as LibraryItemKind, requiresAttunement: false, effects, ...over }]]),
  );
const worn: Partial<Item> = { slot: 'main' };
const potion = { kind: 'consumable' as LibraryItemKind };

describe('itemUseOptions', () => {
  it('makes one option of the use effects of one cost, named as the library names the item', () => {
    const effects = [onUse('h', heal, { limit: charges(3) }), onUse('n', note), onUse('b', note, { when: { on: 'use', cost: 'bonus' } })];
    const [action, bonus, ...rest] = optionsOf({ ...worn, effectUses: { h: 1 } }, effects);
    expect(rest).toEqual([]);
    expect(action).toEqual({
      entryId: 'inv-1', itemName: 'Varinha do Broto', cost: 'action', consumes: false, targeting: 'touch',
      effects: [
        { source: { itemId: 'inv-1', itemName: 'Varinha do Broto', effectId: 'h' }, effect: effects[0], usesLeft: 2 },
        { source: { itemId: 'inv-1', itemName: 'Varinha do Broto', effectId: 'n' }, effect: effects[1], usesLeft: null },
      ],
    });
    expect(bonus).toMatchObject({ cost: 'bonus', targeting: 'none', effects: [{ source: { effectId: 'b' } }] });
  });

  it('gives nothing for other moments, for what a use never does, for a granted spell alone and for items of no library', () => {
    const spell: EffectAction = { do: 'grantSpell', spell: { bookId: 'b', slug: 's', name: 'S' }, chargeCost: 1 };
    expect(optionsOf(worn, [onUse('a', heal, { when: { on: 'turnStart' } }), onUse('s', spell), onUse('v', { do: 'speed', amount: 10 })])).toEqual([]);
    expect(optionsOf({ ...worn, campaignItemId: 'elsewhere' }, [onUse('h', heal)])).toEqual([]);
    expect(optionsOf({ ...worn, campaignItemId: undefined }, [onUse('h', heal)])).toEqual([]);
    expect(itemUseOptions([], new Map())).toEqual([]);
  });

  it('says why an item cannot be used: not worn, not attuned, no charges', () => {
    const effects = [onUse('h', heal, { limit: charges(1) })];
    expect(optionsOf({}, effects)[0].unavailable).toBe('equip');
    expect(optionsOf(worn, effects, { requiresAttunement: true })[0].unavailable).toBe('attune');
    expect(optionsOf({ ...worn, attuned: true }, effects, { requiresAttunement: true })[0].unavailable).toBeUndefined();
    expect(optionsOf({ ...worn, effectUses: { h: 1 } }, effects)[0].unavailable).toBe('charges');
    // One of the two can still happen.
    expect(optionsOf({ ...worn, effectUses: { h: 1 } }, [...effects, onUse('n', note)])[0].unavailable).toBeUndefined();
  });

  it('a consumable is used from the backpack while there is one, each with its charges whole', () => {
    const effects = [onUse('h', heal, { limit: charges(1) })];
    expect(optionsOf({ quantity: 2 }, effects, { ...potion, requiresAttunement: true })[0]).toMatchObject({ consumes: true, targeting: 'touch', effects: [{ usesLeft: null }] });
    expect(optionsOf({}, effects, potion)[0].unavailable).toBeUndefined();
    expect(optionsOf({ quantity: 0 }, effects, potion)[0].unavailable).toBe('quantity');
  });

  it('an item of kind "other", which no slot takes, is used from the backpack with its charges counted', () => {
    const effects = [onUse('h', heal, { limit: charges(1) })];
    const other = { kind: 'other' as LibraryItemKind };
    expect(optionsOf({}, effects, other)[0]).toMatchObject({ consumes: false, effects: [{ usesLeft: 1 }] });
    expect(optionsOf({}, effects, other)[0]).not.toHaveProperty('unavailable');
    expect(optionsOf({ effectUses: { h: 1 } }, effects, other)[0].unavailable).toBe('charges');
    expect(optionsOf({}, effects, { ...other, requiresAttunement: true })[0].unavailable).toBe('attune');
    expect(optionsOf({ attuned: true }, effects, { ...other, requiresAttunement: true })[0]).not.toHaveProperty('unavailable');
  });

  it('reaches a creature at the distance of its own effect, else at 60 feet', () => {
    const within = (feet: number) => ({ if: [{ is: 'targetWithin' as const, feet }] });
    expect(optionsOf(worn, [onUse('d', burn), onUse('h', heal)])[0]).toMatchObject({ targeting: 'creature', rangeFeet: 60 });
    expect(optionsOf(worn, [onUse('c', poison, within(30))])[0]).toMatchObject({ targeting: 'creature', rangeFeet: 30 });
    expect(optionsOf(worn, [onUse('c', poison, within(30)), onUse('d', burn, within(120))])[0].rangeFeet).toBe(120);
    // What has no charges left does not choose the target.
    const spent = [onUse('d', burn, { limit: charges(1) }), onUse('h', heal)];
    expect(optionsOf({ ...worn, effectUses: { d: 1 } }, spent)[0].targeting).toBe('touch');
  });
});
