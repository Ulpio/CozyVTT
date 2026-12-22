/**
 * A character's sheet as its items' passive effects leave it: a copy to read
 * numbers from, never to store.
 *
 * An ability an item sets or raises carries its new modifier into the saves,
 * skills, attack rows, spell numbers and armour class that use it. Totals kept
 * beside an "other bonus" are changed so that both ways the server reads them
 * (the stored total, and derived plus other) give the same number.
 */

import type { AbilityKey } from '../../utils/itemEffects';
import {
  ABILITY_KEYS,
  FIFTH_EDITION_ABILITY_NAMES,
  FIFTH_EDITION_SKILLS,
  MAX_ABILITY_SCORE,
  abilityModifier,
  fifthEditionSaveBonus,
  fifthEditionSkillAbility,
  fifthEditionSkillBonus,
  fifthEditionSpellAttackBonus,
  fifthEditionSpellSaveDC,
  hasSpellcasting,
  sheetAbilityModifier,
  spellcastingAbilityKey,
  type FifthEditionAbilityName,
} from '../../utils/rules/fifthEdition';
import { fifthEditionBackfilledInitiativeBonus } from '../../utils/rules/initiative';
import { acContribution, type EquipSheet } from '../inventory/equip';
import { conditionsHold, inEffectiveSheet, plain } from './conditions';
import type { ActiveEffect, ArmourFacts, CreatureFacts, EffectSource } from './types';

type Ref = { bookId: string; slug: string };
type Total = { proficient?: boolean; bonus?: number; otherBonus?: number };
type Attack = {
  name: string;
  attackBonus: number;
  damageRoll?: string;
  range?: number;
  properties?: string[];
  /** Whether its book weapon is a melee or a ranged one, when the caller knows it: a net is thrown, but ranged. */
  bookRange?: 'melee' | 'ranged';
  compendiumRef?: Ref;
  additionalDamage?: { label?: string; damageRoll?: string }[];
};

/** The parts of a 5e sheet the effects reach. */
export interface EffectiveSheetInput extends Pick<EquipSheet, 'armorClass' | 'class' | 'origin'> {
  stats?: Partial<Record<FifthEditionAbilityName, { score: number; modifier: number }>>;
  savingThrows?: Partial<Record<FifthEditionAbilityName, Total>>;
  skills?: Partial<Record<string, Total>>;
  /** A total from before `initiativeBonus` existed. */
  initiative?: number;
  initiativeBonus?: number;
  speed?: number;
  attacks?: Attack[];
  spellcasting?: {
    ability?: string;
    spellSaveDC?: number;
    spellAttackBonus?: number;
    spellSaveDCOtherBonus?: number;
    spellAttackOtherBonus?: number;
    cantrips?: string[];
    cantripRefs?: { name: string; compendiumRef: Ref }[];
    spells?: { name: string; compendiumRef?: Ref }[];
  };
}

/** `field` is the path in the sheet (`stats.strength.score`, a `damageRoll`'s numbers are its fixed modifier). */
export type EffectChange = { field: string; from: number; to: number; sources: EffectSource[] };
type SumTarget = 'ac' | 'save' | 'spellDc' | 'spellAttack' | 'speed';
type Sum = { amount: number; sources: EffectSource[] };

/** What a sheet with no armour class or speed is read as. */
const DEFAULT_AC = 10;
const DEFAULT_SPEED_FEET = 30;
/** The label a versatile weapon's two-handed damage line is stored under. */
const VERSATILE_LABEL = 'duas maos';
/** The longest reach, in feet, of a melee row with no thrown property. */
const MELEE_FEET = 5;
const REACH_FEET = 10;

const nameOf = (key: AbilityKey): FifthEditionAbilityName => FIFTH_EDITION_ABILITY_NAMES[ABILITY_KEYS.indexOf(key)];

/** The highest `set` that raises the score, then every `add`, up to the rules' 30. */
function abilityScore(score: number, ability: AbilityKey, passive: ActiveEffect[]): { score: number; sources: EffectSource[] } {
  let result = score;
  let sources: EffectSource[] = [];
  for (const { source, effect } of passive) {
    if (effect.do.do !== 'ability' || effect.do.ability !== ability || effect.do.mode !== 'set') continue;
    if (effect.do.value > result) [result, sources] = [effect.do.value, [source]];
  }
  for (const { source, effect } of passive) {
    if (effect.do.do !== 'ability' || effect.do.ability !== ability || effect.do.mode !== 'add') continue;
    const raised = Math.max(result, Math.min(MAX_ABILITY_SCORE, result + effect.do.value));
    if (raised !== result) sources = [...sources, source];
    result = raised;
  }
  return { score: result, sources };
}

