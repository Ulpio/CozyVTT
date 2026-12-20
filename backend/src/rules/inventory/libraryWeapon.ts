/**
 * The attack row of a library weapon, from the compendium weapon it is built
 * on and the sheet it is given to. Ruling: a library weapon is treated as
 * proficient (the bonus is modifier plus proficiency bonus); revisited later.
 */

const FINESSE = 'acuidade';

type Stat = { score?: number; modifier?: number };

export interface LibraryWeaponData {
  damage: { dice: string; type: string };
  properties: string[];
  range?: string;
  normalRange?: number;
  versatile?: string;
}

export interface LibraryWeaponSheet {
  proficiencyBonus?: number;
  stats?: Record<string, Stat>;
}

function modifier(stat: Stat | undefined): number {
  if (typeof stat?.modifier === 'number') return stat.modifier;
  return typeof stat?.score === 'number' ? Math.floor((stat.score - 10) / 2) : 0;
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '');

export function attackRowFor(
  item: { id: string; name: string },
  weapon: LibraryWeaponData,
  sheet: LibraryWeaponSheet,
): { name: string; itemId: string; attackBonus: number; damageRoll: string; damageType: string; range?: number; properties: string[] } {
  const str = modifier(sheet.stats?.strength);
  const dex = modifier(sheet.stats?.dexterity);
  const properties = Array.isArray(weapon.properties) ? weapon.properties : [];
  const m = properties.includes(FINESSE) ? Math.max(str, dex) : weapon.range === 'ranged' ? dex : str;
  return {
    name: item.name,
    itemId: item.id,
    attackBonus: m + (sheet.proficiencyBonus ?? 0),
    damageRoll: `${weapon.damage.dice}${signed(m)}`,
    damageType: weapon.damage.type,
    ...(typeof weapon.normalRange === 'number' ? { range: weapon.normalRange } : {}),
    properties,
  };
}
