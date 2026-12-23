/**
 * Ready-made items the GM can copy into the campaign's library, each showing a
 * pattern of the effect editor. The list is data/exampleItems.json, which the
 * backend's exampleItems.e2e.test.ts reads as well, to play each one through
 * the rules. Names and descriptions are the app's own (`items.examples.text`).
 *
 * A granted spell belongs to a book, and each table has its own: the example
 * names slugs to look for in the campaign's books, and has no spell until one
 * is found.
 */

import type { TFunction } from 'i18next';
import list from '@/data/exampleItems.json';
import type { CampaignItemInput } from '@/types/campaignItems';
import type { ItemEffect, LibraryItemKind, Rarity } from './itemEffects';

type ExampleKey = 'severedThread' | 'bitterMarsh' | 'stubbornWasps' | 'lateHarvest' | 'stoneMule' | 'patientEmber' | 'shortsightedOwl' | 'quickRoot';

export interface ExampleItem {
  key: ExampleKey;
  kind: LibraryItemKind;
  rarity: Rarity;
  requiresAttunement: boolean;
  icon?: string;
  /** In pounds, as items keep it. */
  weight?: number;
  /** The spell it grants, by the slugs a book may have it under, the first preferred. */
  spellSlugs?: string[];
  effects: ItemEffect[];
}

/** A spell of one of the campaign's books. */
export interface BookSpell {
  bookId: string;
  slug: string;
  name: string;
}

export const EXAMPLE_ITEMS = list as unknown as ExampleItem[];

/** The example as an item to save, casting `spell` when it grants one; with null, that is left to be chosen. */
export function exampleInput(example: ExampleItem, t: TFunction, spell: BookSpell | null): CampaignItemInput {
  const { key, spellSlugs: _slugs, effects, ...fields } = example;
  return {
    ...fields,
    name: t(`items.examples.text.${key}.name`),
    description: t(`items.examples.text.${key}.description`),
    effects: effects.map((effect) => (effect.do.do === 'grantSpell' && spell ? { ...effect, do: { ...effect.do, spell } } : effect)),
  };
}
