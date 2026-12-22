import type { EffectAction, ItemEffect } from '../../../utils/itemEffects';
import { applyDefenses, armourModifiers, attackModifiers, damageDefenses, hitEffects, immuneTo, optionalEffects, saveModifiers, spellEffects } from '../modifiers';
import type { ActiveEffect, CreatureFacts, MomentContext } from '../types';

const nobody: CreatureFacts = { concentrating: false, conditions: [] };
const busy: CreatureFacts = { concentrating: true, conditions: [] };
const active = (id: string, action: EffectAction, over: Partial<ItemEffect> = {}, usesLeft: number | null = null, itemId = 'sword'): ActiveEffect => ({
  source: { itemId, itemName: `Item ${itemId}`, effectId: id },
  effect: { id, when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...over, do: action },
  usesLeft,
});
const sword = { itemId: 'sword', kind: 'melee' as const, spell: false };
const club = { itemId: 'club', kind: 'melee' as const, spell: false };
const ray = { kind: 'ranged' as const, spell: true };
const at = (over: Partial<MomentContext> = {}): MomentContext => ({ self: nobody, target: nobody, attack: sword, ...over });
const values = <T>(list: { value: T }[]) => list.map((s) => s.value);
const bonus = (to: 'attack' | 'damage' | 'ac' | 'save' | 'spellAttack' | 'spellDc', amount: number): EffectAction => ({ do: 'bonus', to, amount });
const charges = { kind: 'charges' as const, max: 3, recharge: 'long' as const };

describe('attackModifiers', () => {
  it('adds an always bonus to weapon and spell attacks, with where it came from', () => {
    const list = [active('a', bonus('attack', 1))];
    expect(attackModifiers(list, at(), []).bonus).toEqual([{ value: 1, source: list[0].source }]);
    expect(values(attackModifiers(list, at({ attack: ray }), []).bonus)).toEqual([1]);
  });

  it('adds a spell attack bonus to spells alone, and leaves the one the effective sheet has', () => {
    const list = [
      active('moment', bonus('spellAttack', 2), { if: [{ is: 'targetConcentrating' }] }),
      active('scoped', bonus('spellAttack', 3), { when: { on: 'attack', scope: 'any' } }),
      active('sheet', bonus('spellAttack', 5)),
    ];
    expect(values(attackModifiers(list, at({ attack: ray, target: busy }), []).bonus)).toEqual([2, 3]);
    expect(attackModifiers(list, at({ target: busy }), []).bonus).toEqual([]);
  });

  it('keeps an attack trigger to its scope and leaves the damage bonus and the hit trigger out', () => {
    const list = [
      active('a', bonus('attack', 1), { when: { on: 'attack', scope: 'thisWeapon' } }),
      active('b', bonus('damage', 2)),
      active('c', bonus('attack', 4), { when: { on: 'hit', scope: 'any' } }),
    ];
    expect(values(attackModifiers(list, at(), []).bonus)).toEqual([1]);
    expect(attackModifiers(list, at({ attack: club }), []).bonus).toEqual([]);
  });

  it('gives every roll mode on attacks, and none meant for saves', () => {
    const list = [
      active('a', { do: 'rollMode', mode: 'advantage', on: 'attack' }),
      active('b', { do: 'rollMode', mode: 'disadvantage', on: 'attack' }, { when: { on: 'attack', scope: 'melee' } }),
      active('c', { do: 'rollMode', mode: 'advantage', on: 'save' }),
    ];
    expect(values(attackModifiers(list, at(), []).modes)).toEqual(['advantage', 'disadvantage']);
  });

  it('keeps the widest critical range', () => {
    const list = [
      active('a', { do: 'critRange', min: 19 }),
      active('b', { do: 'critRange', min: 18 }, { when: { on: 'attack', scope: 'thisWeapon' } }),
    ];
    expect(attackModifiers(list, at(), []).critMin).toEqual({ value: 18, source: list[1].source });
    expect(attackModifiers(list, at({ attack: club }), []).critMin?.value).toBe(19);
    expect(attackModifiers(list, at({ attack: ray }), []).critMin?.value).toBe(19);
    expect(attackModifiers([], at(), []).critMin).toBeNull();
  });

  it('takes a limited effect only when chosen and with uses left', () => {
    const when = { on: 'attack' as const, scope: 'any' as const };
    const list = [
      active('ready', bonus('attack', 1), { when, limit: charges }, 1),
      active('spent', bonus('attack', 2), { when, limit: charges }, 0),
      active('turn', bonus('attack', 4), { when, limit: { kind: 'oncePerTurn' } }),
    ];
    expect(attackModifiers(list, at(), []).bonus).toEqual([]);
    expect(values(attackModifiers(list, at(), ['item:sword:ready', 'item:sword:spent', 'item:sword:turn']).bonus)).toEqual([1, 4]);
  });
});

