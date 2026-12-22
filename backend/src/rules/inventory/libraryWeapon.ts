/**
 * The attack rows of a library weapon: the one it is given with, from the compendium weapon it is built
 * on and the sheet it is given to. Ruling: a library weapon is treated as
 * proficient (the bonus is modifier plus proficiency bonus); revisited later.
 * When the GM changes the base weapon, the rows follow it without losing what
 * the player typed on them.
 */

import type { Item } from '../../utils/inventory';

const FINESSE = 'acuidade';
/** The label of the line that holds a versatile weapon's two-handed dice, as the action catalogue reads it. */
const VERSATILE_LABEL = 'Duas mãos';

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

/** The modifier the weapon attacks with: finesse takes the better, a ranged weapon dexterity, any other strength. */
function weaponModifier(weapon: LibraryWeaponData, sheet: LibraryWeaponSheet): number {
  const str = modifier(sheet.stats?.strength);
  const dex = modifier(sheet.stats?.dexterity);
  if (Array.isArray(weapon.properties) && weapon.properties.includes(FINESSE)) return Math.max(str, dex);
  return weapon.range === 'ranged' ? dex : str;
}

export function attackRowFor(
  item: { id: string; name: string },
  weapon: LibraryWeaponData,
  sheet: LibraryWeaponSheet,
): { name: string; itemId: string; attackBonus: number; damageRoll: string; damageType: string; range?: number; properties: string[] } {
  const properties = Array.isArray(weapon.properties) ? weapon.properties : [];
  const m = weaponModifier(weapon, sheet);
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

interface DamageLine {
  label?: string;
  damageRoll?: string;
  damageType?: string;
}

/** An attack row as the sheet stores it. */
export interface AttackRow {
  name: string;
  itemId?: string;
  attackBonus?: number;
  damageRoll?: string;
  damageType?: string;
  range?: number;
  properties?: string[];
  additionalDamage?: DamageLine[];
}

/** The weapon a library item is built on: none, one the books no longer hold, or what the book says. */
export type RowBase = LibraryWeaponData | 'none' | 'unknown';

/** Whether two rows hold the same values, whatever order their fields are stored in. */
function sameRow(a: AttackRow, b: AttackRow): boolean {
  const text = (row: AttackRow) => JSON.stringify(Object.entries(row).sort(([x], [y]) => (x < y ? -1 : 1)));
  return text(a) === text(b);
}

/** The further damage lines without the old weapon's two-handed one, or with the new weapon's in its place. */
function refitLines(lines: DamageLine[], was: LibraryWeaponData, now: LibraryWeaponData, sheet: LibraryWeaponSheet): DamageLine[] {
  const roll = (weapon: LibraryWeaponData) => (weapon.versatile ? `${weapon.versatile}${signed(weaponModifier(weapon, sheet))}` : undefined);
  const old = roll(was);
  return lines.flatMap((line) => {
    const generated = old !== undefined && (line.label ?? '').trim() === VERSATILE_LABEL && line.damageRoll === old && (line.damageType ?? was.damage.type) === was.damage.type;
    if (!generated) return [line];
    const damageRoll = roll(now);
    return damageRoll === undefined ? [] : [{ ...line, damageRoll, ...(line.damageType === undefined ? {} : { damageType: now.damage.type }) }];
  });
}

/** A row on its new base: each field still as the old base made it changes, and the bonus moves by the difference. */
function refitRow(row: AttackRow, was: LibraryWeaponData, now: LibraryWeaponData, sheet: LibraryWeaponSheet): AttackRow {
  const as = { id: row.itemId as string, name: row.name };
  const old: AttackRow = attackRowFor(as, was, sheet);
  const made: AttackRow = attackRowFor(as, now, sheet);
  const kept = { ...row };
  for (const field of ['damageRoll', 'damageType', 'range', 'properties'] as const) {
    if (JSON.stringify(row[field]) !== JSON.stringify(old[field])) continue;
    if (made[field] === undefined) delete kept[field];
    else Object.assign(kept, { [field]: made[field] });
  }
  kept.attackBonus = (row.attackBonus ?? 0) + (made.attackBonus ?? 0) - (old.attackBonus ?? 0);
  if (row.additionalDamage) {
    const lines = refitLines(row.additionalDamage, was, now, sheet);
    if (lines.length > 0 || row.additionalDamage.length === 0) kept.additionalDamage = lines;
    else delete kept.additionalDamage;
  }
  return kept;
}

/**
 * The attack rows after the base weapon of `copies` changed from `was` to
 * `now`. A copy that had no base gets a row while the list has fewer than
 * `max`; a row the player deleted is not made again. Without a base any more,
 * a row still as it was made goes, and one the player changed stays as an
 * attack of its own, linked to nothing. When the books no longer hold one of
 * the two weapons, a row stays as it is.
 */
export function refitAttackRows(rows: AttackRow[], copies: Item[], was: RowBase, now: RowBase, sheet: LibraryWeaponSheet, max: number): AttackRow[] {
  const byId = new Map(copies.map((copy) => [copy.id, copy]));
  const linkedTo = (row: AttackRow | null) => (row?.itemId === undefined ? undefined : byId.get(row.itemId));
  if (now === 'unknown') return rows;
  if (now === 'none') {
    return rows.flatMap((row): AttackRow[] => {
      const copy = linkedTo(row);
      if (!copy) return [row];
      if (typeof was === 'object' && sameRow(row, attackRowFor({ id: copy.id as string, name: copy.name }, was, sheet))) return [];
      const { itemId: _itemId, ...own } = row;
      return [own];
    });
  }
  if (typeof was === 'object') return rows.map((row) => (linkedTo(row) ? refitRow(row, was, now, sheet) : row));
  if (was === 'unknown') return rows;
  const linked = new Set(rows.map((row) => row?.itemId));
  const added = copies.filter((copy) => !linked.has(copy.id)).map((copy) => attackRowFor({ id: copy.id as string, name: copy.name }, now, sheet));
  return [...rows, ...added.slice(0, Math.max(0, max - rows.length))];
}
