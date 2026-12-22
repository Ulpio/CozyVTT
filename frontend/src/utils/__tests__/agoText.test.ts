import { describe, it, expect } from 'vitest';
import i18n from '@/i18n';
import { inPortuguese } from '@/test/inPortuguese';
import { agoText } from '../agoText';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const ago = (days: number) => agoText(new Date(NOW.getTime() - days * 86_400_000).toISOString(), i18n.t, NOW);

describe('agoText', () => {
  it('agrees with the number in Portuguese', async () => {
    await inPortuguese(() => {
      expect([0, 1, 3, 7, 15, 30, 65, 365, 800].map(ago)).toEqual([
        'Hoje', 'Ontem', 'Há 3 dias', 'Há 1 semana', 'Há 2 semanas', 'Há 1 mês', 'Há 2 meses', 'Há 1 ano', 'Há 2 anos',
      ]);
    });
  });

  it('agrees with the number in English', () => {
    expect([7, 30, 65].map(ago)).toEqual(['1 week ago', '1 month ago', '2 months ago']);
  });

  it('says never for no date', () => {
    expect(agoText(null, i18n.t, NOW)).toBe('Never');
  });
});
