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

  it('writes the charges of a spell once each: what it spends, then what the item has', async () => {
    const spell = { bookId: 'b', slug: 's', name: 'Imobilizar Pessoa' } as never;
    const charges = { kind: 'charges', max: 3, recharge: 'long' } as const;
    const grant = (chargeCost: number) => ({ ...base, when: { on: 'always' }, do: { do: 'grantSpell', spell, chargeCost }, limit: charges }) as unknown as ItemEffect;
    expect(await say(grant(1))).toBe('Sempre: pode conjurar Imobilizar Pessoa gastando 1 carga (3 cargas, recarrega no descanso longo).');
    expect(await say(grant(2))).toContain('gastando 2 cargas (');
    expect(await say({ ...grant(0), limit: { kind: 'always' } })).toBe('Sempre: pode conjurar Imobilizar Pessoa.');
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
    expect(text).toContain('se o alvo estiver concentrando e estiver a até 1,5 m');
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

describe('on damage taken, the other creature is who dealt it', () => {
  const taken = (over: Partial<ItemEffect>): ItemEffect => ({ ...base, when: { on: 'takeDamage' }, do: { do: 'applyCondition', condition: 'poisoned' }, ...over });

  it('lands the condition and the damage on them', async () => {
    expect(await say(taken({}))).toBe('Ao receber dano: quem causou o dano fica envenenado.');
    expect(await say(taken({ do: { do: 'extraDamage', dice: '1d4', damageType: 'piercing' } }))).toBe('Ao receber dano: quem causou o dano sofre 1d4 de dano perfurante.');
    expect(describeEffect(taken({}), i18n.t.bind(i18n))).toBe('When you take damage: whoever dealt it becomes poisoned.');
    expect(describeEffect(taken({ do: { do: 'extraDamage', dice: '1d4', damageType: 'piercing' } }), i18n.t.bind(i18n))).toBe('When you take damage: whoever dealt it takes 1d4 piercing damage.');
  });

  it.each([
    [{ is: 'targetWithin', feet: 5 }, 'quem causou o dano estiver a até 1,5 m', 'whoever dealt it is within 5 ft'],
    [{ is: 'targetConcentrating' }, 'quem causou o dano estiver concentrando', 'whoever dealt it is concentrating'],
    [{ is: 'targetHasCondition', condition: 'prone' }, 'quem causou o dano estiver caído', 'whoever dealt it is prone'],
    [{ is: 'targetCreatureType', creatureType: 'undead' }, 'quem causou o dano for um morto-vivo', 'whoever dealt it is an undead'],
  ] as [ItemEffect['if'][number], string, string][])('asks of them: %j', async (condition, pt, en) => {
    const effect = taken({ if: [condition], do: { do: 'heal', amount: '2', temporary: false } });
    expect(await say(effect)).toBe(`Ao receber dano, se ${pt}: recupera 2 PV.`);
    expect(describeEffect(effect, i18n.t.bind(i18n))).toBe(`When you take damage, if ${en}: regain 2 HP.`);
  });

  it('names them once in a list, and the target stays the target at other moments', async () => {
    const near: ItemEffect['if'] = [{ is: 'targetConcentrating' }, { is: 'targetWithin', feet: 5 }];
    expect(await say(taken({ if: near }))).toBe('Ao receber dano, se quem causou o dano estiver concentrando e estiver a até 1,5 m: quem causou o dano fica envenenado.');
    expect(await say(taken({ if: near, when: { on: 'kill' }, do: { do: 'heal', amount: '2', temporary: false } }))).toBe(
      'Ao derrubar um inimigo, se o alvo estiver concentrando e estiver a até 1,5 m: recupera 2 PV.',
    );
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

describe('every damage type reads right', () => {
  const PHRASES: Record<string, string> = {
    acid: 'ácido', bludgeoning: 'contundente', cold: 'de frio', fire: 'de fogo', force: 'de energia', lightning: 'elétrico', necrotic: 'necrótico',
    piercing: 'perfurante', poison: 'de veneno', psychic: 'psíquico', radiant: 'radiante', slashing: 'cortante', thunder: 'trovejante',
  };
  it.each(Object.entries(PHRASES))('%s', async (damageType, phrase) => {
    expect(await say({ ...base, when: { on: 'hit', scope: 'any' }, do: { do: 'extraDamage', dice: '1d6', damageType } })).toBe(`Ao acertar: +1d6 de dano ${phrase}.`);
    expect(await say({ ...base, when: { on: 'always' }, do: { do: 'damageDefense', defense: 'resistance', damageType } })).toBe(`Sempre: resistência a dano ${phrase}.`);
    expect(await say({ ...base, when: { on: 'castSpell', damageType }, if: [{ is: 'damageType', damageType }], do: { do: 'bonus', to: 'damage', amount: 1 } })).toBe(
      `Ao conjurar uma magia de dano ${phrase}, se o dano for ${phrase}: +1 de dano.`,
    );
  });

  it('knows a type kept as the Portuguese word', async () => {
    expect(await say({ ...base, when: { on: 'hit', scope: 'any' }, do: { do: 'extraDamage', dice: '1d6', damageType: 'necrótico' } })).toContain('de dano necrótico.');
    expect(await say({ ...base, when: { on: 'hit', scope: 'any' }, do: { do: 'extraDamage', dice: '1d6', damageType: 'sombra' } })).toContain('de dano de sombra.');
  });

  it('says it in English too', () => {
    const effect: ItemEffect = { ...base, when: { on: 'hit', scope: 'any' }, if: [{ is: 'targetWithin', feet: 10 }], do: { do: 'extraDamage', dice: '1d6', damageType: 'necrotic' } };
    expect(describeEffect(effect, i18n.t.bind(i18n))).toBe('When you hit, if the target is within 10 ft: +1d6 necrotic damage.');
  });
});

it('writes a distance in metres in Portuguese and in feet in English', async () => {
  const effect = (amount: number): ItemEffect => ({ ...base, when: { on: 'always' }, do: { do: 'speed', amount } });
  expect(await say(effect(10))).toBe('Sempre: +3 m de deslocamento.');
  expect(await say(effect(-5))).toBe('Sempre: -1,5 m de deslocamento.');
  expect(describeEffect(effect(10), i18n.t.bind(i18n))).toBe('Always: +10 ft of speed.');
});

describe('charges the effects of an item share', () => {
  it('are said to be those of the item', async () => {
    const shared = (max: number, recharge: 'long' | 'none') => ({ kind: 'charges', max, recharge, shared: true }) as const;
    const heal = { ...base, when: { on: 'use', cost: 'action' }, do: { do: 'heal', amount: '1d4', temporary: false } } as const;
    expect(await say({ ...heal, limit: shared(10, 'long') })).toBe('Ao usar (ação): recupera 1d4 PV (gasta 1 das 10 cargas do item, que recarregam no descanso longo).');
    expect(await say({ ...heal, limit: shared(10, 'none') })).toBe('Ao usar (ação): recupera 1d4 PV (gasta 1 das 10 cargas do item).');
    const grant = { ...base, when: { on: 'always' }, do: { do: 'grantSpell', spell: { bookId: 'b', slug: 's', name: 'Névoa' }, chargeCost: 3 } } as const;
    expect(await say({ ...grant, limit: shared(10, 'long') })).toBe('Sempre: pode conjurar Névoa gastando 3 cargas (das 10 cargas do item, que recarregam no descanso longo).');
  });
});

it('says the attacks of each scope', async () => {
  const hit = (scope: 'unarmed' | 'thrown' | 'rangedWeapon') => say({ ...base, when: { on: 'hit', scope }, do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'always' } });
  expect([await hit('unarmed'), await hit('thrown'), await hit('rangedWeapon')]).toEqual([
    'Ao acertar com um ataque desarmado: +1 de dano.', 'Ao acertar com uma arma arremessada: +1 de dano.', 'Ao acertar com uma arma à distância: +1 de dano.',
  ]);
});

it('says immunity to critical hits', async () => {
  expect(await say({ ...base, when: { on: 'always' }, do: { do: 'critImmunity' }, limit: { kind: 'always' } })).toBe('Sempre: acertos críticos contra você viram acertos normais.');
});

it('calls the other creature who attacks you on what protects the wearer at all times, and the target elsewhere', async () => {
  const always = (action: ItemEffect['do'], conditions: ItemEffect['if']) => say({ ...base, when: { on: 'always' }, if: conditions, do: action, limit: { kind: 'always' } });
  const near = { is: 'targetWithin', feet: 5 } as const;
  const undead = { is: 'targetCreatureType', creatureType: 'undead' } as const;
  const ac = { do: 'bonus', to: 'ac', amount: 1 } as const;
  expect(await always(ac, [near])).toBe('Sempre, se quem ataca você estiver a até 1,5 m: +1 de CA.');
  expect(await always(ac, [undead, { is: 'targetConcentrating' }])).toBe('Sempre, se quem ataca você for um morto-vivo e estiver concentrando: +1 de CA.');
  expect(await always({ do: 'damageDefense', defense: 'resistance', damageType: 'fire' }, [{ is: 'targetHasCondition', condition: 'prone' }])).toBe('Sempre, se quem ataca você estiver caído: resistência a dano de fogo.');
  expect(await always({ do: 'bonus', to: 'save', amount: 1 }, [near])).toMatch(/se quem ataca você estiver/);
  expect(await always({ do: 'critImmunity' }, [near])).toMatch(/se quem ataca você estiver/);
  expect(await always({ do: 'bonus', to: 'damage', amount: 1 }, [near])).toMatch(/se o alvo estiver/);
});
