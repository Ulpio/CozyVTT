import type { AbilityKey, EffectAction, ItemEffect } from '../../../utils/itemEffects';
import type { FifthEditionCharacterData } from '../../../validators/game-systems/fifthEdition.schema';
import { fifthEditionSaveBonus, fifthEditionSkillBonus, fifthEditionSpellAttackBonus, fifthEditionSpellSaveDC } from '../../../utils/rules/fifthEdition';
import { effectiveSheet } from '../effectiveSheet';
import type { ActiveEffect, ArmourFacts, CreatureFacts } from '../types';

const nobody: CreatureFacts = { concentrating: false, conditions: [] };
const bare: ArmourFacts = { body: undefined, shield: false };
const active = (id: string, action: EffectAction, over: Partial<ItemEffect> = {}): ActiveEffect => ({
  source: { itemId: `inv-${id}`, itemName: `Item ${id}`, effectId: id },
  effect: { id, when: { on: 'always' }, if: [], limit: { kind: 'always' }, ...over, do: action },
  usesLeft: null,
});
const ability = (key: AbilityKey, mode: 'set' | 'add', value: number, id = `${key}-${mode}-${value}`) => active(id, { do: 'ability', ability: key, mode, value });
const bonus = (to: 'ac' | 'save' | 'spellDc' | 'spellAttack', amount: number, id = `${to}${amount}`) => active(id, { do: 'bonus', to, amount });

const stat = (score: number) => ({ score, modifier: Math.floor((score - 10) / 2) });
const save = (value: number, proficient = false) => ({ proficient, bonus: value });
const skill = (value: number, proficient = false) => ({ proficient, expertise: false, bonus: value });

/** STR 14, DEX 16, CON 12, INT 18, WIS 10, CHA 8; proficiency +3. */
const character = (over: Partial<FifthEditionCharacterData> = {}): FifthEditionCharacterData =>
  ({
    characterName: 'Mira', class: 'Mago', level: 5, race: 'Elfo', proficiencyBonus: 3,
    stats: { strength: stat(14), dexterity: stat(16), constitution: stat(12), intelligence: stat(18), wisdom: stat(10), charisma: stat(8) },
    savingThrows: { strength: save(2), dexterity: save(3), constitution: save(1), intelligence: save(7, true), wisdom: save(3, true), charisma: save(-1) },
    skills: { athletics: skill(5, true), stealth: skill(3), arcana: skill(7, true) },
    armorClass: 13,
    speed: 30,
    attacks: [],
    ...over,
  }) as FifthEditionCharacterData;
const run = (sheet: FifthEditionCharacterData, list: ActiveEffect[], armour = bare, self = nobody) => effectiveSheet(sheet, list, armour, self);
const change = (result: ReturnType<typeof run>, field: string) => result.changes.find((c) => c.field === field);

