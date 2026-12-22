import { describe, expect, it } from 'vitest';
import { ammoBundleSize, itemsInHands, normalizeInventory as normalize, wornSlotsForSlug, type AttackLike, type InventoryHints, type Item, type SheetLike } from '../inventory';

const normalizeInventory = (sheet: SheetLike, h?: InventoryHints) =>
  normalize(sheet, h) as { inventory: Item[]; attacks: AttackLike[] };

const KINDS: Record<string, ReturnType<InventoryHints['kindOf']>> = {
  'espada-longa': 'weapon',
  'montante': 'weapon',
  'machado-grande': 'weapon',
  'adaga': 'weapon',
  'escudo': 'shield',
  'cota-de-malha': 'armor',
  'flechas': 'ammo',
  'pacote-de-explorador': 'pack',
};
const TWO_HANDED = new Set(['montante', 'machado-grande']);
const hints: InventoryHints = {
  kindOf: (item) => (item.compendiumRef ? (KINDS[item.compendiumRef.slug] ?? 'other') : 'other'),
  twoHanded: (item) => !!item.compendiumRef && TWO_HANDED.has(item.compendiumRef.slug),
};
const ref = (slug: string) => ({ bookId: 'phb', type: 'gear', slug });

const oldSheet = () => ({
  attacks: [{ name: 'Espada longa', attackBonus: 5 }, { name: 'Soco', attackBonus: 2 }],
  inventory: [
    { name: 'Espada longa', quantity: 1, equipped: true, compendiumRef: ref('espada-longa') },
    { name: 'Escudo', quantity: 1, equipped: true, compendiumRef: ref('escudo') },
    { name: 'Cota de malha', quantity: 1, equipped: true, compendiumRef: ref('cota-de-malha') },
    { name: 'Flechas (20)', quantity: 1, compendiumRef: ref('flechas') },
    { name: 'Pacote de Explorador', quantity: 1, compendiumRef: ref('pacote-de-explorador') },
  ],
});

describe('normalizeInventory', () => {
  it('upgrades a sheet from before slots existed', () => {
    const out = normalizeInventory(oldSheet(), hints);
    expect(out.inventory.map((i) => i.id)).toEqual(['inv-0', 'inv-1', 'inv-2', 'inv-3', 'inv-4']);
    expect(out.inventory[0].slot).toBe('main');
    expect(out.inventory[1].slot).toBe('off');
    expect(out.inventory[2].slot).toBe('armor');
    expect(out.inventory[3]).toMatchObject({ name: 'Flechas', quantity: 20 });
    expect(out.inventory[3].slot).toBeUndefined();
    expect(out.inventory[4].slot).toBeUndefined();
    expect(out.inventory[4].equipped).toBeUndefined();
    expect(out.attacks[0].itemId).toBe('inv-0');
    expect(out.attacks[1].itemId).toBeUndefined();
  });

  it('is idempotent', () => {
    const once = normalizeInventory(oldSheet(), hints);
    expect(normalizeInventory(once, hints)).toEqual(once);
  });

  it('does not mutate its input', () => {
    const input = oldSheet();
    const copy = JSON.parse(JSON.stringify(input));
    normalizeInventory(input, hints);
    expect(input).toEqual(copy);
  });

  it('keeps every slot as stored when any item already has one', () => {
    const sheet = {
      inventory: [
        { id: 'a', name: 'Espada longa', equipped: true, slot: 'off' as const, compendiumRef: ref('espada-longa') },
        { id: 'b', name: 'Escudo', equipped: true, compendiumRef: ref('escudo') },
      ],
    };
    const out = normalizeInventory(sheet, hints);
    expect(out.inventory[0].slot).toBe('off');
    expect(out.inventory[1].slot).toBeUndefined();
    expect(out.inventory[1].equipped).toBe(false);
  });

  it('puts the first two-handed weapon in both hands and the next one away', () => {
    const sheet = {
      inventory: [
        { name: 'Montante', equipped: true, compendiumRef: ref('montante') },
        { name: 'Machado grande', equipped: true, compendiumRef: ref('machado-grande') },
      ],
    };
    const out = normalizeInventory(sheet, hints);
    expect(out.inventory[0].slot).toBe('both');
    expect(out.inventory[1].slot).toBeUndefined();
    expect(out.inventory[1].equipped).toBe(false);
  });

  it('fills main then off, and drops what does not fit', () => {
    const sheet = {
      inventory: [
        { name: 'Adaga', equipped: true, compendiumRef: ref('adaga') },
        { name: 'Espada longa', equipped: true, compendiumRef: ref('espada-longa') },
        { name: 'Adaga 2', equipped: true, compendiumRef: ref('adaga') },
      ],
    };
    const out = normalizeInventory(sheet, hints);
    expect(out.inventory.map((i) => i.slot)).toEqual(['main', 'off', undefined]);
    expect(out.inventory[2].equipped).toBe(false);
  });

  it('keeps an equipped unlinked item untouched', () => {
    const sheet = { inventory: [{ name: 'Anel', equipped: true }] };
    const out = normalizeInventory(sheet, hints);
    expect(out.inventory[0]).toMatchObject({ id: 'inv-0', equipped: true });
    expect(out.inventory[0].slot).toBeUndefined();
  });

  it('marks a magic item that needs attunement, and keeps what the sheet already says', () => {
    const withMagic: InventoryHints = { ...hints, needsAttunement: (item) => item.compendiumRef?.slug === 'anel-de-evasao' };
    const ring = { name: 'Anel de Evasão', compendiumRef: ref('anel-de-evasao') };
    const out = normalizeInventory({ inventory: [ring, { ...ring, requiresAttunement: false }, { name: 'Corda' }] }, withMagic);
    expect(out.inventory.map((i) => i.requiresAttunement)).toEqual([true, false, undefined]);
  });

  it('works without hints', () => {
    const out = normalizeInventory({ inventory: [{ name: 'Flechas (20)', quantity: 1 }] });
    expect(out.inventory[0]).toMatchObject({ id: 'inv-0', name: 'Flechas (20)', quantity: 1 });
  });

  it('keeps existing ids and avoids duplicates for new ones', () => {
    const out = normalizeInventory({ inventory: [{ name: 'A' }, { id: 'inv-0', name: 'B' }] });
    expect(new Set(out.inventory.map((i) => i.id)).size).toBe(2);
    expect(out.inventory[1].id).toBe('inv-0');
  });

  it('keeps an attack that already has an itemId', () => {
    const out = normalizeInventory(
      { inventory: [{ id: 'x', name: 'Adaga' }], attacks: [{ name: 'adaga ', itemId: 'y' }, { name: ' ADAGA' }] },
    );
    expect(out.attacks[0].itemId).toBe('y');
    expect(out.attacks[1].itemId).toBe('x');
  });
});

