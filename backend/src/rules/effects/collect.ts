/**
 * The item effects in force for a character: those of the library items in a
 * slot, attuned when the library asks for it now, with the uses each has left.
 */

import { usesKey, type EffectLimit, type ItemEffect } from '../../utils/itemEffects';
import type { Item } from '../../utils/inventory';
import type { ActiveEffect, EffectSource, LibraryEffects } from './types';

/** An inventory entry as the sheet stores it. */
export type InventoryEntry = Item;

/** How many uses a limit leaves after `spent`; null when nothing counts them. */
function usesLeft(limit: EffectLimit, spent: number): number | null {
  switch (limit.kind) {
    case 'charges':
      return Math.max(0, limit.max - spent);
    case 'oncePerRest':
      return Math.max(0, 1 - spent);
    case 'always':
    case 'oncePerTurn':
      return null;
  }
}

/** How many uses an effect has left, by what its inventory entry has spent. */
export const effectUsesLeft = (effect: ItemEffect, spent: Record<string, number> | undefined): number | null => usesLeft(effect.limit, spent?.[usesKey(effect)] ?? 0);

/** `library` holds the campaign's items by id; an entry whose item is not there has no effect. */
export function collectEffects(inventory: InventoryEntry[] | undefined, library: Map<string, LibraryEffects>): ActiveEffect[] {
  const out: ActiveEffect[] = [];
  for (const entry of inventory ?? []) {
    // Every stored entry has an id; one without could not be told from another.
    if (entry.id === undefined || entry.slot === undefined || entry.campaignItemId === undefined) continue;
    const item = library.get(entry.campaignItemId);
    if (!item || (item.requiresAttunement && entry.attuned !== true)) continue;
    for (const effect of item.effects) {
      out.push({
        source: { itemId: entry.id, itemName: item.name, effectId: effect.id },
        effect,
        usesLeft: effectUsesLeft(effect, entry.effectUses),
      });
    }
  }
  return out;
}

/** The name a request chooses an effect by, and a once-per-turn mark is kept under. */
export function effectKey(s: EffectSource): string {
  return `item:${s.itemId}:${s.effectId}`;
}
