/**
 * The words a Fantasy d20 sheet stores in English ("wisdom", "trained",
 * "melee"), as the app's language shows them. Only what is shown changes: the
 * sheet keeps the stored word. One with no translation, such as a kind of
 * weapon a player's import brought along, is shown as it is stored.
 */

import i18n from '@/i18n';
import { formatFantasyD20Bulk } from '@/utils/rules/fantasyD20';
import { feetToMetresLabel } from '@/utils/turnEconomy';
import { abilityMark, abilityName } from '@/utils/rollText';
import { fantasyD20SkillName } from '@/utils/systemWords';

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function word(path: string, stored: string | undefined): string {
  if (!stored) return '';
  const key = `${path}.${stored}`;
  return /^[a-zA-Z]+$/.test(stored) && i18n.exists(key) ? i18n.t(key as never) : capital(stored);
}

/**
 * A stored word where the sheet's own style capitalises it: in English as it
 * is stored, "will", and in another language that language's word.
 */
export const asStored = (stored: string, shown: string) => (i18n.language.startsWith('en') ? stored : shown);

/** An attribute's name: "Wisdom". A sheet that stores the short key ("wis") shows its mark. */
export function attributeWord(key: string | undefined): string {
  if (!key) return '';
  return key.length === 3 && !i18n.language.startsWith('en') ? abilityMark(key) : abilityName(capital(key));
}

/** An attribute's three-letter mark: "WIS". */
export const attributeMark = (key: string) => abilityMark(key.slice(0, 3));

/** A saving throw's name: "Fortitude". */
export const saveWord = (key: string) => word('fantasyD20Words.saves', key);

/** A proficiency rank: "Trained". */
export const rankWord = (key: string) => word('d20Sheet.ranks', key);

/** A kind of weapon or armor a character is trained in, in lower case: "martial". */
export const kindWord = (key: string) => (i18n.exists(`d20Sheet.kinds.${key}`) ? i18n.t(`d20Sheet.kinds.${key}` as never) : key);

/** How a caster casts, or the tradition it draws on: "Prepared", "Arcane". */
export const castingWord = (key: string | undefined) => word('d20Sheet.casting', key);

/** Whether a strike is made up close or from afar: "Melee". */
export const strikeTypeWord = (key: string | undefined) => word('d20Sheet.strikeType', key);

/** A skill's name as the sheet shows it: "sleightOfHand" as "Sleight Of Hand". */
export function skillLabel(key: string): string {
  if (key.toLowerCase() === 'perception') return i18n.t('d20Sheet.perception');
  return fantasyD20SkillName(capital(key).replace(/([A-Z])/g, ' $1').trim());
}

/** A distance the sheet holds in feet: "30 ft.", or in metres in Portuguese. */
export const sheetFeet = (feet: number) => i18n.t('d20Sheet.feet', { feet, metres: feetToMetresLabel(feet) });

/** Bulk as the sheet writes it, with its "and" in the app's language: "5 and 2 L". */
export const bulkText = (carried: Parameters<typeof formatFantasyD20Bulk>[0]) =>
  formatFantasyD20Bulk(carried).replace(' and ', ` ${i18n.t('d20Sheet.bulkAnd')} `);
