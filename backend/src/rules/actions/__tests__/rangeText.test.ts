import { parseRangeText, metresToFeet, targetsWithinFeet, textRangeFeet } from '../rangeText';

describe('parseRangeText', () => {
  it.each([
    ['Pessoal', { kind: 'self' }],
    ['Toque', { kind: 'touch' }],
    ['36 metros', { kind: 'feet', normal: 120 }],
    ['1,5 m', { kind: 'feet', normal: 5 }],
    ['24/96 m', { kind: 'feet', normal: 80, long: 320 }],
    ['alcance 3 m', { kind: 'feet', normal: 10 }],
    ['distância 24/96 m', { kind: 'feet', normal: 80, long: 320 }],
  ])('%s', (t, r) => expect(parseRangeText(t)).toEqual(r));
  it('unknown text is null', () => expect(parseRangeText('Visão')).toBeNull());
  it('metresToFeet rounds to 5', () => expect(metresToFeet(9)).toBe(30));
});

describe('distances in a spell text', () => {
  it('reads how far the creature it reaches may be, and no other distance', () => {
    expect(textRangeFeet('A chama ilumina 9 metros. Ela pode ser jogada numa criatura a até 9 metros de você.')).toBe(30);
    expect(textRangeFeet('Uma criatura, à sua escolha, a até de 18 metros de você, faz o teste.')).toBe(60);
    expect(textRangeFeet('Um estrondo audível a até 90 metros de você.')).toBeUndefined();
    expect(textRangeFeet('A criatura cai. O som chega a até 90 metros de você.')).toBeUndefined();
  });

  it('reads how close the targets must be to each other', () => {
    expect(targetsWithinFeet('Escolha duas criaturas que estejam a 1,5 metro uma da outra.')).toBe(5);
    expect(targetsWithinFeet('Elas devem estar a até 9 metros umas das outras.')).toBe(30);
    expect(targetsWithinFeet('Os humanoides devem estar a 9 metros entre si.')).toBe(30);
    expect(targetsWithinFeet('A criatura deve estar a 9 metros de você.')).toBeUndefined();
  });
});