describe('hitEffects', () => {
  it("adds the GM's +2 only while the target concentrates", () => {
    const list = [active('a', bonus('damage', 2), { when: { on: 'hit', scope: 'thisWeapon' }, if: [{ is: 'targetConcentrating' }] })];
    expect(values(hitEffects(list, at({ target: busy }), false, []).flat)).toEqual([2]);
    expect(hitEffects(list, at(), false, []).flat).toEqual([]);
    expect(hitEffects(list, at({ target: busy, attack: club }), false, []).flat).toEqual([]);
  });

  it('gives each kind of thing a hit does', () => {
    const when = { on: 'hit' as const, scope: 'any' as const };
    const poison = { do: 'applyCondition' as const, condition: 'poisoned', save: { ability: 'con' as const, dc: 13 } };
    const got = hitEffects(
      [
        active('always', bonus('damage', 1)),
        active('dice', { do: 'extraDamage', dice: '1d4', damageType: 'fire' }, { when }),
        active('cond', poison, { when }),
        active('heal', { do: 'heal', amount: '1d6', temporary: true }, { when }),
        active('note', { do: 'note', text: 'O alvo brilha.' }, { when }),
        active('other', bonus('attack', 9), { when }),
      ],
      at(), false, [],
    );
    expect(values(got.flat)).toEqual([1]);
    expect(values(got.dice)).toEqual([{ dice: '1d4', damageType: 'fire' }]);
    expect(values(got.conditions)).toEqual([poison]);
    expect(values(got.heals)).toEqual([{ amount: '1d6', temporary: true }]);
    expect(values(got.notes)).toEqual(['O alvo brilha.']);
  });

  it('keeps the crit trigger to a critical, and a chosen attack trigger adds to the damage', () => {
    const list = [
      active('crit', { do: 'extraDamage', dice: '2d6', damageType: 'necrotic' }, { when: { on: 'crit', scope: 'any' } }),
      active('charge', { do: 'extraDamage', dice: '1d8', damageType: 'fire' }, { when: { on: 'attack', scope: 'any' }, limit: charges }, 2),
    ];
    expect(values(hitEffects(list, at(), false, []).dice)).toEqual([]);
    expect(values(hitEffects(list, at(), true, ['item:sword:charge']).dice).map((d) => d.dice)).toEqual(['2d6', '1d8']);
  });

  it.each([['a weapon', sword], ['another weapon', club], ['a spell', ray]])('gives every always effect on a hit with %s', (_name, attack) => {
    const got = hitEffects(
      [
        active('dice', { do: 'extraDamage', dice: '1d4', damageType: 'fire' }),
        active('cond', { do: 'applyCondition', condition: 'prone' }),
        active('heal', { do: 'heal', amount: '2', temporary: false }),
        active('note', { do: 'note', text: 'Brilha.' }),
      ],
      at({ attack }), false, [],
    );
    expect(values(got.dice)).toEqual([{ dice: '1d4', damageType: 'fire' }]);
    expect(values(got.conditions)).toEqual([{ do: 'applyCondition', condition: 'prone' }]);
    expect(values(got.heals)).toEqual([{ amount: '2', temporary: false }]);
    expect(values(got.notes)).toEqual(['Brilha.']);
  });

  it('keeps an always effect to its conditions, and to being chosen when it is limited', () => {
    const fire = { do: 'extraDamage' as const, dice: '1d4', damageType: 'fire' };
    const list = [
      active('if', fire, { if: [{ is: 'targetConcentrating' }] }),
      active('limited', { ...fire, dice: '1d6' }, { limit: charges }, 1),
    ];
    expect(hitEffects(list, at(), false, []).dice).toEqual([]);
    expect(values(hitEffects(list, at({ target: busy }), false, ['item:sword:limited']).dice).map((d) => d.dice)).toEqual(['1d4', '1d6']);
  });
});

