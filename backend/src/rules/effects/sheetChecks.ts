/**
 * A check a 5e character makes off its sheet (an ability, a skill, a saving
 * throw, initiative): what is added to the d20, how it is rolled, and what the
 * items worn and the running states (Rage) brought to it.
 *
 * The numbers are read off the effective sheet, which already has the
 * abilities and the saving throw bonuses of the items; `changes` says what it
 * changed, so that those are named here and not added again. Only effects with
 * no limit count: a limited one is the player's to choose.
 */

import type { AbilityKey } from '../../utils/itemEffects';
import {
  fifthEditionCustomSkillBonus,
  fifthEditionSaveBonus,
  fifthEditionSkillBonus,
  findSkill,
  formatModifier,
  normalizeSkillKey,
  readCustomSkills,
  sheetAbilityModifier,
} from '../../utils/rules/fifthEdition';
import { fifthEditionInitiativeAdvantage, fifthEditionInitiativeModifier } from '../../utils/rules/initiative';
import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import { stateNameOf, type ActorFeature } from '../actions/features';
import { combineModes } from '../actions/rollMode';
import { ABILITY_NAMES } from '../actions/savingThrow';
import type { RollMode } from '../actions/types';
import { conditionsHold, inEffectiveSheet } from './conditions';
import { originOf, type EffectChange } from './effectiveSheet';
import { saveModifiers } from './modifiers';
import type { ActiveEffect, CreatureFacts, MomentContext, Sourced } from './types';

export type SheetCheck =
  | { kind: 'ability' | 'save'; ability: AbilityKey }
  /** `skill` is the sheet's key of one of the book's eighteen ('stealth'). */
  | { kind: 'skill'; skill: string }
  /** A skill of the player's own: the first on the sheet with this name and ability. Two may share a name (one tool used with DEX and with INT). */
  | { kind: 'customSkill'; name: string; ability: AbilityKey }
  | { kind: 'initiative' };

export interface CheckParts {
  /** All that is added to the d20. */
  bonus: number;
  /** The mode asked for, together with those of the sheet, the items and the states. */
  mode: RollMode;
  /** What the items and the states brought; the values are already in `bonus`. */
  modifiers: { label: string; value?: number; die?: number; mode?: 'advantage' | 'disadvantage' }[];
}

/** What a check asks of a running state: its name and the abilities it gives advantage on. One that does not count in the armour worn is left out by the caller (statesInArmour). */
export interface StateBenefits {
  name: string;
  action: Pick<ActorFeature['action'], 'stateName' | 'advantageOn'>;
}

type Modifiers = { bonus: Sourced<number>[]; modes: Sourced<Exclude<RollMode, 'normal'>>[] };

/**
 * A d20 roll with all that items and states bring to it: the modes together,
 * the bonuses that apply in the mode they make, and the names of both.
 * `extra` answers what the items bring, given the mode once it is known;
 * `included` names what `bonus` already has.
 */
export function withModifiers(roll: {
  ability: AbilityKey;
  bonus: number;
  included: CheckParts['modifiers'];
  modes: RollMode[];
  states: StateBenefits[];
  extra: (rollMode?: RollMode) => Modifiers;
}): CheckParts {
  const itemModes = roll.extra().modes;
  const stateModes = roll.states
    .filter((s) => s.action.advantageOn?.includes(roll.ability))
    .map((s) => ({ label: stateNameOf(s), mode: 'advantage' as const }));
  const mode = combineModes(...roll.modes, ...itemModes.map((m) => m.value), ...stateModes.map((m) => m.mode));
  // A bonus may hang on the mode, so it is asked for once the mode is known.
  const added = roll.extra(mode).bonus;
  return {
    bonus: roll.bonus + added.reduce((sum, b) => sum + b.value, 0),
    mode,
    modifiers: [...roll.included, ...named(added), ...itemModes.map((m) => ({ label: m.source.itemName, mode: m.value })), ...stateModes],
  };
}

const named = (list: Sourced<number>[]) => list.filter((b) => b.value !== 0).map((b) => ({ label: b.source.itemName, value: b.value }));

/** The effects that apply at all times, have no limit and whose conditions hold now. */
const inForce = (active: ActiveEffect[], ctx: MomentContext): ActiveEffect[] =>
  active.filter(({ effect }) => effect.when.on === 'always' && effect.limit.kind === 'always' && conditionsHold(effect.if, ctx));

/**
 * What the items bring to a check with a skill that uses `ability`. An effect
 * that names a skill is for that one alone, one that names an ability for
 * every skill that uses it, and one that names neither for every skill.
 * `skill` is null for a skill of the player's own, which no effect can name.
 */
export function skillModifiers(active: ActiveEffect[], ctx: MomentContext, skill: string | null, ability: AbilityKey): Modifiers {
  const out: Modifiers = { bonus: [], modes: [] };
  const reaches = (named: { skill?: string; ability?: AbilityKey }): boolean => {
    if (named.skill !== undefined) return skill !== null && normalizeSkillKey(named.skill) === normalizeSkillKey(skill);
    return named.ability === undefined || named.ability === ability;
  };
  for (const { source, effect } of inForce(active, ctx)) {
    const action = effect.do;
    if (action.do === 'bonus' && action.to === 'skill' && reaches(action)) out.bonus.push({ value: action.amount, source });
    else if (action.do === 'rollMode' && action.on === 'skill' && reaches(action)) out.modes.push({ value: action.mode, source });
  }
  return out;
}

