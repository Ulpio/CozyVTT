// ============================================
// What a step still needs, in words: shown beside a held Next. Says the
// first thing in the way for the steps with one choice, and lists what is
// left with its count for the steps with several.
// ============================================

import type { TFunction, i18n as I18n } from 'i18next';
import { validateBaseScores } from '@/utils/guidedCreation/abilities';
import { abilityPickErrors, choiceStates } from '@/utils/guidedCreation/collectEffects';
import { kindLabel } from './choiceLabels';
import { inSkillsStep, spellModel } from './stepModels';
import { subclassesOf, type StepCheck } from './stepRules';
import type { StepId } from './steps';

/** "Skills (2), Languages (1)": one entry a label, its counts added up. */
function countedList(items: Array<[string, number]>): string {
  const totals = new Map<string, number>();
  for (const [label, count] of items) if (count > 0) totals.set(label, (totals.get(label) ?? 0) + count);
  return [...totals].map(([label, count]) => `${label} (${count})`).join(', ');
}

export function missingText(id: StepId, check: StepCheck, t: TFunction, i18n: I18n): string {
  const { data, choices, roll, rollKnown } = check;
  const still = (items: Array<[string, number]>) => t('guidedCreation.missing.still', { list: countedList(items) });

  switch (id) {
    case 'race':
      return t(data.races.some((r) => r.slug === choices.raceSlug) ? 'guidedCreation.missing.subrace' : 'guidedCreation.missing.race');
    case 'class':
      return t('guidedCreation.missing.class');
    case 'subclass':
      // With nothing to choose from, the step itself says so.
      return subclassesOf(data, choices.classSlug).length ? t('guidedCreation.missing.subclass') : '';
    case 'background':
      return data.backgrounds.length ? t('guidedCreation.missing.background') : '';
    case 'abilities': {
      if (!rollKnown) return t('guidedCreation.missing.rollLookup');
      if (choices.method === 'ROLL' && !roll) return t('guidedCreation.missing.roll');
      if (validateBaseScores(choices.method, choices.baseScores, roll?.rolls.map((r) => r.total)).includes('overBudget')) {
        return t('guidedCreation.missing.overBudget');
      }
      return t(abilityPickErrors(choices, data, false).length ? 'guidedCreation.missing.racialPicks' : 'guidedCreation.missing.scores');
    }
    case 'skills':
    case 'classChoices': {
      const left = choiceStates(choices, data)
        .filter((s) => inSkillsStep(s) === (id === 'skills'))
        .map((s): [string, number] => [kindLabel(s.effect, t, i18n), s.count - s.picks.length]);
      // A half-feat's +1, picked under the feat.
      if (id === 'classChoices' && abilityPickErrors(choices, data, true).length) {
        left.push([t('guidedCreation.choices.kind.abilityChoice'), 1]);
      }
      return still(left);
    }
    case 'equipment':
      return t('guidedCreation.missing.equipment');
    case 'spells': {
      const model = spellModel(data, choices);
      if (!model) return '';
      return still([
        [t('guidedCreation.spells.cantrips'), model.cantripsNeeded - model.cantrips.length],
        [t(`guidedCreation.spells.${model.mode}`), model.needed - model.spells.length],
        [t('guidedCreation.spells.preparedFromBook'), model.preparedNeeded - model.prepared.length],
      ]);
    }
    case 'details':
      return t('guidedCreation.missing.name');
    default:
      return '';
  }
}
