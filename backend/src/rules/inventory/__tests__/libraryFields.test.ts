import { endFreedAttunements, keepLibraryFields, tooManyAttuned, MAX_ATTUNED } from '../libraryFields';
import type { Item } from '../../../utils/inventory';

const ring = (over: Partial<Item> = {}): Item => ({
  id: 'r', name: 'Anel', quantity: 1, slot: 'ring1', campaignItemId: 'ci-ring', requiresAttunement: true, attuned: true, effectUses: { fx: 2 }, ...over,
});
const stored = (inventory: Item[]) => ({ name: 'Ladina', inventory });

describe('keepLibraryFields (a save by anyone but the GM)', () => {
  it('keeps the library fields of a library entry as stored, whatever was sent', () => {
    const sent = [ring({ campaignItemId: 'other', requiresAttunement: false, attuned: false, effectUses: { fx: 0 }, name: 'Renamed' })];
    expect(keepLibraryFields(sent, stored([ring()]))).toEqual([ring({ name: 'Renamed' })]);
  });

  it('puts back fields the save dropped and drops ones the stored entry does not have', () => {
    const before: Item = { id: 'r', name: 'Anel', campaignItemId: 'ci-ring' };
    const sent: Item[] = [{ id: 'r', name: 'Anel', attuned: true, requiresAttunement: true, effectUses: { fx: 0 } }];
    expect(keepLibraryFields(sent, stored([before]))).toEqual([{ id: 'r', name: 'Anel', campaignItemId: 'ci-ring' }]);
  });

  it('a new entry, or a plain one, cannot name a library item or carry effect uses', () => {
    const sent: Item[] = [
      { id: 'new', name: 'Novo', campaignItemId: 'ci-ring', effectUses: { fx: 1 } },
      { id: 'rope', name: 'Corda', campaignItemId: 'ci-ring', effectUses: { fx: 1 } },
    ];
    expect(keepLibraryFields(sent, stored([{ id: 'rope', name: 'Corda' }]))).toEqual([
      { id: 'new', name: 'Novo' },
      { id: 'rope', name: 'Corda' },
    ]);
  });

  it('a plain entry keeps the attunement the player set on it', () => {
    const sent: Item[] = [{ id: 'p', name: 'Amuleto caseiro', requiresAttunement: true, attuned: true }];
    expect(keepLibraryFields(sent, stored([{ id: 'p', name: 'Amuleto caseiro' }]))).toEqual(sent);
  });

  it('a library entry sent twice under its id is the library entry once', () => {
    const out = keepLibraryFields([ring(), ring()], stored([ring()]))!;
    expect(out[0]).toEqual(ring());
    expect(out[1]).not.toHaveProperty('campaignItemId');
    expect(out[1]).not.toHaveProperty('effectUses');
  });

  it('for the GM, given the ids of the campaign\'s own items, changes only the entries that name another', () => {
    const own = new Set(['ci-ring']);
    const sent = [ring({ attuned: false, effectUses: {} }), ring({ id: 's', campaignItemId: 'ci-far', attuned: false }), ring({ id: 't', campaignItemId: 'ci-far' }), { id: 'u', name: 'Solto' }];
    const before = stored([ring(), ring({ id: 's', campaignItemId: 'ci-far' }), ring({ id: 'u' })]);
    const out = keepLibraryFields(sent, before, own)!;
    expect(out[0]).toEqual(sent[0]);
    expect(out[1]).toEqual(ring({ id: 's', campaignItemId: 'ci-far' }));
    expect(out[2]).not.toHaveProperty('campaignItemId');
    expect(out[3]).toEqual(sent[3]);
  });

  it('a library entry cannot be made to stand for a book item, whose stack the rules add to', () => {
    const compendiumRef = { bookId: 'livro', slug: 'flechas-20' };
    expect(keepLibraryFields([ring({ compendiumRef })], stored([ring()]))).toEqual([ring()]);
  });

  describe('the quantity of a library entry', () => {
    const potion = (quantity?: number, over: Partial<Item> = {}): Item => ({ id: 'p', name: 'Poção', campaignItemId: 'ci-potion', ...(quantity === undefined ? {} : { quantity }), ...over });
    const kept = (sent: Item[], before: Item[], own?: Set<string>) => keepLibraryFields(sent, stored(before), own)!.map((i) => i.quantity);

    it('goes down and never above the stored one, none being one', () => {
      expect(kept([potion(50)], [potion(3)])).toEqual([3]);
      expect(kept([potion(2)], [potion(3)])).toEqual([2]);
      expect(kept([potion(0)], [potion(3)])).toEqual([0]);
      expect(kept([potion(50)], [potion()])).toEqual([1]);
      expect(kept([potion()], [potion(0)])).toEqual([0]);
      expect(kept([potion()], [potion()])).toEqual([undefined]);
    });

    it('does not add up over entries sharing an id or an item', () => {
      const twice = keepLibraryFields([potion(3), potion(3), potion(9, { id: 'new' })], stored([potion(3)]))!;
      expect(twice.map((i) => [i.quantity, i.campaignItemId])).toEqual([[3, 'ci-potion'], [3, undefined], [9, undefined]]);
      expect(kept([potion(9), potion(9, { id: 'q' })], [potion(1), potion(2, { id: 'q' })])).toEqual([1, 2]);
    });

    it('is free on a plain entry, and for the GM on an item of the campaign alone', () => {
      expect(kept([{ id: 'r', name: 'Corda', quantity: 9 }], [{ id: 'r', name: 'Corda', quantity: 1 }])).toEqual([9]);
      expect(kept([potion(9)], [potion(1)], new Set(['ci-potion']))).toEqual([9]);
      expect(kept([potion(9)], [potion(1)], new Set())).toEqual([1]);
    });
  });

  it('reads no stored sheet, or one without an inventory, as having no entries', () => {
    expect(keepLibraryFields([ring()], null)).toEqual([{ id: 'r', name: 'Anel', quantity: 1, slot: 'ring1', requiresAttunement: true }]);
    expect(keepLibraryFields(undefined, stored([ring()]))).toBeUndefined();
  });
});

describe('tooManyAttuned', () => {
  const attuned = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, name: 'x', attuned: true }));
  it(`allows ${MAX_ATTUNED} attuned items and refuses one more`, () => {
    expect(tooManyAttuned([...attuned(3), { id: 'b', name: 'y', attuned: false }])).toBe(false);
    expect(tooManyAttuned(attuned(4))).toBe(true);
    expect(tooManyAttuned(undefined)).toBe(false);
  });

});

describe('endFreedAttunements', () => {
  it('ends the attunement of the copies of the library items named, and of nothing else', () => {
    const other: Item = { id: 'o', name: 'x', attuned: true };
    expect(endFreedAttunements([ring(), other], new Set(['ci-ring']))).toEqual([ring({ attuned: false }), other]);
    expect(endFreedAttunements([ring(), other], new Set())).toEqual([ring(), other]);
    expect(endFreedAttunements(undefined, new Set(['ci-ring']))).toBeUndefined();
  });
});
