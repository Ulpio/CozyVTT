import { attackRowFor } from '../libraryWeapon';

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

  it('a finesse weapon takes the better of strength and dexterity', () => {
    const row = attackRowFor(item, { damage: { dice: '1d8', type: 'perfurante' }, properties: ['acuidade'], range: 'melee' }, sheet(10, 18));
    expect(row).toMatchObject({ attackBonus: 6, damageRoll: '1d8+4' });
  });

  it('a ranged weapon uses dexterity and carries its range', () => {
    const row = attackRowFor(item, { damage: { dice: '1d8', type: 'perfurante' }, properties: ['munição'], range: 'ranged', normalRange: 45 }, sheet(18, 14));
    expect(row).toMatchObject({ attackBonus: 4, damageRoll: '1d8+2', range: 45 });
  });

  it('a negative modifier gives a minus sign, and prefers modifier over score', () => {
    expect(attackRowFor(item, { damage: { dice: '1d6', type: 'x' }, properties: [] }, sheet(8, 10)).damageRoll).toBe('1d6-1');
    const s = { proficiencyBonus: 2, stats: { strength: { score: 8, modifier: 3 } } };
    expect(attackRowFor(item, { damage: { dice: '1d6', type: 'x' }, properties: [] }, s).damageRoll).toBe('1d6+3');
  });
});