describe('itemsInHands', () => {
  it('lists main, off and both items', () => {
    const items = [
      { name: 'a', slot: 'main' as const },
      { name: 'b', slot: 'armor' as const },
      { name: 'c', slot: 'both' as const },
      { name: 'd' },
    ];
    expect(itemsInHands({ inventory: items }).map((i) => i.name)).toEqual(['a', 'c']);
  });
});

describe('ammoBundleSize', () => {
  it('reads the trailing count', () => {
    expect(ammoBundleSize('Flechas (20)')).toBe(20);
    expect(ammoBundleSize('Corda')).toBeNull();
    expect(ammoBundleSize('Agulhas (50) ')).toBe(50);
  });
});

describe('normalizeInventory: a sheet that never flagged a weapon', () => {
  const unflagged = () => ({
    attacks: [{ name: 'Espada longa', attackBonus: 5 }],
    inventory: [
      { name: 'Adaga', quantity: 1, compendiumRef: ref('adaga') },
      { name: 'Espada longa', quantity: 1, compendiumRef: ref('espada-longa') },
    ],
  });

  it('holds the first weapon an attack row names', () => {
    const out = normalizeInventory(unflagged(), hints);
    expect(out.inventory.map((i) => i.slot)).toEqual([undefined, 'main']);
  });

  it('holds a two-handed one in both hands, and is the same on a second run', () => {
    const sheet = { attacks: [{ name: 'Montante', attackBonus: 5 }], inventory: [{ name: 'Montante', quantity: 1, compendiumRef: ref('montante') }] };
    const once = normalizeInventory(sheet, hints);
    expect(once.inventory[0].slot).toBe('both');
    expect(normalizeInventory(once, hints)).toEqual(once);
    expect(normalizeInventory(unflagged(), hints)).toEqual(normalizeInventory(normalizeInventory(unflagged(), hints), hints));
  });

  it('leaves a sheet with an equipped weapon as it was', () => {
    const sheet = unflagged();
    sheet.inventory[0] = { ...sheet.inventory[0], equipped: true } as never;
    const out = normalizeInventory(sheet, hints);
    expect(out.inventory.map((i) => i.slot)).toEqual(['main', undefined]);
  });
});

describe('normalizeInventory: a sheet already normalised', () => {
  it('keeps a stowed last weapon in the backpack on the next run', () => {
    const sheet = { attacks: [{ name: 'Adaga' }], inventory: [{ name: 'Adaga', quantity: 1, compendiumRef: ref('adaga') }] };
    const once = normalizeInventory(sheet, hints);
    expect(once.inventory[0].slot).toBe('main');
    const stowed = { ...once, inventory: once.inventory.map(({ slot: _slot, ...i }) => ({ ...i, equipped: false })) };
    const again = normalizeInventory(stowed, hints);
    expect(again.inventory[0].slot).toBeUndefined();
    expect(again.inventory[0].equipped).toBe(false);
  });

  it('keeps every equipped item out of the slots once it has ids', () => {
    const sheet = { inventory: [{ id: 'a', name: 'Espada longa', equipped: true, compendiumRef: ref('espada-longa') }] };
    expect(normalizeInventory(sheet, hints).inventory[0].slot).toBeUndefined();
  });
});

