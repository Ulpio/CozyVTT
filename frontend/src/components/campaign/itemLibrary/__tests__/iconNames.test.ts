/** The names the table's own item pictures go by in the icon picker. */

import { describe, it, expect } from 'vitest';
import { localIconChoices, matchesSearch } from '../iconNames';

const FILES = {
  'espada-longa': 'blade_long.png',
  'name:longsword': 'blade_long.png',
  'category:meleeWeapon': 'blade_long.png',
  'name:potion of healing': 'potion_red.png',
  'prefix:pocao': 'potion_red.png',
  'flechas-20': 'arrows.png',
  'category:food': 'QX apple-red_b 07 gen item result.png',
};

describe('localIconChoices', () => {
  it('names each picture once, from what it is for', () => {
    expect(localIconChoices(FILES).map((c) => [c.file, c.label])).toEqual([
      ['QX apple-red_b 07 gen item result.png', 'Apple red'],
      ['blade_long.png', 'Espada longa'],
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
