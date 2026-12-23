/**
 * The attack rows of a weapon given to a sheet: a library weapon's, from the
 * compendium weapon it is built on, and a compendium weapon's own. Ruling: the
 * weapon is treated as proficient (the bonus is modifier plus proficiency
 * bonus); revisited later.
 * When the GM changes the base weapon, the rows follow it without losing what
 * the player typed on them.
 */

import type { Item } from '../../utils/inventory';
import { FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX } from '../../validators/game-systems/sheetLimits';
import { metresToFeet } from '../actions/rangeText';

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

/** A weapon of the books that deals no damage (a net: none listed, or "0d0"). */
const harmless = ({ damage }: Pick<LibraryWeaponData, 'damage'>) => /^(0|$)/.test(damage.dice.trim());

/** The two-handed damage line of a versatile weapon; undefined for any other. */
function twoHandedLine(weapon: LibraryWeaponData, sheet: LibraryWeaponSheet): DamageLine | undefined {
  if (!weapon.versatile || harmless(weapon)) return undefined;
  return { label: VERSATILE_LABEL, damageRoll: `${weapon.versatile}${signed(weaponModifier(weapon, sheet))}`, damageType: weapon.damage.type };
}

/** The row a library weapon is given with, its range in feet as on every row of a sheet; one that deals no damage has none written. */
export function attackRowFor(
  item: { id: string; name: string },
  weapon: LibraryWeaponData,
  sheet: LibraryWeaponSheet,
): { name: string; itemId: string; attackBonus: number; damageRoll: string; damageType: string; range?: number; properties: string[]; additionalDamage?: DamageLine[] } {
  const properties = Array.isArray(weapon.properties) ? weapon.properties : [];
  const m = weaponModifier(weapon, sheet);
  const twoHanded = twoHandedLine(weapon, sheet);
  const none = harmless(weapon);
  return {
    name: item.name,
    itemId: item.id,
    attackBonus: m + (sheet.proficiencyBonus ?? 0),
    damageRoll: none ? '' : `${weapon.damage.dice}${signed(m)}`,
    damageType: none ? '' : weapon.damage.type,
    ...(typeof weapon.normalRange === 'number' ? { range: metresToFeet(weapon.normalRange) } : {}),
    properties,
    ...(twoHanded ? { additionalDamage: [twoHanded] } : {}),
  };
}

export interface DamageLine {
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
  compendiumRef?: { bookId: string; slug: string };
}

const plain = (text: unknown) => (typeof text === 'string' ? text.trim().toLowerCase() : '');

/**
 * The attack rows with one for `item`, a weapon of the books given with
 * `ref`: the same rows when it has one, a row of that weapon or that name
 * linked to no item of the sheet linked to it, else a new row, as the guided
 * creation writes it. `weapon` is undefined for a weapon
 * with no damage.
 */
export function withWeaponRow(
  rows: AttackRow[],
  item: { id: string; name: string },
  ref: { bookId: string; slug: string },
  data: Record<string, unknown>,
  weapon: LibraryWeaponData | undefined,
  sheet: LibraryWeaponSheet,
  itemIds: ReadonlySet<string>,
): AttackRow[] {
  if (rows.some((row) => row?.itemId === item.id)) return rows;
  const same = (row: AttackRow) => (row.compendiumRef ? row.compendiumRef.bookId === ref.bookId && row.compendiumRef.slug === ref.slug : plain(row.name) === plain(item.name));
  const free = rows.findIndex((row) => row && (row.itemId === undefined || !itemIds.has(row.itemId)) && same(row));
  if (free >= 0) return rows.map((row, n) => (n === free ? { ...row, itemId: item.id } : row));
  const row = attackRowFor(item, { ...(data as Partial<LibraryWeaponData>), properties: weapon?.properties ?? (Array.isArray(data.properties) ? data.properties : []), damage: weapon?.damage ?? { dice: '', type: '' } }, sheet);
  return [
    ...rows,
    {
      ...row,
      compendiumRef: { bookId: ref.bookId, slug: ref.slug },
    },
  ];
}

/**
 * The attack rows with every range in feet; the same list when all are.
 * Library weapons were once given rows with the book's metres. Such a row is
 * linked to a library copy, points at no book, and has exactly the metres of
 * the weapon the copy is built on (`metresOf`, by item id). Any other number
 * is in feet: the sheet's box turns what is typed into feet in either unit.
 */
export function rangesInFeet(rows: AttackRow[], metresOf: (itemId: string) => number | undefined): AttackRow[] {
  const inMetres = (row: AttackRow | null) =>
    typeof row?.itemId === 'string' && !row.compendiumRef && typeof row.range === 'number' && row.range > 0 && row.range === metresOf(row.itemId);
  return rows.some(inMetres) ? rows.map((row) => (inMetres(row) ? { ...row, range: metresToFeet(row.range as number) } : row)) : rows;
}

/** The weapon a library item is built on: none, one the books no longer hold, or what the book says. */
export type RowBase = LibraryWeaponData | 'none' | 'unknown';

/** Whether two rows hold the same values, whatever order their fields are stored in. */
function sameRow(a: AttackRow, b: AttackRow): boolean {
  const text = (row: AttackRow) => JSON.stringify(Object.entries(row).sort(([x], [y]) => (x < y ? -1 : 1)));
  return text(a) === text(b);
}

const isTwoHanded = (line: DamageLine) => (line.label ?? '').trim() === VERSATILE_LABEL;

/**
 * The further damage lines without the old weapon's two-handed one, or with
 * the new weapon's in its place. A versatile weapon with no two-handed line
 * gains one: its old base had none, or the row is older than the line.
 */
function refitLines(lines: DamageLine[], was: LibraryWeaponData, now: LibraryWeaponData, sheet: LibraryWeaponSheet): DamageLine[] {
  const old = twoHandedLine(was, sheet)?.damageRoll;
  const made = twoHandedLine(now, sheet);
  if (made && !lines.some(isTwoHanded) && lines.length < FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX) return [made, ...lines];
  return lines.flatMap((line) => {
    const generated = old !== undefined && isTwoHanded(line) && line.damageRoll === old && (line.damageType ?? was.damage.type) === was.damage.type;
    if (!generated) return [line];
    return made ? [{ ...line, damageRoll: made.damageRoll, ...(line.damageType === undefined ? {} : { damageType: made.damageType }) }] : [];
  });
}

/** The row as it would be made now: one of a weapon with no damage once had "0d0" and the modifier written. */
const asMadeNow = (row: AttackRow, was: LibraryWeaponData): AttackRow =>
  (harmless(was) && /^\s*0+d/i.test(row.damageRoll ?? '') ? { ...row, damageRoll: '', damageType: '' } : row);

/** A row on its new base: each field still as the old base made it changes, and the bonus moves by the difference. */
function refitRow(stored: AttackRow, was: LibraryWeaponData, now: LibraryWeaponData, sheet: LibraryWeaponSheet): AttackRow {
  const row = asMadeNow(stored, was);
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
  const lines = refitLines(row.additionalDamage ?? [], was, now, sheet);
  if (lines.length > 0 || row.additionalDamage?.length === 0) kept.additionalDamage = lines;
  else delete kept.additionalDamage;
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
      if (typeof was === 'object') {
        const made: AttackRow = attackRowFor({ id: copy.id as string, name: copy.name }, was, sheet);
        const { additionalDamage: _lines, ...older } = made;
        // A row given before rows had the two-handed line is as it was made too.
        const current = asMadeNow(row, was);
        if (sameRow(current, made) || sameRow(current, older)) return [];
      }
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