describe('normalizeInventory: hand-typed equipped items', () => {
  // The shape of the backend "Level 1 Fighter" template: nothing linked to the compendium.
  const fighter = () => ({
    attacks: [{ name: 'Longsword' }, { name: 'Shield' }],
    inventory: [
      { name: 'Chain Mail', quantity: 1, weight: 55, equippable: true, equipped: true },
      { name: 'Shield', quantity: 1, weight: 6, equippable: true, equipped: true },
      { name: 'Longsword', quantity: 1, weight: 3, equippable: true, equipped: true },
      { name: 'Backpack', quantity: 1, weight: 5, equippable: false, equipped: true },
    ],
  });

  it('holds the ones an attack row names, in attack order', () => {
    const out = normalizeInventory(fighter(), hints);
    expect(out.inventory.map((i) => i.slot)).toEqual([undefined, 'off', 'main', undefined]);
    expect(out.attacks.map((a) => a.itemId)).toEqual(['inv-2', 'inv-1']);
    expect(normalizeInventory(out, hints)).toEqual(out);
  });

  it('does not hold an item flagged not equippable', () => {
    const sheet = fighter();
    sheet.attacks = [{ name: 'Backpack' }];
    expect(normalizeInventory(sheet, hints).inventory[3].slot).toBeUndefined();
  });
});

describe('normalizeInventory: ammunition weight', () => {
  it('splits the bundle weight over the units', () => {
    const out = normalizeInventory({ inventory: [{ name: 'Flechas (20)', quantity: 2, weight: 1, compendiumRef: ref('flechas') }] }, hints);
    expect(out.inventory[0]).toMatchObject({ name: 'Flechas', quantity: 40, weight: 0.05 });
  });
});

describe('slots narrowed by the caller', () => {
  const worn: InventoryHints = {
    kindOf: (item) => (item.campaignItemId ? 'worn' : 'other'),
    twoHanded: () => false,
    slotsFor: (item) => (item.campaignItemId === 'boots' ? ['feet'] : item.campaignItemId === 'ring' ? ['ring1', 'ring2'] : null),
  };
  const stored = (inventory: Item[]) => normalizeInventory({ inventory }, worn).inventory;

  it('a worn item keeps an allowed slot and is equipped by it', () => {
    const [ring] = stored([{ id: 'r', name: 'Anel', campaignItemId: 'ring', slot: 'ring2' }]);
    expect(ring).toMatchObject({ slot: 'ring2', equipped: true });
  });

  it('an item in a slot it may no longer be in goes back to the backpack', () => {
    const [boots] = stored([{ id: 'b', name: 'Botas', campaignItemId: 'boots', slot: 'neck', equipped: true }]);
    expect(boots.slot).toBeUndefined();
    expect('slot' in boots).toBe(false);
    expect(boots.equipped).toBe(false);
  });

  it('null leaves the slot alone', () => {
    const [cup] = stored([{ id: 'c', name: 'Caneca', slot: 'main' }]);
    expect(cup.slot).toBe('main');
  });
});

describe('wornSlotsForSlug', () => {
  it.each([
    ['anel-de-protecao', ['ring1', 'ring2']],
    ['amuleto-de-saude', ['neck']], ['colar-de-adaptacao', ['neck']], ['medalhao-de-pensamentos', ['neck']], ['periapto-de-saude', ['neck']],
    ['capa-do-saltimbanco', ['cloak']], ['manto-elfico', ['cloak']],
    ['botas-aladas', ['feet']], ['sandalias-de-patas-de-aranha', ['feet']],
    ['luvas-do-ladrao', ['hands']], ['manoplas-de-forca-do-ogro', ['hands']], ['braceletes-de-defesa', ['hands']], ['bracadeiras-de-arquearia', ['hands']],
    ['elmo-de-telepatia', ['head']], ['chapeu-de-disfarce', ['head']], ['diadema-da-destruicao', ['head']], ['tiara-do-intelecto', ['head']],
    ['cinto-dos-anoes', ['waist']], ['cinturao-de-forca-do-gigante', ['waist']],
  ])('%s goes in %j', (slug, slots) => {
    expect(wornSlotsForSlug(slug)).toEqual(slots);
  });

  it.each([
    'pedra-da-boa-sorte', 'robe-das-estrelas', 'broche-do-escudo', 'oculos-noturnos', 'olhos-de-aguia', 'talisma-da-esfera', 'ferraduras-do-zefiro',
    'escudo-1', 'varinha-de-medo', 'mochila-de-carga', 'faixas-de-ferro-de-bilarro', 'lanterna-de-revelacao', '',
    // The word is the name's first, whole: not one inside it, nor the start of another.
    'baralho-do-manto', 'capacete-comum', 'anelar', undefined,
  ])('%s says no slot', (slug) => {
    expect(wornSlotsForSlug(slug)).toEqual([]);
  });
});