/** The effects the sheet settles that hold for the wearer now. */
const passiveOf = (active: ActiveEffect[], self: CreatureFacts): ActiveEffect[] =>
  active.filter(({ effect }) => inEffectiveSheet(effect) && conditionsHold(effect.if, { self }));

/** What the passive effects add to one number; `ability` narrows the saves. */
function sumOf(passive: ActiveEffect[], to: SumTarget, ability?: AbilityKey): Sum {
  const sum: Sum = { amount: 0, sources: [] };
  for (const { source, effect } of passive) {
    const action = effect.do;
    const counts =
      action.do === 'speed' ? to === 'speed' : action.do === 'bonus' && action.to === to && (action.ability === undefined || to !== 'save' || action.ability === ability);
    if (!counts || (action.do !== 'speed' && action.do !== 'bonus')) continue;
    sum.amount += action.amount;
    sum.sources.push(source);
  }
  return sum;
}

/** What the always-on effects add to the spell save DC and the spell attack bonus of a wearer whose sheet, with no casting ability, has neither number. */
export function wornSpellBonuses(active: ActiveEffect[], self: CreatureFacts): { dc: Sum; attack: Sum } {
  const passive = passiveOf(active, self);
  return { dc: sumOf(passive, 'spellDc'), attack: sumOf(passive, 'spellAttack') };
}

/** A save or skill with its ability's modifier moved by `modifier` and an item's `bonus` added. */
export function movedTotal<E extends Total>(entry: E, modifier: number, bonus: number): E {
  const out = { ...entry };
  if (typeof entry.bonus === 'number') out.bonus = entry.bonus + modifier + bonus;
  if (typeof entry.otherBonus === 'number') out.otherBonus = entry.otherBonus + bonus;
  return out;
}

const DICE_TEXT = /^(?:[+-]?(?:\d*d\d+|\d+))(?:[+-](?:\d*d\d+|\d+))*$/i;

/** The dice and the fixed modifier of a damage roll, or null for text that is not one. */
export function readDamage(text: string | undefined): { dice: string; flat: number } | null {
  const compact = (text ?? '').replace(/[\u2212\u2013]/g, '-').replace(/\s+/g, '');
  if (!DICE_TEXT.test(compact)) return null;
  let dice = '';
  let flat = 0;
  for (const [term] of compact.matchAll(/[+-]?(?:\d*d\d+|\d+)/gi)) {
    if (/d/i.test(term)) dice += term;
    else flat += Number(term);
  }
  return { dice: dice.replace(/^\+/, ''), flat };
}

function writeDamage(dice: string, flat: number): string {
  if (!dice) return String(Math.max(0, flat));
  return flat === 0 ? dice : `${dice}${flat > 0 ? '+' : '-'}${Math.abs(flat)}`;
}

/**
 * A damage roll once its ability modifier goes from `was` to `now`, or null when
 * it stays as written. Bare dice carry no modifier (a cantrip, an off-hand
 * weapon) and stay bare, except on a weapon whose modifier was 0 or a penalty
 * nobody wrote down: those gain the new modifier when it is a bonus.
 */
function movedDamage(text: string | undefined, was: number, now: number, spell: boolean): { text: string; from: number; to: number } | null {
  const damage = readDamage(text);
  if (!damage) return null;
  const from = damage.flat;
  let to = from;
  if (from !== 0) to = from + now - was;
  else if (!spell && was <= 0) to = Math.max(0, now);
  return to === from ? null : { text: writeDamage(damage.dice, to), from, to };
}

/** Whether an attack row is one of the sheet's spells, by its book entry or its name. */
export function isSpellRow(row: Pick<Attack, 'name' | 'compendiumRef'>, spellcasting: EffectiveSheetInput['spellcasting']): boolean {
  if (!spellcasting) return false;
  const spells = [...(spellcasting.cantripRefs ?? []), ...(spellcasting.spells ?? []), ...(spellcasting.cantrips ?? []).map((name) => ({ name, compendiumRef: undefined }))];
  return spells.some(
    (s) =>
      plain(s.name) === plain(row.name) ||
      (row.compendiumRef !== undefined && s.compendiumRef?.bookId === row.compendiumRef.bookId && s.compendiumRef.slug === row.compendiumRef.slug),
  );
}

/** The abilities a weapon row may use, the best of which it does: both with finesse, DEX at range, else STR. */
function weaponAbilities(row: Attack): FifthEditionAbilityName[] {
  const props = new Set((row.properties ?? []).map(plain));
  const any = (...names: string[]) => names.some((name) => props.has(name));
  if (any('acuidade', 'finesse')) return ['strength', 'dexterity'];
  if (any('municao', 'ammunition') || row.bookRange === 'ranged') return ['dexterity'];
  // A thrown melee weapon's row carries its throwing range.
  const melee = any('arremesso', 'thrown') || (row.range ?? 0) <= (any('alcance', 'reach') ? REACH_FEET : MELEE_FEET);
  return melee ? ['strength'] : ['dexterity'];
}

