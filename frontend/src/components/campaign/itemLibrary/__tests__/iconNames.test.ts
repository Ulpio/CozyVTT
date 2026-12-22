/** The names the table's own item pictures go by in the icon picker. */

import { describe, it, expect } from 'vitest';
import { localIconChoices, matchesSearch } from '../iconNames';

const FILES = {
  'espada-longa': 'Item_WPN_A_Long_result.png',
  'name:longsword': 'Item_WPN_A_Long_result.png',
  'category:meleeWeapon': 'Item_WPN_A_Long_result.png',
  'name:potion of healing': 'potion_red.png',
  'prefix:pocao': 'potion_red.png',
  'flechas-20': 'arrows.png',
  'category:food': 'Item_FOOD_Apple_Red_A_0_result.png',
};

describe('localIconChoices', () => {
  it('names each picture once, from what it is for', () => {
    expect(localIconChoices(FILES).map((c) => [c.file, c.label])).toEqual([
      ['Item_FOOD_Apple_Red_A_0_result.png', 'Apple Red'],
      ['Item_WPN_A_Long_result.png', 'Espada longa'],
      ['arrows.png', 'Flechas'],
      ['potion_red.png', 'Poção'],
    ]);
  });

  it('leaves the pictures of spells out, but not one an item shares', () => {
    const files = { ...FILES, 'spell:bola-inventada': 'ball.png', 'spell-damage:fogo': 'flames.png', 'spell:flecha-inventada': 'arrows.png' };
    expect(localIconChoices(files)).toEqual(localIconChoices(FILES));
  });

  it('is found by any of its names, accents or not', () => {
    const [, sword, , potion] = localIconChoices(FILES);
    expect(matchesSearch(sword.search, 'longsword')).toBe(true);
    expect(matchesSearch(sword.search, 'ESPADA')).toBe(true);
    expect(matchesSearch(potion.search, 'poção')).toBe(true);
    expect(matchesSearch(potion.search, 'espada')).toBe(false);
    expect(matchesSearch(potion.search, '  ')).toBe(true);
  });
});
