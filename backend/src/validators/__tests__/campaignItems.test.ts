import { CampaignItemInputSchema, ITEM_INPUT_INVALID } from '../campaignItems';

const effect = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  when: { on: 'hit', scope: 'thisWeapon' },
  if: [{ is: 'targetConcentrating' }],
  do: { do: 'bonus', to: 'damage', amount: 2 },
  limit: { kind: 'always' },
  ...over,
});

const item = (over: Record<string, unknown> = {}) => ({
  name: 'Lâmina da Vigília',
  kind: 'weapon',
  rarity: 'rare',
  requiresAttunement: false,
  baseWeaponRef: { bookId: 'phb', slug: 'espada-longa' },
  effects: [effect()],
  ...over,
});

const ok = (v: unknown) => CampaignItemInputSchema.safeParse(v).success;

describe('CampaignItemInputSchema', () => {
  it('exports the shared error message', () => {
    expect(ITEM_INPUT_INVALID).toBe('Item inválido.');
  });

  it('accepts the flagship item', () => {
    const r = CampaignItemInputSchema.safeParse(item());
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.description).toBe('');
  });

  it('rejects more than 40 effects', () => {
    expect(ok(item({ effects: Array.from({ length: 41 }, (_, i) => effect({ id: `e${i}` })) }))).toBe(false);
    expect(ok(item({ effects: Array.from({ length: 40 }, (_, i) => effect({ id: `e${i}` })) }))).toBe(true);
  });

  it('rejects an unknown trigger', () => {
    expect(ok(item({ effects: [effect({ when: { on: 'dance' } })] }))).toBe(false);
  });

  it('rejects a note longer than 1000 characters', () => {
    const note = (n: number) => effect({ do: { do: 'note', text: 'x'.repeat(n) } });
    expect(ok(item({ effects: [note(1001)] }))).toBe(false);
    expect(ok(item({ effects: [note(1000)] }))).toBe(true);
  });

  it('rejects an empty or over-long name', () => {
    expect(ok(item({ name: '' }))).toBe(false);
    expect(ok(item({ name: 'x'.repeat(121) }))).toBe(false);
  });

  it('rejects malformed extra damage dice', () => {
    const dmg = (dice: string) => effect({ do: { do: 'extraDamage', dice, damageType: 'fire' } });
    expect(ok(item({ effects: [dmg('2d7')] }))).toBe(false);
    expect(ok(item({ effects: [dmg('fire')] }))).toBe(false);
    expect(ok(item({ effects: [dmg('1d6 + 2')] }))).toBe(true);
  });

  it('rejects a bonus outside -10..10', () => {
    const b = (amount: number) => effect({ do: { do: 'bonus', to: 'ac', amount } });
    expect(ok(item({ effects: [b(11)] }))).toBe(false);
    expect(ok(item({ effects: [b(-11)] }))).toBe(false);
    expect(ok(item({ effects: [b(-10)] }))).toBe(true);
  });

  it('rejects an ability value outside 1..30', () => {
    const a = (value: number) => effect({ do: { do: 'ability', ability: 'str', mode: 'set', value } });
    expect(ok(item({ effects: [a(0)] }))).toBe(false);
    expect(ok(item({ effects: [a(31)] }))).toBe(false);
    expect(ok(item({ effects: [a(19)] }))).toBe(true);
  });

  it('rejects charges.max outside 1..20', () => {
    const c = (max: number) => effect({ limit: { kind: 'charges', max, recharge: 'long' } });
    expect(ok(item({ effects: [c(0)] }))).toBe(false);
    expect(ok(item({ effects: [c(21)] }))).toBe(false);
    expect(ok(item({ effects: [c(20)] }))).toBe(true);
  });

  it('takes a base weapon on a weapon or a staff only', () => {
    expect(ok(item({ kind: 'staff' }))).toBe(true);
    for (const kind of ['ring', 'gloves', 'ammo', 'other']) expect(ok(item({ kind }))).toBe(false);
  });

  it('allows a base armor only on armor', () => {
    const ref = { bookId: 'phb', slug: 'cota-de-malha' };
    expect(ok(item({ kind: 'armor', baseWeaponRef: undefined, baseArmorRef: ref }))).toBe(true);
    expect(ok(item({ baseArmorRef: ref }))).toBe(false);
  });

  it('rejects a negative weight', () => {
    expect(ok(item({ weight: -1 }))).toBe(false);
  });

  it('accepts flat or dice healing and rejects anything else', () => {
    const h = (amount: string) => effect({ do: { do: 'heal', amount, temporary: false } });
    expect(ok(item({ effects: [h('5')] }))).toBe(true);
    expect(ok(item({ effects: [h('1d6')] }))).toBe(true);
    expect(ok(item({ effects: [h('abc')] }))).toBe(false);
    expect(ok(item({ effects: [h('0')] }))).toBe(false);
  });

  it('accepts a local picture or a lucide glyph name as the icon, and nothing else', () => {
    expect(ok(item({ icon: 'local:cajado.png' }))).toBe(true);
    expect(ok(item({ icon: 'lucide:Gem' }))).toBe(true);
    expect(ok(item({}))).toBe(true);
    for (const icon of ['', 'Gem', 'lucide:', 'lucide:__proto__', 'lucide:a-b', `lucide:${'a'.repeat(41)}`, 'local:', 'local:../x.png', 'local:a/b.png', 'local:a\\b.png', `local:${'a'.repeat(101)}`, 'http://x/y.png']) {
      expect(ok(item({ icon }))).toBe(false);
    }
  });

  it('rejects two effects with the same id', () => {
    expect(ok(item({ effects: [effect({ id: 'e1' }), effect({ id: 'e1' })] }))).toBe(false);
    expect(ok(item({ effects: [effect({ id: 'e1' }), effect({ id: 'e2' })] }))).toBe(true);
  });

  it('takes charges the effects of the item share, of one size and recharge, and keeps their count to no effect', () => {
    const limit = (over: object = {}) => ({ kind: 'charges', max: 10, recharge: 'long', shared: true, ...over });
    const pair = (a: unknown, b: unknown) => item({ effects: [effect({ id: 'a', limit: a }), effect({ id: 'b', limit: b })] });
    const parsed = CampaignItemInputSchema.safeParse(pair(limit(), limit()));
    expect(parsed.data?.effects.map((e) => e.limit)).toEqual([limit(), limit()]);
    expect(ok(pair(limit(), limit({ max: 9 })))).toBe(false);
    expect(ok(pair(limit(), limit({ recharge: 'short' })))).toBe(false);
    expect(ok(pair(limit(), { kind: 'charges', max: 3, recharge: 'short' }))).toBe(true);
    expect(ok(item({ effects: [effect({ limit: limit({ shared: false }) })] }))).toBe(false);
    expect(ok(item({ effects: [effect({ id: '*' })] }))).toBe(false);
  });

  it('takes every attack scope', () => {
    for (const scope of ['thisWeapon', 'anyWeapon', 'melee', 'ranged', 'rangedWeapon', 'thrown', 'unarmed', 'spell', 'any']) {
      expect(ok(item({ effects: [effect({ when: { on: 'hit', scope } })] }))).toBe(true);
    }
    expect(ok(item({ effects: [effect({ when: { on: 'hit', scope: 'reach' } })] }))).toBe(false);
  });

  it('takes immunity to critical hits', () => {
    expect(ok(item({ effects: [effect({ when: { on: 'always' }, do: { do: 'critImmunity' } })] }))).toBe(true);
  });
});
