/**
 * What the items change on a sheet, as the client shows it (`changes` of
 * GET /api/characters/:id/effective): the effective sheet's changes, and with
 * them the skill and initiative bonuses that always apply. Those are added
 * when a check is rolled (sheetChecks.ts), so the effective sheet itself does
 * not have them. A bonus with a condition is left to the roll, which names it.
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
import { initiativeBonuses, skillModifiers } from './sheetChecks';
import type { ActiveEffect, Sourced } from './types';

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
  const unconditional = active.filter(({ effect }) => effect.if.length === 0);
  const ctx = { self: { concentrating: false, conditions: [] } };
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