/** The saving throw bonuses the effective sheet already has in its total. */
function saveBonusesInSheet(active: ActiveEffect[], self: CreatureFacts, ability: AbilityKey): Sourced<number>[] {
  return inForce(active, { self }).flatMap(({ source, effect }) => {
    const action = effect.do;
    const counts = action.do === 'bonus' && action.to === 'save' && (action.ability === undefined || action.ability === ability);
    return counts && inEffectiveSheet(effect) ? [{ value: action.amount, source }] : [];
  });
}

/** The items' initiative bonuses that apply now. */
export function initiativeBonuses(active: ActiveEffect[], ctx: MomentContext): Sourced<number>[] {
  return inForce(active, ctx).flatMap(({ source, effect }) =>
    effect.do.do === 'bonus' && effect.do.to === 'initiative' ? [{ value: effect.do.amount, source }] : [],
  );
}

/** A check before the moment is known: what the effective sheet gives, and how to ask the items for the rest. */
interface Reading {
  ability: AbilityKey;
  bonus: number;
  /** Item bonuses `bonus` already has, besides the ability's. */
  included?: Sourced<number>[];
  /** Modes the sheet itself marks. */
  sheetModes?: RollMode[];
  extra: (ctx: MomentContext) => Modifiers;
}

/** An ability's modifier as the sheet writes it, which is what its button rolls. */
function abilityCheckBonus(sheet: FifthEditionCharacterData, ability: AbilityKey): number {
  const name = ABILITY_NAMES[ability];
  const written = sheet.stats?.[name]?.modifier;
  return typeof written === 'number' ? written : sheetAbilityModifier(sheet, name);
}

function read(sheet: FifthEditionCharacterData, active: ActiveEffect[], check: SheetCheck, self: CreatureFacts): Reading | null {
  switch (check.kind) {
    case 'ability':
      return { ability: check.ability, bonus: abilityCheckBonus(sheet, check.ability), extra: () => ({ bonus: [], modes: [] }) };
    case 'save':
      return {
        ability: check.ability,
        bonus: fifthEditionSaveBonus(sheet, ABILITY_NAMES[check.ability]),
        included: saveBonusesInSheet(active, self, check.ability),
        extra: (ctx) => saveModifiers(active, { ...ctx, saveAbility: check.ability }),
      };
    case 'skill': {
      const skill = findSkill(check.skill);
      if (!skill) return null;
      return { ability: skill.ability, bonus: fifthEditionSkillBonus(sheet, skill.key), extra: (ctx) => skillModifiers(active, ctx, skill.key, skill.ability) };
    }
    case 'customSkill': {
      const custom = readCustomSkills(sheet).find(({ name, ability }) => name === check.name.trim() && ability === ABILITY_NAMES[check.ability]);
      if (!custom) return null;
      const { ability } = check;
      return { ability, bonus: fifthEditionCustomSkillBonus(sheet, custom), extra: (ctx) => skillModifiers(active, ctx, null, ability) };
    }
    case 'initiative': {
      const marked = fifthEditionInitiativeAdvantage(sheet);
      return {
        ability: 'dex',
        bonus: fifthEditionInitiativeModifier(sheet),
        // A cancelled advantage stays cancelled with one more asked for.
        sheetModes: marked === 'none' ? [] : marked === 'advantage' ? ['advantage'] : ['advantage', 'disadvantage'],
        extra: (ctx) => ({ bonus: initiativeBonuses(active, ctx), modes: [] }),
      };
    }
  }
}

/**
 * The check `asked` for, or null when the character has no such skill. A sheet
 * with no such save or skill written down is read off its ability, and one
 * with no abilities as 0.
 *
 * `effective` and `changes` are what effectiveSheet made of the stored sheet
 * with `active` and `self`.
 */
export function sheetCheck(
  effective: FifthEditionCharacterData,
  active: ActiveEffect[],
  states: StateBenefits[],
  check: SheetCheck,
  asked: RollMode,
  self: CreatureFacts,
  changes: EffectChange[],
): CheckParts | null {
  const reading = read(effective, active, check, self);
  if (!reading) return null;
  const { ability, bonus, included = [], sheetModes = [], extra } = reading;
  return withModifiers({
    ability,
    bonus,
    included: [...originOf(changes, `stats.${ABILITY_NAMES[ability]}.modifier`), ...named(included)],
    modes: [asked, ...sheetModes],
    states,
    extra: (rollMode) => extra({ self, rollMode }),
  });
}

const DICE: Record<RollMode, string> = { normal: '1d20', advantage: '2d20kh1', disadvantage: '2d20kl1' };

/** The dice expression a check rolls ("2d20kh1+7"). */
export function checkExpression({ bonus, mode }: Pick<CheckParts, 'bonus' | 'mode'>): string {
  return `${DICE[mode]}${formatModifier(bonus)}`;
}
