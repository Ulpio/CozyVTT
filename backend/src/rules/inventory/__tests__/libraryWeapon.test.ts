import { attackRowFor, rangesInFeet, refitAttackRows, type AttackRow } from '../libraryWeapon';

const item = { id: 'inv-1', name: 'Espada' };
const sheet = (str: number, dex: number, proficiencyBonus = 2) => ({
  proficiencyBonus,
  stats: { strength: { score: str }, dexterity: { score: dex } },
});

describe('attackRowFor', () => {
  it('a longsword uses strength, proficient', () => {
    const row = attackRowFor(item, { damage: { dice: '1d8', type: 'cortante' }, properties: ['versátil'], range: 'melee' }, sheet(16, 10));
    expect(row).toMatchObject({ name: 'Espada', itemId: 'inv-1', attackBonus: 5, damageRoll: '1d8+3', damageType: 'cortante' });
  });

  it('a versatile weapon also has its two-handed line, with the larger die', () => {
    const row = attackRowFor(item, { damage: { dice: '1d8', type: 'cortante' }, properties: ['versátil'], range: 'melee', versatile: '1d10' }, sheet(16, 10));
    expect(row).toMatchObject({ damageRoll: '1d8+3', additionalDamage: [{ label: 'Duas mãos', damageRoll: '1d10+3', damageType: 'cortante' }] });
  });

  it('a finesse weapon takes the better of strength and dexterity', () => {
    const row = attackRowFor(item, { damage: { dice: '1d8', type: 'perfurante' }, properties: ['acuidade'], range: 'melee' }, sheet(10, 18));
    expect(row).toMatchObject({ attackBonus: 6, damageRoll: '1d8+4' });
  });

  it('a ranged weapon uses dexterity and carries its range in feet', () => {
    const row = attackRowFor(item, { damage: { dice: '1d8', type: 'perfurante' }, properties: ['munição'], range: 'ranged', normalRange: 45 }, sheet(18, 14));
    expect(row).toMatchObject({ attackBonus: 4, damageRoll: '1d8+2', range: 150 });
  });

  it('a negative modifier gives a minus sign, and prefers modifier over score', () => {
    expect(attackRowFor(item, { damage: { dice: '1d6', type: 'x' }, properties: [] }, sheet(8, 10)).damageRoll).toBe('1d6-1');
    const s = { proficiencyBonus: 2, stats: { strength: { score: 8, modifier: 3 } } };
    expect(attackRowFor(item, { damage: { dice: '1d6', type: 'x' }, properties: [] }, s).damageRoll).toBe('1d6+3');
  });
});

const NET = { damage: { dice: '0d0', type: 'concussão' }, properties: ['arremesso'], range: 'ranged', normalRange: 1.5 };

describe('a weapon that deals no damage (a net)', () => {
  it('is given a row with nothing to roll, whatever the modifier', () => {
    expect(attackRowFor(item, NET, sheet(10, 14))).toEqual({ name: 'Espada', itemId: 'inv-1', attackBonus: 4, damageRoll: '', damageType: '', range: 5, properties: ['arremesso'] });
  });

  it('a row stored with "0d0+2" follows a new base, and goes with the old one', () => {
    const old: AttackRow = { ...attackRowFor(item, NET, sheet(10, 14)), damageRoll: '0d0+2', damageType: 'concussão' };
    const club = { damage: { dice: '1d4', type: 'concussão' }, properties: [], range: 'melee' };
    expect(refitAttackRows([old], [item], NET, club, sheet(10, 14), 10)).toEqual([attackRowFor(item, club, sheet(10, 14))]);
    expect(refitAttackRows([old], [item], NET, 'none', sheet(10, 14), 10)).toEqual([]);
  });
});

