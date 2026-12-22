/**
 * The names of the server's Basic Flexible sheet, in the app's language.
 *
 * The server stores that sheet's section and stat names in English
 * (backend .../character-templates/flexible-templates.ts). Only what is shown
 * changes here: the stored name stays as it is until someone types another.
 */

import type { ParseKeys } from 'i18next';
import i18n from '@/i18n';
import type { FlexibleSection } from '@/types/flexible-character-sheet';

const SECTION_KEYS = new Map<string, { type: FlexibleSection['type']; key: ParseKeys }>([
  ['Attributes', { type: 'stats', key: 'flexTemplates.attributes' }],
  ['Skills', { type: 'stats', key: 'flexTemplates.skills' }],
  ['Inventory', { type: 'list', key: 'flexTemplates.inventory' }],
  ['Background', { type: 'text', key: 'flexTemplates.background' }],
]);

const STAT_KEYS = new Map<string, ParseKeys>([
  ['Strength', 'guidedCreation.ability.str'],
  ['Dexterity', 'guidedCreation.ability.dex'],
  ['Constitution', 'guidedCreation.ability.con'],
  ['Intelligence', 'guidedCreation.ability.int'],
  ['Wisdom', 'guidedCreation.ability.wis'],
  ['Charisma', 'guidedCreation.ability.cha'],
]);

/** A section's title as shown; any title but the server's own is shown as stored. */
export function shownSectionTitle(section: Pick<FlexibleSection, 'title' | 'type'>): string {
  const stock = SECTION_KEYS.get(section.title);
  return stock && stock.type === section.type ? i18n.t(stock.key) : section.title;
}

/** A stat's name as shown; any name but the server's own is shown as stored. */
export function shownStatName(name: string): string {
  const key = STAT_KEYS.get(name);
  return key ? i18n.t(key) : name;
}