describe('spellEffects', () => {
  const fireball = { school: 'evocação', level: 3, damageTypes: ['fogo'] };
  const cast = (over: Partial<MomentContext> = {}): MomentContext => ({ self: nobody, spell: fireball, ...over });
  const on = (filters: { school?: string; damageType?: string; minLevel?: number } = {}) => ({ when: { on: 'castSpell' as const, ...filters } });

  it('gives what casting a spell does, with where it came from', () => {
    const list = [
      active('flat', bonus('damage', 2), on()),
      active('dice', { do: 'extraDamage', dice: '1d6', damageType: 'fire' }, on()),
      active('dc', bonus('spellDc', 1), on()),
      active('heal', { do: 'heal', amount: '1d4', temporary: true }, on()),
      active('note', { do: 'note', text: 'Faíscas.' }, on()),
    ];
    expect(spellEffects(list, cast(), [])).toEqual({
      flat: [{ value: 2, source: list[0].source }],
      dice: [{ value: { dice: '1d6', damageType: 'fire' }, source: list[1].source }],
      dc: [{ value: 1, source: list[2].source }],
      heals: [{ value: { amount: '1d4', temporary: true }, source: list[3].source }],
      notes: [{ value: 'Faíscas.', source: list[4].source }],
    });
  });

  it.each([
    [{ school: 'Evocacao' }, true],
    [{ school: 'evocation' }, true],
    [{ school: 'necromancy' }, false],
    [{ damageType: 'fire' }, true],
    [{ damageType: 'cold' }, false],
    [{ minLevel: 3 }, true],
    [{ minLevel: 4 }, false],
    [{ school: 'evocation', damageType: 'fire', minLevel: 4 }, false],
  ])('filters the spell by %j', (filters, applies) => {
    expect(spellEffects([active('a', bonus('damage', 2), on(filters))], cast(), []).flat).toHaveLength(applies ? 1 : 0);
  });

  it('does not match a school filter on a spell of no known school', () => {
    const list = [active('a', bonus('damage', 2), on({ school: 'evocation' }))];
    expect(spellEffects(list, cast({ spell: { level: 1, damageTypes: [] } }), []).flat).toEqual([]);
  });

  it('gives a DC bonus of the moment, and leaves the one the effective sheet has', () => {
    const list = [
      active('sheet', bonus('spellDc', 1)),
      active('self', bonus('spellDc', 2), { if: [{ is: 'selfConcentrating' }] }),
      active('target', bonus('spellDc', 3), { if: [{ is: 'targetConcentrating' }] }),
    ];
    expect(values(spellEffects(list, cast({ self: busy, target: busy }), []).dc)).toEqual([3]);
    expect(spellEffects(list, cast({ self: busy, target: nobody }), []).dc).toEqual([]);
  });

  it('leaves always damage to the hit, asks for a choice of limited effects, and is empty with no spell', () => {
    const list = [active('always', bonus('damage', 1)), active('charge', bonus('damage', 2), { ...on(), limit: charges }, 1)];
    expect(spellEffects(list, cast(), []).flat).toEqual([]);
    expect(values(spellEffects(list, cast(), ['item:sword:charge']).flat)).toEqual([2]);
    const target = active('dc', bonus('spellDc', 3), { if: [{ is: 'targetConcentrating' }] });
    expect(spellEffects([...list, target], { self: nobody, target: busy }, ['item:sword:charge'])).toEqual({ flat: [], dice: [], dc: [], heals: [], notes: [] });
  });
});

