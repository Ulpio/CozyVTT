import { describe, it, expect } from 'vitest';
import i18n from '@/i18n';
import { inPortuguese } from '@/test/inPortuguese';
import type { ItemEffect } from '../itemEffects';
import { describeEffect, kindLabel, rarityLabel } from '../itemEffectText';

const base: Pick<ItemEffect, 'id' | 'if' | 'limit'> = { id: 'e1', if: [], limit: { kind: 'always' } };
const say = (effect: ItemEffect) => inPortuguese(() => describeEffect(effect, i18n.t.bind(i18n)));

describe('describeEffect', () => {
  it('writes the flagship effect', async () => {
    const text = await say({
      ...base,
      when: { on: 'hit', scope: 'thisWeapon' },
      if: [{ is: 'targetConcentrating' }],
      do: { do: 'bonus', to: 'damage', amount: 2 },
    });
    expect(text).toBe('Ao acertar com esta arma, se o alvo estiver concentrando: +2 de dano.');
  });

  it('writes a defense', async () => {
    expect(await say({ ...base, when: { on: 'always' }, do: { do: 'damageDefense', defense: 'resistance', damageType: 'fogo' } })).toBe(
      'Sempre: resistência a dano de fogo.',
    );
  });

  it('writes extra damage with charges', async () => {
    expect(
      await say({ ...base, when: { on: 'hit', scope: 'any' }, do: { do: 'extraDamage', dice: '1d4', damageType: 'fogo' }, limit: { kind: 'charges', max: 3, recharge: 'long' } }),
    ).toBe('Ao acertar: +1d4 de dano de fogo (3 cargas, recarrega no descanso longo).');
  });

  it('writes an ability set', async () => {
    expect(await say({ ...base, when: { on: 'always' }, do: { do: 'ability', ability: 'str', mode: 'set', value: 19 } })).toBe(
      'Sempre: Força passa a ser 19 (se for menor).',
    );
  });

  it('writes temporary healing on a kill', async () => {
    expect(await say({ ...base, when: { on: 'kill' }, do: { do: 'heal', amount: '1d6', temporary: true } })).toBe(
      'Ao derrubar um inimigo: ganha 1d6 PV temporários.',
    );
  });

  it('writes a note as its text alone', async () => {
    expect(await say({ ...base, when: { on: 'always' }, do: { do: 'note', text: 'Brilha perto de orcs' } })).toBe('Brilha perto de orcs');
  });

  it('joins two conditions with "e"', async () => {
    const text = await say({
      ...base,
      when: { on: 'hit', scope: 'any' },
      if: [{ is: 'targetConcentrating' }, { is: 'targetWithin', feet: 5 }],
      do: { do: 'bonus', to: 'damage', amount: 1 },
    });
    expect(text).toContain('se o alvo estiver concentrando e estiver a até 5 pés');
  });

  it('shows a negative bonus and translates a known damage type', async () => {
    expect(await say({ ...base, when: { on: 'always' }, do: { do: 'bonus', to: 'ac', amount: -1 } })).toBe('Sempre: -1 de CA.');
    expect(await say({ ...base, when: { on: 'always' }, do: { do: 'damageDefense', defense: 'immunity', damageType: 'fire' } })).toBe(
      'Sempre: imunidade a dano de fogo.',
    );
  });

  it('writes limits and a save-based condition', async () => {
    expect(
      await say({
        ...base,
        when: { on: 'hit', scope: 'melee' },
        do: { do: 'applyCondition', condition: 'prone', rounds: 2, save: { ability: 'str', dc: 14 } },
        limit: { kind: 'oncePerRest', rest: 'short' },
      }),
    ).toBe('Ao acertar corpo a corpo: o alvo fica caído por 2 rodadas (teste de Força CD 14) (uma vez por descanso curto).');
  });
});

describe('labels', () => {
  it('names kinds and rarities', async () => {
    await inPortuguese(() => {
      const t = i18n.t.bind(i18n);
      expect(kindLabel('staff', t)).toBe('cajado/varinha');
      expect(rarityLabel('veryRare', t)).toBe('muito raro');
    });
  });
});
