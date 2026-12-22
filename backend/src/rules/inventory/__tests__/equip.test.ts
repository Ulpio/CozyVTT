import { acAfter, acContribution, planEquip, type ItemFacts, type EquipSheet } from '../equip';
import type { Item } from '../../../utils/inventory';

const FACTS: Record<string, ItemFacts> = {
  longsword: { kind: 'weapon', twoHanded: false, versatile: true },
  dagger: { kind: 'weapon', twoHanded: false, versatile: false },
  greatsword: { kind: 'weapon', twoHanded: true, versatile: false },
  shield: { kind: 'shield', twoHanded: false, versatile: false },
  arrows: { kind: 'ammo', twoHanded: false, versatile: false },
  chain: { kind: 'armor', twoHanded: false, versatile: false, armor: { category: 'heavy', baseAc: 16, addDex: false } },
  studded: { kind: 'armor', twoHanded: false, versatile: false, armor: { category: 'light', baseAc: 12, addDex: true } },
  leather: { kind: 'armor', twoHanded: false, versatile: false, armor: { category: 'light', baseAc: 11, addDex: true } },
  hide: { kind: 'armor', twoHanded: false, versatile: false, armor: { category: 'medium', baseAc: 12, addDex: true, maxDex: 2 } },
  mystery: { kind: 'armor', twoHanded: false, versatile: false },
};
const facts = (item: Item): ItemFacts => FACTS[item.id as string];
const mk = (id: string, slot?: Item['slot']): Item => ({ id, name: id, ...(slot ? { slot, equipped: true } : { equipped: false }) });

const sheet = (over: Partial<EquipSheet> & { dex?: number; con?: number; wis?: number } = {}): EquipSheet => ({
  armorClass: over.armorClass,
  class: over.class ?? 'Guerreiro',
  origin: over.origin,
  stats: {
    dexterity: { modifier: over.dex ?? 0 },
    constitution: { modifier: over.con ?? 0 },
    wisdom: { modifier: over.wis ?? 0 },
  },
});