describe('saveModifiers', () => {
  it('adds what the save trigger gives, for its ability or for all', () => {
    const when = { on: 'save' as const };
    const list = [
      active('all', bonus('save', 1), { when }),
      active('dex', { do: 'bonus', to: 'save', amount: 2, ability: 'dex' }, { when }),
      active('sheet', bonus('save', 5)),
      active('moment', bonus('save', 3), { if: [{ is: 'damageType', damageType: 'fire' }] }),
      active('limited', bonus('save', 7), { when, limit: charges }, 3),
    ];
    expect(values(saveModifiers(list, { self: nobody, saveAbility: 'dex', damageTypes: ['fogo'] }).bonus)).toEqual([1, 2, 3]);
    expect(values(saveModifiers(list, { self: nobody, saveAbility: 'con' }).bonus)).toEqual([1]);
  });

  it('gives the roll modes of the ability saved with', () => {
    const list = [active('a', { do: 'rollMode', mode: 'advantage', on: 'save', ability: 'dex' }), active('b', { do: 'rollMode', mode: 'advantage', on: 'attack' })];
    expect(values(saveModifiers(list, { self: nobody, saveAbility: 'dex' }).modes)).toEqual(['advantage']);
    expect(saveModifiers(list, { self: nobody, saveAbility: 'wis' }).modes).toEqual([]);
  });
});

it('armourModifiers gives only what the effective sheet cannot know', () => {
  const list = [
    active('sheet', bonus('ac', 1)),
    active('self', bonus('ac', 2), { if: [{ is: 'selfConcentrating' }] }),
    active('near', bonus('ac', 3), { if: [{ is: 'targetWithin', feet: 5 }] }),
  ];
  expect(values(armourModifiers(list, { self: busy, distanceFeet: 5 }))).toEqual([3]);
  expect(armourModifiers(list, { self: busy, distanceFeet: 10 })).toEqual([]);
});

describe('damage defenses', () => {
  const defense = (id: string, kind: 'resistance' | 'immunity' | 'vulnerability', damageType: string, over: Partial<ItemEffect> = {}) =>
    active(id, { do: 'damageDefense', defense: kind, damageType }, over);
  const against = (list: ActiveEffect[], ...parts: { total: number; type?: string }[]) =>
    applyDefenses(parts, damageDefenses(list, { self: nobody })).map((p) => p.total);

  it('lists the defenses whose conditions hold', () => {
    const list = [defense('a', 'resistance', 'fire'), defense('b', 'immunity', 'cold', { if: [{ is: 'selfConcentrating' }] })];
    expect(damageDefenses(list, { self: nobody })).toEqual([{ defense: 'resistance', damageType: 'fire', source: list[0].source }]);
    expect(damageDefenses(list, { self: busy })).toHaveLength(2);
  });

  it('halves each part of the type, rounded down, and names the item', () => {
    const list = [defense('a', 'resistance', 'fire')];
    expect(applyDefenses([{ total: 7, type: 'Fogo' }, { total: 5, type: 'cortante' }, { total: 4 }], damageDefenses(list, { self: nobody }))).toEqual([
      { total: 3, from: 7, sources: [list[0].source] },
      { total: 5, from: 5, sources: [] },
      { total: 4, from: 4, sources: [] },
    ]);
  });

  it('counts two resistances once, cancels one against a vulnerability, and lets immunity win', () => {
    const resist = defense('a', 'resistance', 'fire');
    const again = defense('b', 'resistance', 'Fogo');
    const weak = defense('c', 'vulnerability', 'fire');
    const immune = defense('d', 'immunity', 'fire');
    const fire = { total: 9, type: 'fogo' };
    expect(against([resist, again], fire)).toEqual([4]);
    expect(against([weak], fire)).toEqual([18]);
    expect(against([weak, weak], fire)).toEqual([18]);
    expect(against([resist, again, weak], fire)).toEqual([9]);
    expect(applyDefenses([fire], damageDefenses([resist, weak, immune], { self: nobody }))).toEqual([{ total: 0, from: 9, sources: [immune.source] }]);
  });
});

