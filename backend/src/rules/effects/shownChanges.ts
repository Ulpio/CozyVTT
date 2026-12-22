/**
 * What the items change on a sheet, as the client shows it (`changes` of
 * GET /api/characters/:id/effective): the effective sheet's changes, and with
 * them the skill and initiative bonuses that always apply. Those are added
 * when a check is rolled (sheetChecks.ts), so the effective sheet itself does
 * not have them. Beside them, the advantage and disadvantage items give on saves
 * and skills (`rollModes`). What hangs on a condition is left to the roll,
 * which names it.
 */

import type { AbilityKey } from '../../utils/itemEffects';
import {
  ABILITY_KEYS,
  FIFTH_EDITION_ABILITY_NAMES,
  FIFTH_EDITION_SKILLS,
  fifthEditionCustomSkillBonus,
  fifthEditionSkillBonus,
  readCustomSkills,
} from '../../utils/rules/fifthEdition';
import { fifthEditionInitiativeModifier } from '../../utils/rules/initiative';
import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import { movedTotal, type EffectChange } from './effectiveSheet';
import { saveModifiers } from './modifiers';
import { initiativeBonuses, skillModifiers } from './sheetChecks';
import type { ActiveEffect, EffectSource, Sourced } from './types';

const NO_MOMENT = { self: { concentrating: false, conditions: [] } };
const withNoCondition = (active: ActiveEffect[]) => active.filter(({ effect }) => effect.if.length === 0);

type Skills = FifthEditionCharacterData['skills'];

/**
 * `effective` and `changes` are what effectiveSheet made of `stored` with
 * `active`. Besides the sheet's paths, a change may be to `initiative` (the
 * total rolled) or to `customSkills.<n>.bonus`, where `n` counts the skills
 * readCustomSkills finds on the sheet. Each has its ability's change in it.
 */
export function shownChanges(
  stored: FifthEditionCharacterData,
  effective: FifthEditionCharacterData,
  active: ActiveEffect[],
  changes: EffectChange[],
): { skills: Skills; changes: EffectChange[] } {
  const unconditional = withNoCondition(active);
  const ctx = NO_MOMENT;
  const shown = new Map(changes.map((c) => [c.field, c]));
  const show = (field: string, ability: AbilityKey, from: number, to: number, bonuses: Sourced<number>[]) => {
    const total = to + bonuses.reduce((sum, b) => sum + b.value, 0);
    const name = FIFTH_EDITION_ABILITY_NAMES[ABILITY_KEYS.indexOf(ability)];
    const sources = [...(shown.get(`stats.${name}.modifier`)?.sources ?? []), ...bonuses.map((b) => b.source)];
    if (total === from) shown.delete(field);
    else shown.set(field, { field, from, to: total, sources: [...new Set(sources)] });
  };

  let skills = effective.skills;
  for (const { key, ability } of FIFTH_EDITION_SKILLS) {
    const entry = skills?.[key as keyof NonNullable<Skills>];
    if (!entry) continue;
    const { bonus } = skillModifiers(unconditional, ctx, key, ability);
    if (bonus.length === 0) continue;
    show(`skills.${key}.bonus`, ability, fifthEditionSkillBonus(stored, key), fifthEditionSkillBonus(effective, key), bonus);
    skills = { ...skills, [key]: movedTotal(entry, 0, bonus.reduce((sum, b) => sum + b.value, 0)) } as Skills;
  }

  const customSkills = readCustomSkills(effective);
  readCustomSkills(stored).forEach((custom, n) => {
    const ability = ABILITY_KEYS[FIFTH_EDITION_ABILITY_NAMES.indexOf(custom.ability)];
    const { bonus } = skillModifiers(unconditional, ctx, null, ability);
    show(`customSkills.${n}.bonus`, ability, fifthEditionCustomSkillBonus(stored, custom), fifthEditionCustomSkillBonus(effective, customSkills[n]), bonus);
  });

  show('initiative', 'dex', fifthEditionInitiativeModifier(stored), fifthEditionInitiativeModifier(effective), initiativeBonuses(unconditional, ctx));
  return { skills, changes: [...shown.values()] };
}

/** Advantage or disadvantage that items always give on a save (`savingThrows.dexterity`) or a skill (`skills.stealth`, `customSkills.<n>`, numbered as in shownChanges). */
export interface ShownRollMode {
  field: string;
  mode: 'advantage' | 'disadvantage';
  sources: EffectSource[];
}

/** For the saves and skills on `sheet`, stored or effective: items do not change which it has. */
export function shownRollModes(sheet: FifthEditionCharacterData, active: ActiveEffect[]): ShownRollMode[] {
  const unconditional = withNoCondition(active);
  const out: ShownRollMode[] = [];
  const show = (field: string, given: Sourced<ShownRollMode['mode']>[]) => {
    for (const mode of ['advantage', 'disadvantage'] as const) {
      const sources = given.filter((g) => g.value === mode).map((g) => g.source);
      if (sources.length > 0) out.push({ field, mode, sources: [...new Set(sources)] });
    }
  };
  ABILITY_KEYS.forEach((ability, i) => {
    const name = FIFTH_EDITION_ABILITY_NAMES[i];
    if (sheet.savingThrows?.[name]) show(`savingThrows.${name}`, saveModifiers(unconditional, { ...NO_MOMENT, saveAbility: ability }).modes);
  });
  for (const { key, ability } of FIFTH_EDITION_SKILLS) {
    if (sheet.skills?.[key as keyof NonNullable<Skills>]) show(`skills.${key}`, skillModifiers(unconditional, NO_MOMENT, key, ability).modes);
  }
  readCustomSkills(sheet).forEach((custom, n) => {
    const ability = ABILITY_KEYS[FIFTH_EDITION_ABILITY_NAMES.indexOf(custom.ability)];
    show(`customSkills.${n}`, skillModifiers(unconditional, NO_MOMENT, null, ability).modes);
  });
  return out;
}