describe('effectiveSheet', () => {
  it('gives back an equal sheet with no change when no effect applies', () => {
    const sheet = character();
    const result = run(sheet, [active('n', { do: 'note', text: 'x' })]);
    expect(result).toEqual({ sheet, changes: [] });
  });

  it('never changes the sheet it is given', () => {
    const sheet = character({
      attacks: [{ name: 'Maça', attackBonus: 5, damageRoll: '1d6+2', additionalDamage: [{ label: 'Duas mãos', damageRoll: '1d8+2' }] }],
      spellcasting: { ability: 'intelligence', spellSaveDC: 15 },
    });
    const before = JSON.parse(JSON.stringify(sheet));
    const result = run(sheet, [ability('str', 'set', 19), ability('int', 'add', 2), bonus('ac', 1), bonus('save', 1), bonus('spellDc', 1), active('s', { do: 'speed', amount: 10 })]);
    expect(sheet).toEqual(before);
    expect(result.sheet.spellcasting!.spellSaveDC).toBe(17);
    expect(result.sheet.attacks![0].additionalDamage![0].damageRoll).toBe('1d8+4');
  });

  it('sets an ability to a floor: STR 14 becomes 19, STR 20 stays', () => {
    const girdle = ability('str', 'set', 19);
    const raised = run(character(), [girdle]);
    expect(raised.sheet.stats.strength).toEqual({ score: 19, modifier: 4 });
    expect(change(raised, 'stats.strength.score')).toEqual({ field: 'stats.strength.score', from: 14, to: 19, sources: [girdle.source] });
    const strong = character();
    strong.stats.strength = stat(20);
    expect(run(strong, [girdle])).toEqual({ sheet: strong, changes: [] });
  });

  it('sets before it adds, whatever the order, and names only the items that counted', () => {
    const list = [ability('str', 'add', 2), ability('str', 'set', 17), ability('str', 'set', 19)];
    const result = run(character(), list);
    expect(result.sheet.stats.strength).toEqual({ score: 21, modifier: 5 });
    expect(change(result, 'stats.strength.score')?.sources).toEqual([list[2].source, list[0].source]);
    expect(run(character(), [ability('int', 'add', 30)]).sheet.stats.intelligence).toEqual({ score: 30, modifier: 10 });
  });

  it('carries the modifier to saves and skills, read as the rest of the server reads them', () => {
    const sheet = character();
    sheet.skills!.athletics = { proficient: true, expertise: false, bonus: 6, otherBonus: 1 };
    const result = run(sheet, [ability('str', 'set', 19)]);
    expect(result.sheet.savingThrows!.strength.bonus).toBe(4);
    expect(result.sheet.savingThrows!.dexterity.bonus).toBe(3);
    expect(result.sheet.skills!.athletics).toEqual({ proficient: true, expertise: false, bonus: 8, otherBonus: 1 });
    expect(fifthEditionSkillBonus(result.sheet, 'athletics')).toBe(8);
    expect(fifthEditionSaveBonus(result.sheet, 'strength')).toBe(4);
    expect(change(result, 'skills.athletics.bonus')).toMatchObject({ from: 6, to: 8 });
    expect(change(result, 'skills.stealth.bonus')).toBeUndefined();
  });

  it('leaves the numbers alone when the score moves and the modifier does not', () => {
    const result = run(character(), [ability('str', 'add', 1)]);
    expect(result.changes.map((c) => c.field)).toEqual(['stats.strength.score']);
  });

  it('adds a save bonus so both readings of a save see it', () => {
    const sheet = character();
    sheet.savingThrows!.wisdom = { proficient: true, bonus: 4, otherBonus: 1 };
    const result = run(sheet, [bonus('save', 1), active('con', { do: 'bonus', to: 'save', amount: 2, ability: 'con' })]);
    expect(result.sheet.savingThrows!.constitution.bonus).toBe(4);
    expect(result.sheet.savingThrows!.wisdom).toEqual({ proficient: true, bonus: 5, otherBonus: 2 });
    expect(fifthEditionSaveBonus(result.sheet, 'wisdom')).toBe(5);
    expect(change(result, 'savingThrows.constitution.bonus')?.sources.map((s) => s.effectId)).toEqual(['save1', 'con']);
  });

  it('gives a sheet with no saves written down the bonus all the same', () => {
    const sheet = character({ savingThrows: undefined });
    const result = run(sheet, [bonus('save', 1)]);
    expect(fifthEditionSaveBonus(result.sheet, 'dexterity')).toBe(4);
  });

  describe('attack rows', () => {
    const attack = (over: object) => ({ name: 'Arma', attackBonus: 5, damageRoll: '1d8+2', ...over });
    const row = (over: object, list: ActiveEffect[], sheet: Partial<FifthEditionCharacterData> = {}) => {
      const got = run(character({ attacks: [attack(over)], ...sheet }), list).sheet.attacks![0];
      return [got.attackBonus, got.damageRoll];
    };
    const str19 = [ability('str', 'set', 19)];
    const dex20 = [ability('dex', 'set', 20)];

    it('uses STR for a melee row, thrown ones too', () => {
      expect(row({}, str19)).toEqual([7, '1d8+4']);
      expect(row({ range: 5, properties: ['versátil'] }, str19)).toEqual([7, '1d8+4']);
      expect(row({ range: 20, properties: ['Arremesso'] }, str19)).toEqual([7, '1d8+4']);
      expect(row({ range: 10, properties: ['alcance'] }, str19)).toEqual([7, '1d8+4']);
      expect(row({}, dex20)).toEqual([5, '1d8+2']);
    });

    it('uses DEX for a ranged row', () => {
      expect(row({ range: 150, damageRoll: '1d8+3' }, dex20)).toEqual([7, '1d8+5']);
      expect(row({ properties: ['munição'], damageRoll: '1d8+3' }, dex20)).toEqual([7, '1d8+5']);
      expect(row({ range: 150, damageRoll: '1d8+3' }, str19)).toEqual([5, '1d8+3']);
    });

    it('uses DEX for a ranged book weapon that is thrown, a net, and STR for a melee one', () => {
      const thrown = { range: 15, properties: ['arremesso'] };
      expect(row({ ...thrown, bookRange: 'ranged' }, dex20)[0]).toBe(7);
      expect(row({ ...thrown, bookRange: 'ranged' }, str19)[0]).toBe(5);
      expect(row({ ...thrown, bookRange: 'melee' }, str19)[0]).toBe(7);
    });

    it('uses the better of STR and DEX for a finesse row, before and after', () => {
      const finesse = { properties: ['acuidade'], damageRoll: '1d8+3' };
      expect(row(finesse, str19)).toEqual([6, '1d8+4']);
      expect(row(finesse, [ability('str', 'set', 16)])).toEqual([5, '1d8+3']);
      expect(row(finesse, dex20)).toEqual([7, '1d8+5']);
    });

    it('uses the spellcasting ability for a row that is a spell, adding nothing to bare dice', () => {
      const ref = { bookId: 'b', slug: 'raio' };
      const casting = { spellcasting: { ability: 'intelligence', cantripRefs: [{ name: 'Raio', compendiumRef: ref }], cantrips: ['Raio', 'Rajada'] } };
      const int20 = [ability('int', 'set', 20)];
      expect(row({ name: 'x', compendiumRef: ref, damageRoll: '1d10' }, int20, casting)).toEqual([6, '1d10']);
      expect(row({ name: 'rajada', damageRoll: '1d10+4' }, int20, casting)).toEqual([6, '1d10+5']);
      expect(row({ name: 'rajada', damageRoll: '1d10' }, [...str19, bonus('spellAttack', 1)], casting)).toEqual([6, '1d10']);
    });

    it('moves the modifier of the two-handed line with the main one, and no other line', () => {
      const additionalDamage = [
        { label: 'Duas mãos', damageRoll: '1d10+2', damageType: 'cortante' },
        { label: 'Fogo', damageRoll: '1d6+2', damageType: 'fogo' },
      ];
      const result = run(character({ attacks: [attack({ additionalDamage })] }), str19);
      expect(result.sheet.attacks![0].additionalDamage!.map((d) => d.damageRoll)).toEqual(['1d10+4', '1d6+2']);
      expect(change(result, 'attacks.0.additionalDamage.0.damageRoll')).toMatchObject({ from: 2, to: 4 });
    });

    it.each([
      ['', '1d10+2', '1d10+4'],
      ['1d8', '1d10+2', '1d10+4'],
      ['1d8+2', '1d10', '1d10'],
    ])('judges the two-handed line by itself: main "%s", two-handed "%s"', (damageRoll, twoHanded, expected) => {
      const row = attack({ damageRoll, additionalDamage: [{ label: 'Duas mãos', damageRoll: twoHanded }] });
      expect(run(character({ attacks: [row] }), str19).sheet.attacks![0].additionalDamage![0].damageRoll).toBe(expected);
    });

    it.each([
      ['1d6', 19, '1d6+4'],
      ['1d6-1', 19, '1d6+4'],
      ['1d6+1', 19, '1d6+6'],
      ['1d6', 10, '1d6'],
    ])('from STR 8, "%s" with STR set to %d is "%s"', (damageRoll, value, expected) => {
      const stats = { ...character().stats, strength: stat(8) };
      expect(row({ damageRoll }, [ability('str', 'set', value)], { stats })[1]).toBe(expected);
    });

    it('leaves bare dice alone while the modifier stays negative', () => {
      const stats = { ...character().stats, strength: stat(4) };
      expect(row({ damageRoll: '1d6' }, [ability('str', 'set', 8)], { stats })).toEqual([7, '1d6']);
    });

    it('reads the damage as written', () => {
      expect(row({ damageRoll: '1d8 + 2' }, str19)).toEqual([7, '1d8+4']);
      expect(row({ damageRoll: '2d6+1d4+2' }, str19)).toEqual([7, '2d6+1d4+4']);
      expect(row({ damageRoll: '' }, str19)).toEqual([7, '']);
      expect(row({ damageRoll: 'especial' }, str19)).toEqual([7, 'especial']);
      // An off-hand row, written without the modifier, keeps it out.
      expect(row({ damageRoll: '1d6' }, str19)).toEqual([7, '1d6']);
      const average = character().stats;
      average.strength = stat(10);
      expect(row({ damageRoll: '1d6' }, str19, { stats: average })).toEqual([9, '1d6+4']);
      average.strength = stat(8);
      expect(row({ damageRoll: '1d6-1' }, [ability('str', 'set', 10)], { stats: average })).toEqual([6, '1d6']);
    });

    it('names the changed row and its items', () => {
      const result = run(character({ attacks: [attack({})] }), str19);
      expect(change(result, 'attacks.0.attackBonus')).toEqual({ field: 'attacks.0.attackBonus', from: 5, to: 7, sources: [str19[0].source] });
      expect(change(result, 'attacks.0.damageRoll')).toEqual({ field: 'attacks.0.damageRoll', from: 2, to: 4, sources: [str19[0].source] });
    });
  });

  describe('spellcasting', () => {
    const caster = (over = {}) => character({ spellcasting: { ability: 'Intelligence', spellSaveDC: 15, spellAttackBonus: 7, ...over } });

    it('follows the casting ability', () => {
      const result = run(caster(), [ability('int', 'set', 20)]);
      expect(fifthEditionSpellSaveDC(result.sheet)).toBe(16);
      expect(fifthEditionSpellAttackBonus(result.sheet)).toBe(8);
      expect(result.sheet.spellcasting).toMatchObject({ spellSaveDC: 16, spellAttackBonus: 8 });
      expect(change(result, 'spellcasting.spellSaveDC')).toMatchObject({ from: 15, to: 16 });
    });

    it('adds the item bonuses where the formulas read them', () => {
      const result = run(caster({ spellSaveDCOtherBonus: 1, spellSaveDC: 16 }), [bonus('spellDc', 1), bonus('spellAttack', 2)]);
      expect(fifthEditionSpellSaveDC(result.sheet)).toBe(17);
      expect(fifthEditionSpellAttackBonus(result.sheet)).toBe(9);
      expect(result.sheet.spellcasting).toMatchObject({ spellSaveDC: 17, spellAttackBonus: 9 });
      expect(change(result, 'spellcasting.spellAttackBonus')?.sources.map((s) => s.effectId)).toEqual(['spellAttack2']);
    });

    it('leaves a sheet with no spellcasting without one', () => {
      expect(run(character(), [bonus('spellDc', 1)])).toEqual({ sheet: character(), changes: [] });
    });
  });

  describe('armour class', () => {
    const dex20 = ability('dex', 'set', 20);
    const armour = (category: 'light' | 'medium' | 'heavy', addDex: boolean, maxDex?: number): ArmourFacts => ({ body: { category, baseAc: 12, addDex, maxDex }, shield: false });

    it.each([
      ['no armour', bare, 15],
      ['light armour', armour('light', true), 15],
      ['medium armour, already at its cap', armour('medium', true, 2), 13],
      ['heavy armour', armour('heavy', false), 13],
      ['armour nothing is known about', { body: 'unknown', shield: true } as ArmourFacts, 13],
    ])('follows DEX through %s', (_name, worn, ac) => {
      expect(run(character(), [dex20], worn).sheet.armorClass).toBe(ac);
    });

    it('works from the scores when a stored modifier is out of step', () => {
      const stats = { ...character().stats, dexterity: { score: 16, modifier: 0 } };
      expect(run(character({ stats }), [dex20]).sheet.armorClass).toBe(15);
    });

    it('adds two items of +1 to 2, naming both', () => {
      const result = run(character(), [bonus('ac', 1, 'ring'), bonus('ac', 1, 'cloak')]);
      expect(result.changes).toEqual([
        { field: 'armorClass', from: 13, to: 15, sources: [expect.objectContaining({ effectId: 'ring' }), expect.objectContaining({ effectId: 'cloak' })] },
      ]);
    });

    it('starts from 10 on a sheet with no armour class', () => {
      expect(run(character({ armorClass: undefined }), [bonus('ac', 1)]).sheet.armorClass).toBe(11);
    });
  });

  it('changes the speed, never below 0, from 30 on a sheet with none', () => {
    const speed = (amount: number) => active('s', { do: 'speed', amount });
    expect(run(character(), [speed(10)]).sheet.speed).toBe(40);
    expect(run(character(), [speed(-60)]).sheet.speed).toBe(0);
    expect(run(character({ speed: undefined }), [speed(10)]).sheet.speed).toBe(40);
  });

  it('takes conditions about the wearer alone, and leaves the target and limits to the moment', () => {
    const ac = { do: 'bonus' as const, to: 'ac' as const, amount: 1 };
    const own = active('own', ac, { if: [{ is: 'selfConcentrating' }] });
    expect(run(character(), [own]).sheet.armorClass).toBe(13);
    expect(run(character(), [own], bare, { ...nobody, concentrating: true }).sheet.armorClass).toBe(14);
    const moment = [
      active('a', ac, { if: [{ is: 'targetConcentrating' }] }),
      active('b', ac, { limit: { kind: 'oncePerTurn' } }),
      active('c', ac, { when: { on: 'takeDamage' } }),
    ];
    expect(run(character(), moment).changes).toEqual([]);
  });
});
