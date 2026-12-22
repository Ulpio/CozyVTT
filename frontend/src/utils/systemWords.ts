/**
 * The names the Fantasy d20 and Horror d100 sheets and stat blocks keep in
 * English (skills, characteristics), in the app's language for showing. A name
 * the lists do not hold, a lore or homebrew skill, is shown as it was typed.
 */
import i18n from '@/i18n';

/** A Fantasy d20 skill's name from its English name or key ("Thievery", "thievery"). */
export function fantasyD20SkillName(english: string): string {
  const key = english.trim().toLowerCase();
  if (!/^[a-z]+$/.test(key)) return english;
  const path = `fantasyD20Words.skills.${key}`;
  return i18n.exists(path) ? i18n.t(path as never) : english;
}

const CHARACTERISTICS = ['STR', 'CON', 'SIZ', 'INT', 'POW', 'DEX', 'CHA', 'EDU'] as const;

/** A Horror d100 characteristic's three-letter mark from its key: POW, or POD in Portuguese. */
export function characteristicMark(key: string): string {
  const known = CHARACTERISTICS.find((c) => c === key);
  return known ? i18n.t(`horrorD100Words.marks.${known}`) : key;
}
