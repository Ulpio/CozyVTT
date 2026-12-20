import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { fifthEditionCharacterDataSchema } from '../fifthEdition.schema';

const BASE = JSON.parse(readFileSync(path.resolve(__dirname, '../../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets', readdirSync(path.resolve(__dirname, '../../../../../frontend/src/utils/guidedCreation/__tests__/fixtures/sheets')).filter((n) => n.endsWith('.json')).sort()[0]), 'utf8'));
const parse = (extra: Record<string, unknown>) => fifthEditionCharacterDataSchema.safeParse({ ...BASE, ...extra });

describe('5e inventory fields', () => {
  it('accepts an item id and a body slot', () => {
    const result = parse({ inventory: [{ name: 'Espada', id: 'inv-0', slot: 'both' }] });
    expect(result.success && result.data.inventory?.[0]).toMatchObject({ id: 'inv-0', slot: 'both' });
  });

  it('refuses an unknown slot', () => {
    expect(parse({ inventory: [{ name: 'Cauda', slot: 'tail' }] }).success).toBe(false);
  });

  it('takes the worn slots, a library item and its spent uses', () => {
    for (const slot of ['head', 'neck', 'cloak', 'hands', 'feet', 'waist', 'ring1', 'ring2']) {
      expect(parse({ inventory: [{ name: 'X', slot }] }).success).toBe(true);
    }
    const result = parse({ inventory: [{ name: 'Anel', slot: 'ring1', campaignItemId: 'c1', attuned: true, effectUses: { e1: 2 } }] });
    expect(result.success && result.data.inventory?.[0]).toMatchObject({ campaignItemId: 'c1', effectUses: { e1: 2 } });
  });

  it('bounds the library fields', () => {
    expect(parse({ inventory: [{ name: 'X', campaignItemId: 'a'.repeat(65) }] }).success).toBe(false);
    expect(parse({ inventory: [{ name: 'X', effectUses: { e1: 100 } }] }).success).toBe(false);
    expect(parse({ inventory: [{ name: 'X', effectUses: { e1: -1 } }] }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`e${i}`, 1]));
    expect(parse({ inventory: [{ name: 'X', effectUses: many }] }).success).toBe(false);
    const forty = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`e${i}`, 1]));
    expect(parse({ inventory: [{ name: 'X', effectUses: forty }] }).success).toBe(true);
  });

  it('refuses an id longer than 64 characters', () => {
    expect(parse({ inventory: [{ name: 'X', id: 'a'.repeat(65) }] }).success).toBe(false);
  });

  it('accepts an attack linked to an item', () => {
    const result = parse({ attacks: [{ name: 'Espada', attackBonus: 5, itemId: 'inv-0' }] });
    expect(result.success && result.data.attacks?.[0].itemId).toBe('inv-0');
  });

  it('accepts ammunition to recover and refuses a negative count', () => {
    const ok = parse({ ammoToRecover: { 'flechas-20': 3 } });
    expect(ok.success && ok.data.ammoToRecover).toEqual({ 'flechas-20': 3 });
    expect(parse({ ammoToRecover: { 'flechas-20': -1 } }).success).toBe(false);
    expect(parse({ ammoToRecover: { 'flechas-20': 1.5 } }).success).toBe(false);
  });
});