describe('rangesInFeet', () => {
  const bow = { name: 'Arco', itemId: 'bow', range: 45 };
  const metres = (id: string) => (id === 'bow' ? 45 : undefined);

  it('turns the metres an older library row was given into feet, once', () => {
    const rows = rangesInFeet([bow], metres);
    expect(rows).toEqual([{ ...bow, range: 150 }]);
    expect(rangesInFeet(rows, metres)).toBe(rows);
  });

  it('leaves what is in feet: another number, a row of the books, one linked to no library weapon', () => {
    const rows: AttackRow[] = [
      { ...bow, range: 148 },
      { ...bow, compendiumRef: { bookId: 'b', slug: 'arco' } },
      { ...bow, itemId: 'plain' },
      { name: 'Arco', range: 45 },
      { name: 'Soco', itemId: 'bow' },
    ];
    expect(rangesInFeet(rows, metres)).toBe(rows);
  });
});

describe('refitAttackRows', () => {
  const stats = sheet(16, 10);
  const long = { damage: { dice: '1d8', type: 'cortante' }, properties: ['versátil'], range: 'melee', versatile: '1d10' };
  const spear = { damage: { dice: '1d6', type: 'perfurante' }, properties: ['versátil'], range: 'melee', versatile: '1d8', normalRange: 6 };
  const made: AttackRow = attackRowFor(item, long, stats);
  const twoHanded = { label: 'Duas mãos', damageRoll: '1d10+3', damageType: 'cortante' };

  it('replaces only what is still as the old base made it', () => {
    const typed = { ...made, attackBonus: 7, damageRoll: '2d8+3' };
    expect(refitAttackRows([typed], [item], long, spear, stats, 5)).toEqual([
      { ...typed, damageType: 'perfurante', range: 20, additionalDamage: [{ label: 'Duas mãos', damageRoll: '1d8+3', damageType: 'perfurante' }] },
    ]);
  });

  it("gives the two-handed line the new weapon's dice, and leaves one the player changed", () => {
    const [row] = refitAttackRows([{ ...made, additionalDamage: [twoHanded, { ...twoHanded, damageRoll: '1d12' }] }], [item], long, spear, stats, 5);
    expect(row.additionalDamage).toEqual([{ label: 'Duas mãos', damageRoll: '1d8+3', damageType: 'perfurante' }, { ...twoHanded, damageRoll: '1d12' }]);
  });

  it('adds the two-handed line for a versatile base, to a row that never had it too, and takes it off for one that is not', () => {
    const short = { damage: { dice: '1d6', type: 'perfurante' }, properties: ['leve'], range: 'melee' };
    const fire = { label: 'Fogo', damageRoll: '1d4' };
    const { additionalDamage: _none, ...older } = made;
    const [gained] = refitAttackRows([{ ...attackRowFor(item, short, stats), additionalDamage: [fire] }], [item], short, long, stats, 5);
    expect(gained.additionalDamage).toEqual([twoHanded, fire]);
    expect(refitAttackRows([older], [item], long, spear, stats, 5)[0].additionalDamage).toEqual([{ label: 'Duas mãos', damageRoll: '1d8+3', damageType: 'perfurante' }]);
    expect(refitAttackRows([made], [item], long, short, stats, 5)[0]).not.toHaveProperty('additionalDamage');
  });

  it('takes off with its base a row made before rows had the two-handed line', () => {
    const { additionalDamage: _none, ...older } = made;
    expect(refitAttackRows([older, made], [item], long, 'none', stats, 5)).toEqual([]);
  });

  it('leaves rows alone when the books no longer hold one of the weapons', () => {
    expect(refitAttackRows([made], [item], 'unknown', spear, stats, 5)).toEqual([made]);
    expect(refitAttackRows([made], [item], long, 'unknown', stats, 5)).toEqual([made]);
  });

  it('adds rows for a base gained only while the list has room', () => {
    const other = { id: 'inv-2', name: 'Outra' };
    expect(refitAttackRows([{ name: 'Soco' }], [item, other], 'none', long, stats, 2)).toEqual([{ name: 'Soco' }, made]);
  });
});