export function effectiveSheet<T extends EffectiveSheetInput>(
  sheet: T,
  active: ActiveEffect[],
  armour: ArmourFacts,
  self: CreatureFacts,
): { sheet: T; changes: EffectChange[] } {
  const passive = passiveOf(active, self);
  const changes: EffectChange[] = [];
  const next: EffectiveSheetInput = { ...sheet };
  const note = (field: string, from: number, to: number, sources: EffectSource[]) => {
    if (from !== to) changes.push({ field, from, to, sources: [...new Set(sources)] });
  };

  // Abilities
  const raisedBy = new Map<FifthEditionAbilityName, EffectSource[]>();
  for (const key of ABILITY_KEYS) {
    const name = nameOf(key);
    const stat = next.stats?.[name];
    if (typeof stat?.score !== 'number') continue;
    const { score, sources } = abilityScore(stat.score, key, passive);
    if (score === stat.score) continue;
    const modifier = abilityModifier(score);
    next.stats = { ...next.stats, [name]: { ...stat, score, modifier } };
    note(`stats.${name}.score`, stat.score, score, sources);
    note(`stats.${name}.modifier`, abilityModifier(stat.score), modifier, sources);
    raisedBy.set(name, sources);
  }
  const moved = (name: FifthEditionAbilityName): Sum => ({
    amount: sheetAbilityModifier(next, name) - sheetAbilityModifier(sheet, name),
    sources: raisedBy.get(name) ?? [],
  });

  // A sheet that stores only its initiative total has its other bonus read off
  // it with the Dexterity it was written for; read with the raised one, it
  // would shrink by as much as the item gives.
  const otherInitiative = raisedBy.has('dexterity') ? fifthEditionBackfilledInitiativeBonus(sheet) : null;
  if (otherInitiative !== null) next.initiativeBonus = otherInitiative;

  // Saving throws
  for (const key of ABILITY_KEYS) {
    const name = nameOf(key);
    const modifier = moved(name);
    const bonus = sumOf(passive, 'save', key);
    if (modifier.amount === 0 && bonus.amount === 0) continue;
    const from = fifthEditionSaveBonus(sheet, name);
    const entry = sheet.savingThrows?.[name];
    // A sheet with no such save written down is read off the ability alone.
    const save = entry ? movedTotal(entry, modifier.amount, bonus.amount) : { proficient: false, bonus: from + modifier.amount + bonus.amount };
    next.savingThrows = { ...next.savingThrows, [name]: save };
    note(`savingThrows.${name}.bonus`, from, fifthEditionSaveBonus(next, name), [...modifier.sources, ...bonus.sources]);
  }

  // Skills
  for (const { key } of FIFTH_EDITION_SKILLS) {
    const ability = fifthEditionSkillAbility(key);
    const entry = sheet.skills?.[key];
    if (!ability || !entry) continue;
    const modifier = moved(ability);
    if (modifier.amount === 0) continue;
    next.skills = { ...next.skills, [key]: movedTotal(entry, modifier.amount, 0) };
    note(`skills.${key}.bonus`, fifthEditionSkillBonus(sheet, key), fifthEditionSkillBonus(next, key), modifier.sources);
  }

  // Spell save DC and spell attack
  const castingAbility = spellcastingAbilityKey(sheet.spellcasting?.ability) as FifthEditionAbilityName | null;
  const casting: Sum = castingAbility ? moved(castingAbility) : { amount: 0, sources: [] };
  const spellDc = sumOf(passive, 'spellDc');
  const spellAttack = sumOf(passive, 'spellAttack');
  if (sheet.spellcasting && hasSpellcasting(sheet) && (casting.amount !== 0 || spellDc.amount !== 0 || spellAttack.amount !== 0)) {
    const was = sheet.spellcasting;
    next.spellcasting = {
      ...was,
      ...(typeof was.spellSaveDC === 'number' ? { spellSaveDC: was.spellSaveDC + casting.amount + spellDc.amount } : {}),
      ...(typeof was.spellAttackBonus === 'number' ? { spellAttackBonus: was.spellAttackBonus + casting.amount + spellAttack.amount } : {}),
      ...(spellDc.amount !== 0 ? { spellSaveDCOtherBonus: (was.spellSaveDCOtherBonus ?? 0) + spellDc.amount } : {}),
      ...(spellAttack.amount !== 0 ? { spellAttackOtherBonus: (was.spellAttackOtherBonus ?? 0) + spellAttack.amount } : {}),
    };
    note('spellcasting.spellSaveDC', fifthEditionSpellSaveDC(sheet), fifthEditionSpellSaveDC(next), [...casting.sources, ...spellDc.sources]);
    note('spellcasting.spellAttackBonus', fifthEditionSpellAttackBonus(sheet), fifthEditionSpellAttackBonus(next), [...casting.sources, ...spellAttack.sources]);
  }

  // Attack rows
  const attackRow = (row: Attack, i: number): Attack => {
    const spell = isSpellRow(row, sheet.spellcasting);
    const abilities = spell ? (castingAbility ? [castingAbility] : []) : weaponAbilities(row);
    const best = (of: EffectiveSheetInput) => (abilities.length > 0 ? Math.max(...abilities.map((name) => sheetAbilityModifier(of, name))) : 0);
    const was = best(sheet);
    const modifier = best(next) - was;
    const toHit = modifier + (spell ? spellAttack.amount : 0);
    if (modifier === 0 && toHit === 0) return row;
    // The ability that now decides the row is the one whose items changed it.
    const sources = abilities.filter((name) => sheetAbilityModifier(next, name) === best(next)).flatMap((name) => moved(name).sources);
    note(`attacks.${i}.attackBonus`, row.attackBonus, row.attackBonus + toHit, spell ? [...sources, ...spellAttack.sources] : sources);
    const out: Attack = { ...row, attackBonus: row.attackBonus + toHit };

    if (modifier === 0) return out;

    const damageAt = (field: string, text: string | undefined): string | undefined => {
      const change = movedDamage(text, was, was + modifier, spell);
      if (!change) return text;
      note(`attacks.${i}.${field}`, change.from, change.to, sources);
      return change.text;
    };
    if (row.damageRoll !== undefined) out.damageRoll = damageAt('damageRoll', row.damageRoll);
    // Another line (1d6 of fire) is extra damage, with no ability modifier of its own.
    if (row.additionalDamage) {
      out.additionalDamage = row.additionalDamage.map((line, n) =>
        plain(line.label ?? '') === VERSATILE_LABEL ? { ...line, damageRoll: damageAt(`additionalDamage.${n}.damageRoll`, line.damageRoll) } : line,
      );
    }
    return out;
  };
  if (sheet.attacks) next.attacks = sheet.attacks.map(attackRow);

  // Armour class: what the armour worn makes of the abilities, and the bonuses
  const [acWas, acNow] = [armourOf(sheet, armour), armourOf(next, armour)];
  const fromAbilities = raisedBy.size > 0 && acWas !== 'unknown' && acNow !== 'unknown' ? acNow - acWas : 0;
  const ac = sumOf(passive, 'ac');
  if (fromAbilities + ac.amount !== 0) {
    const from = sheet.armorClass ?? DEFAULT_AC;
    next.armorClass = from + fromAbilities + ac.amount;
    // Only DEX, CON (barbarian) and WIS (monk) ever reach the armour class.
    const abilitySources = (['dexterity', 'constitution', 'wisdom'] as const)
      .filter((name) => fromAbilities !== 0 && armourUses(name, sheet, next, armour))
      .flatMap((name) => moved(name).sources);
    note('armorClass', from, next.armorClass, [...abilitySources, ...ac.sources]);
  }

  // Speed
  const speed = sumOf(passive, 'speed');
  if (speed.amount !== 0) {
    const from = sheet.speed ?? DEFAULT_SPEED_FEET;
    next.speed = Math.max(0, from + speed.amount);
    note('speed', from, next.speed, speed.sources);
  }

  return { sheet: next as T, changes };
}

/** A change made to one field, as a card names it: by its items, with their total. */
export function originOf(changes: EffectChange[], field: string): { label: string; value: number }[] {
  const change = changes.find((c) => c.field === field);
  return change ? [{ label: [...new Set(change.sources.map((s) => s.itemName))].join(', '), value: change.to - change.from }] : [];
}

/** `acContribution` with the modifiers worked out from the scores, as every other number here is. */
function armourOf(sheet: EffectiveSheetInput, armour: ArmourFacts): number | 'unknown' {
  const stat = (name: FifthEditionAbilityName) => ({ modifier: sheetAbilityModifier(sheet, name) });
  const stats = { dexterity: stat('dexterity'), constitution: stat('constitution'), wisdom: stat('wisdom') };
  return acContribution(armour.body, armour.shield, { class: sheet.class, origin: sheet.origin, stats });
}

/** Whether an ability's new modifier, alone, moves the armour class. */
function armourUses(name: FifthEditionAbilityName, sheet: EffectiveSheetInput, next: EffectiveSheetInput, armour: ArmourFacts): boolean {
  const alone = { ...sheet, stats: { ...sheet.stats, [name]: next.stats?.[name] } };
  return armourOf(alone, armour) !== armourOf(sheet, armour);
}
