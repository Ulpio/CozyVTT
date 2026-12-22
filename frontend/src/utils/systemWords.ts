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

/** The name of the roll a Horror d100 characteristic gives ("Luck" for POW). */
export function characteristicRollName(key: string): string {
  const path = `horrorD100Words.rolls.${key}`;
  return i18n.exists(path) ? i18n.t(path as never) : key;
}

/** A Horror d100 skill's name from the key the sheet stores it under ("fastTalk"). */
export function horrorD100SkillLabel(key: string): string {
  const path = `horrorD100Words.skills.${key}`;
  return i18n.exists(path) ? i18n.t(path as never) : key;
}

const camel = (words: string) => words.trim().toLowerCase().replace(/\s+(\S)/g, (_, letter: string) => letter.toUpperCase());

/** A specialty the open d100 rules name ("Machine Gun"); one the player typed is shown as typed. */
export function horrorD100SpecialtyLabel(specialty: string): string {
  const path = `horrorD100Words.specialties.${camel(specialty)}`;
  return /^[a-z ]+$/i.test(specialty) && i18n.exists(path) ? i18n.t(path as never) : specialty;
}

/**
 * A skill as a weapon names it, in the rules' English ("Brawl", "Firearm
 * (Handgun)"), for showing. The stored name stays English, since the sheet
 * finds the skill's rating by it; a name that is no such skill is shown as typed.
 */
export function horrorD100SkillText(name: string): string {
  const parts = /^(.+?)\s*\((.+)\)$/.exec(name.trim());
  const group = camel(parts ? parts[1] : name);
  if (!/^[a-z]+$/i.test(group)) return name;
  if (group === 'language' && parts?.[2].trim().toLowerCase() === 'own') return horrorD100SkillLabel('languageOwn');
  if (!i18n.exists(`horrorD100Words.skills.${group}`)) return parts ? name : horrorD100SpecialtyLabel(name);
  return parts ? `${horrorD100SkillLabel(group)} (${horrorD100SpecialtyLabel(parts[2])})` : horrorD100SkillLabel(group);
}

/** The damage modifier as the sheet shows it: "+1D4", or the word for none. */
export function horrorD100ModifierText(modifier: string): string {
  return modifier === 'None' ? i18n.t('horrorD100Words.noModifier') : modifier;
}
