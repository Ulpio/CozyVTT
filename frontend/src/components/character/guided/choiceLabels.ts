// ============================================
// What a choice is called: an option by its own name (Fighting style), the
// rest by their kind (Skills, Languages).
// ============================================

import type { TFunction, i18n as I18n } from 'i18next';
import type { Messages } from '@/i18n/locales/en';
import type { Effect } from '@/utils/guidedCreation/types';

type OptionId = keyof Messages['guidedCreation']['choices']['option'];

export const optionLabel = (id: string, t: TFunction, i18n: I18n): string =>
  i18n.exists(`guidedCreation.choices.option.${id}`) ? t(`guidedCreation.choices.option.${id as OptionId}`) : id;

export function kindLabel(e: Effect, t: TFunction, i18n: I18n): string {
  switch (e.type) {
    case 'option':
      return optionLabel(e.id, t, i18n);
    case 'skillChoice':
      return t(e.orTool ? 'guidedCreation.choices.kind.skillOrTool' : 'guidedCreation.choices.kind.skillChoice');
    case 'languageChoice':
    case 'toolChoice':
    case 'expertiseChoice':
    case 'featChoice':
    case 'weaponChoice':
    case 'cantripChoice':
    case 'spellChoice':
      return t(`guidedCreation.choices.kind.${e.type}`);
    default:
      return e.type;
  }
}