it('immuneTo names the item that keeps a condition off', () => {
  const list = [active('a', { do: 'conditionImmunity', condition: 'exhaustion' }, { if: [{ is: 'selfConcentrating' }] })];
  expect(immuneTo(list, { self: busy }, 'Exhausted')).toEqual(list[0].source);
  expect(immuneTo(list, { self: nobody }, 'Exhausted')).toBeNull();
  expect(immuneTo(list, { self: busy }, 'Poisoned')).toBeNull();
});

it('optionalEffects offers the limited effects of an attack in scope, spent ones included', () => {
  const when = { on: 'hit' as const, scope: 'thisWeapon' as const };
  const list = [
    active('always', bonus('damage', 1), { when }),
    active('charge', bonus('damage', 1), { when, limit: charges }, 2),
    active('spent', bonus('damage', 1), { when: { on: 'crit', scope: 'any' }, limit: charges }, 0),
    active('turn', bonus('attack', 1), { when: { on: 'attack', scope: 'any' }, limit: { kind: 'oncePerTurn' } }),
    active('use', bonus('damage', 1), { when: { on: 'use', cost: 'action' }, limit: charges }, 2),
  ];
  expect(optionalEffects(list, sword).map((a) => a.source.effectId)).toEqual(['charge', 'spent', 'turn']);
  expect(optionalEffects(list, club).map((a) => a.source.effectId)).toEqual(['spent', 'turn']);
});

it('optionalEffects offers a limited `always` effect that acts on an attack or a hit, and nothing that comes too late or acts elsewhere', () => {
  const limited = (id: string, action: EffectAction, over: Partial<ItemEffect> = {}) => active(id, action, { limit: charges, ...over }, 2);
  const hit = { when: { on: 'hit' as const, scope: 'any' as const } };
  const crit = { when: { on: 'crit' as const, scope: 'any' as const } };
  const mode: EffectAction = { do: 'rollMode', mode: 'advantage', on: 'attack' };
  const list = [
    limited('attack', bonus('attack', 1)), limited('mode', mode), limited('keen', { do: 'critRange', min: 19 }),
    limited('damage', bonus('damage', 1)), limited('dice', { do: 'extraDamage', dice: '1d6', damageType: 'fire' }), limited('note', { do: 'note', text: 'x' }),
    limited('spell', bonus('spellAttack', 1)),
    limited('save', { do: 'rollMode', mode: 'advantage', on: 'save' }), limited('ac', bonus('ac', 1)), limited('speed', { do: 'speed', amount: 10 }),
    limited('lateAttack', bonus('attack', 1), hit), limited('lateMode', mode, hit), limited('lateKeen', { do: 'critRange', min: 19 }, crit), limited('lateSpell', bonus('spellAttack', 1), crit),
    limited('hitDamage', bonus('damage', 1), hit),
  ];
  expect(optionalEffects(list, sword).map((a) => a.source.effectId)).toEqual(['attack', 'mode', 'keen', 'damage', 'dice', 'note', 'hitDamage']);
  expect(optionalEffects(list, ray).map((a) => a.source.effectId)).toEqual(['attack', 'mode', 'keen', 'damage', 'dice', 'note', 'spell', 'hitDamage']);
  expect(optionalEffects(list, undefined)).toEqual([]);
});
