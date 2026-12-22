import { describe, expect, it } from 'vitest';
import {
  ABILITY_ICONS, ACTION_ICON, CHECK_ICON, COMMON_ICONS, DAMAGE_ICONS, FEATURE_ICON, SCHOOL_ICONS,
  SPELL_ICON, actionIconFor, checkIconFor, spellFactsOf, spellSlugOf,
} from '../actionIcons';

const spell = (extra: object) => ({ id: 's', group: 'spell' as const, resolution: 'cast' as const, ...extra });
const distinct = (m: Record<string, unknown>) => new Set(Object.values(m)).size === Object.keys(m).length;

describe('actionIcons', () => {
  it('every damage type, school, common action and ability has its own icon', () => {
    expect(Object.keys(DAMAGE_ICONS).sort()).toEqual(['ácido', 'concussão', 'cortante', 'elétrico', 'energia', 'fogo', 'frio', 'necrótico', 'perfurante', 'psíquico', 'radiante', 'trovejante', 'veneno'].sort());
    expect(Object.keys(SCHOOL_ICONS).sort()).toEqual(['abjuração', 'adivinhação', 'conjuração', 'encantamento', 'evocação', 'ilusão', 'necromancia', 'transmutação'].sort());
    expect(Object.keys(COMMON_ICONS).sort()).toEqual(['common:dash', 'common:disengage', 'common:dodge', 'common:help', 'common:hide']);
    expect(Object.keys(ABILITY_ICONS).sort()).toEqual(['cha', 'con', 'dex', 'int', 'str', 'wis']);
    for (const m of [DAMAGE_ICONS, SCHOOL_ICONS, COMMON_ICONS, ABILITY_ICONS]) expect(distinct(m)).toBe(true);
  });

  it('a healing spell shows the heart even with a damage line', () => {
    const heal = actionIconFor(spell({ resolution: 'heal', damageType: 'radiante' }));
    expect(heal).not.toBe(DAMAGE_ICONS.radiante);
    expect(heal).not.toBe(SPELL_ICON);
    expect(actionIconFor(spell({ resolution: 'heal' }))).toBe(heal);
  });

  it('a damaging spell shows its damage type', () => {
    expect(actionIconFor(spell({ damageType: 'fogo', school: 'evocação' }))).toBe(DAMAGE_ICONS.fogo);
    expect(actionIconFor(spell({ damageType: 'Fogo ' }))).toBe(DAMAGE_ICONS.fogo);
  });

  it('a spell with nothing to roll shows the picture its data chooses, before its school', () => {
    const heart = actionIconFor(spell({ resolution: 'heal' }));
    expect(actionIconFor(spell({ icon: 'fogo', school: 'evocação' }))).toBe(DAMAGE_ICONS.fogo);
    expect(actionIconFor(spell({ icon: 'cura', school: 'evocação' }))).toBe(heart);
    // What it does comes first.
    expect(actionIconFor(spell({ icon: 'cura', damageType: 'frio' }))).toBe(DAMAGE_ICONS.frio);
    expect(actionIconFor(spell({ resolution: 'heal', icon: 'fogo' }))).toBe(heart);
    expect(actionIconFor(spell({ icon: 'other', school: 'evocação' }))).toBe(SCHOOL_ICONS['evocação']);
  });

  it('a compendium entry gets the picture its option gets in the bar', () => {
    const icon = (mechanics?: object) => actionIconFor({ id: 's', group: 'spell', ...spellFactsOf({ school: 'evocação', mechanics }) });
    const heart = actionIconFor(spell({ resolution: 'heal' }));
    const fire = [{ dice: '1d6', type: 'fogo' }];
    expect(icon({ damage: [], healing: '1d8' })).toBe(heart);
    expect(icon({ damage: fire })).toBe(DAMAGE_ICONS.fogo);
    expect(icon({ damage: [], icon: 'frio' })).toBe(DAMAGE_ICONS.frio);
    expect(icon()).toBe(SCHOOL_ICONS['evocação']);
    // The bar resolves these as something other than healing.
    expect(icon({ damage: fire, healing: '1d8', attack: 'melee' })).toBe(DAMAGE_ICONS.fogo);
    expect(icon({ damage: fire, healing: '1d8', save: 'con' })).toBe(DAMAGE_ICONS.fogo);
    expect(icon({ damage: fire, healing: '1d8', autoHit: true })).toBe(DAMAGE_ICONS.fogo);
    expect(icon({ damage: [], healing: '1d8', castOnly: 'invented reason' })).toBe(SCHOOL_ICONS['evocação']);
  });

  it('reads a book spell\'s slug from its option, and none from one typed by hand or granted by an item', () => {
    expect(spellSlugOf('spell:book-test/bola-inventada')).toBe('bola-inventada');
    for (const id of ['spell:sheet:1', 'spell:sheet-cantrip:0', 'item-spell:entry/1:effect', 'attack:0']) expect(spellSlugOf(id)).toBeUndefined();
  });

  it('a spell without damage shows its school', () => {
    expect(actionIconFor(spell({ school: 'Ilusão' }))).toBe(SCHOOL_ICONS['ilusão']);
  });

  it('an unknown damage type falls back to the school, then the generic spell', () => {
    expect(actionIconFor(spell({ damageType: 'fire', school: 'evocação' }))).toBe(SCHOOL_ICONS['evocação']);
    expect(actionIconFor(spell({}))).toBe(SPELL_ICON);
  });

  it('a bonus-action common action shares its action\'s icon', () => {
    const c = (id: string) => ({ id, group: 'common' as const, resolution: 'post' as const });
    expect(actionIconFor(c('common:dash:bonus'))).toBe(COMMON_ICONS['common:dash']);
    expect(actionIconFor(c('common:dash'))).toBe(COMMON_ICONS['common:dash']);
    expect(actionIconFor(c('common:other'))).toBe(ACTION_ICON);
  });

  it('a feature shows the feature icon', () => {
    expect(actionIconFor({ id: 'f', group: 'feature', resolution: 'feature' })).toBe(FEATURE_ICON);
    expect(actionIconFor({ id: 'a', group: 'attack', resolution: 'attack' })).toBe(ACTION_ICON);
  });

  it('a check shows its ability\'s icon', () => {
    expect(checkIconFor('Strength')).toBe(ABILITY_ICONS.str);
    expect(checkIconFor('Sleight of Hand')).toBe(ABILITY_ICONS.dex);
    expect(checkIconFor('Luck')).toBe(CHECK_ICON);
    expect(checkIconFor(undefined)).toBe(CHECK_ICON);
  });

  it('a custom skill shows the icon of its own ability', () => {
    expect(checkIconFor("Thieves' Tools", 'dex')).toBe(ABILITY_ICONS.dex);
    expect(checkIconFor('Luck', 'wis')).toBe(ABILITY_ICONS.wis);
    expect(checkIconFor('Luck', undefined)).toBe(CHECK_ICON);
  });
});
