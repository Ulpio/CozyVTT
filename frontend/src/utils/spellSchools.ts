/** The eight schools of magic, as an item effect stores them, by the order of their Portuguese names. */
export const SPELL_SCHOOLS = ['abjuration', 'divination', 'conjuration', 'enchantment', 'evocation', 'illusion', 'necromancy', 'transmutation'] as const;
export type SpellSchool = (typeof SPELL_SCHOOLS)[number];

/** What the rules engine takes for each besides its key (SCHOOL_WORDS, backend/src/rules/effects/conditions.ts). */
const WORDS: Record<string, SpellSchool> = {
  abjuracao: 'abjuration', adivinhacao: 'divination', conjuracao: 'conjuration', encantamento: 'enchantment',
  evocacao: 'evocation', ilusao: 'illusion', necromancia: 'necromancy', transmutacao: 'transmutation',
};

/** The school a word names, in either language and without case or accents; null for one there is not. */
export function spellSchool(text: string): SpellSchool | null {
  const word = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  return SPELL_SCHOOLS.find((s) => s === word) ?? WORDS[word] ?? null;
}
