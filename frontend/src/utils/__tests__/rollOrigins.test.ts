import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { rollOrigins } from '../rollOrigins';

describe('rollOrigins', () => {
  it('names the spell that added a die to the roll', () => {
    expect(rollOrigins(i18n.t, [{ label: 'Boots', value: 2 }, { label: 'Bless', die: 4 }])).toBe('+2 (Boots), +1d4 (Bless)');
  });
});