describe('planEquip', () => {
  const inv = [mk('longsword', 'main'), mk('shield', 'off'), mk('greatsword'), mk('arrows'), mk('chain')];

  it('a two-handed weapon clears both hands', () => {
    const r = planEquip(inv, 'greatsword', 'both', facts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const by = Object.fromEntries(r.inventory.map((i) => [i.id, i]));
    expect(by.greatsword.slot).toBe('both');
    expect(by.greatsword.equipped).toBe(true);
    expect(by.longsword.slot).toBeUndefined();
    expect(by.longsword.equipped).toBe(false);
    expect(by.shield.slot).toBeUndefined();
    expect(r.handMoves).toBe(2);
    expect(r.shieldMoved).toBe(true);
    expect(r.armorMoved).toBe(false);
  });

  it('refuses a shield in the main hand and ammunition in the armour slot', () => {
    expect(planEquip(inv, 'shield', 'main', facts)).toEqual({ ok: false, error: 'Esse item não vai nesse espaço.' });
    expect(planEquip(inv, 'arrows', 'armor', facts)).toEqual({ ok: false, error: 'Esse item não vai nesse espaço.' });
  });

  it('puts a two-handed weapon asked for one hand in both', () => {
    for (const hand of ['main', 'off'] as const) {
      const r = planEquip(inv, 'greatsword', hand, facts);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const by = Object.fromEntries(r.inventory.map((i) => [i.id, i]));
      expect(by.greatsword.slot).toBe('both');
      expect(by.longsword.slot).toBeUndefined();
      expect(by.shield.slot).toBeUndefined();
    }
  });

  it('puts a versatile weapon asked for the off hand in the main hand', () => {
    const r = planEquip([mk('dagger', 'main'), mk('longsword')], 'longsword', 'off', facts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.inventory.find((i) => i.id === 'longsword')?.slot).toBe('main');
    expect(r.inventory.find((i) => i.id === 'dagger')?.slot).toBeUndefined();
  });

  it('lets a versatile weapon go to both hands', () => {
    const r = planEquip([mk('longsword')], 'longsword', 'both', facts);
    expect(r.ok).toBe(true);
  });

  it('unknown id', () => {
    expect(planEquip(inv, 'nope', 'main', facts)).toEqual({ ok: false, error: 'Item não encontrado.' });
  });

  it('putting a one-hander in a hand empties a both', () => {
    const r = planEquip([mk('greatsword', 'both'), mk('dagger')], 'dagger', 'off', facts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.inventory.find((i) => i.id === 'greatsword')?.slot).toBeUndefined();
    expect(r.handMoves).toBe(2);
  });

  it('stowing returns the item to the backpack', () => {
    const r = planEquip(inv, 'shield', null, facts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.inventory.find((i) => i.id === 'shield')?.slot).toBeUndefined();
    expect(r.shieldMoved).toBe(true);
    expect(r.handMoves).toBe(0);
  });

  it('armour moves flag armorMoved and swap the old one out', () => {
    const r = planEquip([mk('chain', 'armor'), mk('leather')], 'leather', 'armor', facts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.armorMoved).toBe(true);
    expect(r.inventory.find((i) => i.id === 'chain')?.slot).toBeUndefined();
  });

  it('does not mutate its input', () => {
    planEquip(inv, 'greatsword', 'both', facts);
    expect(inv[0].slot).toBe('main');
  });
});

describe('acAfter', () => {
  it('losing the shield lowers AC by 2', () => {
    const before = [mk('longsword', 'main'), mk('shield', 'off'), mk('greatsword')];
    const r = planEquip(before, 'greatsword', 'both', facts);
    if (!r.ok) throw new Error('x');
    expect(acAfter(sheet({ armorClass: 12 }), before, r.inventory, facts)).toEqual({ ac: 10, unknown: false });
  });

  it('chain mail to studded leather with a shield', () => {
    const before = [mk('chain', 'armor'), mk('shield', 'off'), mk('studded')];
    const r = planEquip(before, 'studded', 'armor', facts);
    if (!r.ok) throw new Error('x');
    expect(acAfter(sheet({ armorClass: 18, dex: 3 }), before, r.inventory, facts)).toEqual({ ac: 17, unknown: false });
  });

  it('monk without armour, leather gives 14', () => {
    const before = [mk('leather')];
    const r = planEquip(before, 'leather', 'armor', facts);
    if (!r.ok) throw new Error('x');
    expect(acAfter(sheet({ armorClass: 15, dex: 3, wis: 2, class: 'Monge' }), before, r.inventory, facts)).toEqual({ ac: 14, unknown: false });
  });

  it('monk with a shield keeps 10 + dex as the no-armour base', () => {
    const monk = sheet({ armorClass: 15, dex: 3, wis: 2, class: 'Monge' });
    expect(acContribution(undefined, true, monk)).toBe(15);
    expect(acContribution(undefined, false, monk)).toBe(15);
    const wisHigh = sheet({ dex: 3, wis: 2, class: 'Monge' });
    expect(acContribution(undefined, true, wisHigh)).toBe(15); // 10 + 3 + shield 2
    expect(acContribution(undefined, false, wisHigh)).toBe(15); // 10 + 3 + 2
  });

  it('barbarian medium armour with a dex cap', () => {
    const before = [mk('hide')];
    const r = planEquip(before, 'hide', 'armor', facts);
    if (!r.ok) throw new Error('x');
    const barb = sheet({ armorClass: 15, dex: 2, con: 3, origin: { class: { bookId: 'phb', slug: 'barbaro' } }, class: 'x' });
    expect(acAfter(barb, before, r.inventory, facts)).toEqual({ ac: 14, unknown: false });
  });

  it('accepts the class name without accents', () => {
    expect(acContribution(undefined, false, sheet({ dex: 1, con: 2, class: 'BARBARO' }))).toBe(13);
  });

  it('unlinked body armour leaves AC as stored and says so', () => {
    const before = [mk('mystery', 'armor'), mk('leather')];
    const r = planEquip(before, 'leather', 'armor', facts);
    if (!r.ok) throw new Error('x');
    expect(acAfter(sheet({ armorClass: 15, dex: 2 }), before, r.inventory, facts)).toEqual({ ac: 15, unknown: true });
  });
});

describe('handMoves and unknown armour', () => {
  const moves = (inv: Item[], id: string, slot: Item['slot'] | null) => {
    const r = planEquip(inv, id, slot ?? null, facts);
    if (!r.ok) throw new Error('refused');
    return r.handMoves;
  };
  it('counts only weapons entering or leaving a hand', () => {
    expect(moves([mk('dagger', 'main')], 'dagger', 'off')).toBe(0);
    expect(moves([mk('longsword', 'main')], 'longsword', 'both')).toBe(0);
    expect(moves([mk('longsword', 'main')], 'longsword', null)).toBe(1);
    expect(moves([mk('longsword', 'main')], 'longsword', 'main')).toBe(0);
    expect(moves([mk('dagger')], 'dagger', 'main')).toBe(1);
  });
  it('an unchanged unlinked body armour still lets a shield change count', () => {
    const before = [mk('mystery', 'armor'), mk('shield')];
    const r = planEquip(before, 'shield', 'off', facts);
    if (!r.ok) throw new Error('x');
    expect(acAfter(sheet({ armorClass: 14 }), before, r.inventory, facts)).toEqual({ ac: 16, unknown: false });
    const back = planEquip(r.inventory, 'shield', null, facts);
    if (!back.ok) throw new Error('x');
    expect(acAfter(sheet({ armorClass: 16 }), r.inventory, back.inventory, facts)).toEqual({ ac: 14, unknown: false });
  });
  it('monk shield rule distinguishes wisdom', () => {
    const monk = sheet({ dex: 3, wis: 4, class: 'Monge' });
    expect(acContribution(undefined, false, monk)).toBe(17);
    expect(acContribution(undefined, true, monk)).toBe(15);
  });
});

describe('worn items', () => {
  const WORN: Record<string, ItemFacts> = {
    ...FACTS,
    ringA: { kind: 'worn', twoHanded: false, versatile: false, wornSlots: ['ring1', 'ring2'] },
    ringB: { kind: 'worn', twoHanded: false, versatile: false, wornSlots: ['ring1', 'ring2'] },
    ringC: { kind: 'worn', twoHanded: false, versatile: false, wornSlots: ['ring1', 'ring2'] },
    helmet: { kind: 'worn', twoHanded: false, versatile: false, wornSlots: ['head'] },
  };
  const wf = (item: Item): ItemFacts => WORN[item.id as string];
  const slotOf = (inv: Item[], id: string) => inv.find((i) => i.id === id)?.slot;
  const plan = (inv: Item[], id: string, slot: Item['slot'] | null) => {
    const r = planEquip(inv, id, slot ?? null, wf);
    if (!r.ok) throw new Error(r.error);
    return r;
  };

  it('a ring goes to ring1, then a second ring to ring2', () => {
    const first = plan([mk('ringA'), mk('ringB')], 'ringA', 'ring1');
    expect(slotOf(first.inventory, 'ringA')).toBe('ring1');
    expect(first.inventory.find((i) => i.id === 'ringA')?.equipped).toBe(true);
    const second = plan(first.inventory, 'ringB', 'ring2');
    expect(slotOf(second.inventory, 'ringA')).toBe('ring1');
    expect(slotOf(second.inventory, 'ringB')).toBe('ring2');
  });

  it('a third ring asking for ring1 swaps the old ring back to the backpack', () => {
    const r = plan([mk('ringA', 'ring1'), mk('ringB', 'ring2'), mk('ringC')], 'ringC', 'ring1');
    expect(slotOf(r.inventory, 'ringC')).toBe('ring1');
    expect(slotOf(r.inventory, 'ringA')).toBeUndefined();
    expect(r.inventory.find((i) => i.id === 'ringA')?.equipped).toBe(false);
    expect(slotOf(r.inventory, 'ringB')).toBe('ring2');
  });

  it('a ring asking for head is WRONG_SLOT', () => {
    expect(planEquip([mk('ringA')], 'ringA', 'head', wf)).toEqual({ ok: false, error: 'Esse item não vai nesse espaço.' });
    expect(planEquip([mk('ringA')], 'ringA', 'main', wf)).toEqual({ ok: false, error: 'Esse item não vai nesse espaço.' });
  });

  it('with both ring slots taken, a third ring asking for neck is WRONG_SLOT', () => {
    expect(planEquip([mk('ringA', 'ring1'), mk('ringB', 'ring2'), mk('ringC')], 'ringC', 'neck', wf)).toEqual({ ok: false, error: 'Esse item não vai nesse espaço.' });
  });

  it('a helmet goes to head', () => {
    expect(slotOf(plan([mk('helmet')], 'helmet', 'head').inventory, 'helmet')).toBe('head');
  });

  it('worn items never change the hands or the AC', () => {
    const before = [mk('longsword', 'main'), mk('shield', 'off'), mk('chain', 'armor'), mk('helmet'), mk('ringA', 'ring1')];
    const on = plan(before, 'helmet', 'head');
    expect(on).toMatchObject({ handMoves: 0, shieldMoved: false, armorMoved: false });
    expect(slotOf(on.inventory, 'longsword')).toBe('main');
    expect(slotOf(on.inventory, 'shield')).toBe('off');
    expect(acAfter(sheet({ armorClass: 18 }), before, on.inventory, wf)).toEqual({ ac: 18, unknown: false });
    const off = plan(on.inventory, 'ringA', null);
    expect(off).toMatchObject({ handMoves: 0, shieldMoved: false, armorMoved: false });
    expect(acAfter(sheet({ armorClass: 18 }), on.inventory, off.inventory, wf)).toEqual({ ac: 18, unknown: false });
  });
});

describe('acAfter when the item changes and stays where it is', () => {
  const as = (name: string) => () => FACTS[name];
  const held = [mk('dagger', 'off')];

  it('a weapon that becomes a shield gives 2, and one that was a shield takes them', () => {
    expect(acAfter(sheet({ armorClass: 12, dex: 2 }), held, held, as('dagger'), as('shield'))).toEqual({ ac: 14, unknown: false });
    expect(acAfter(sheet({ armorClass: 14, dex: 2 }), held, held, as('shield'), as('dagger'))).toEqual({ ac: 12, unknown: false });
  });

  it('armour follows its new base', () => {
    const on = [mk('leather', 'armor')];
    expect(acAfter(sheet({ armorClass: 13, dex: 2 }), on, on, as('leather'), as('chain'))).toEqual({ ac: 16, unknown: false });
  });
});
