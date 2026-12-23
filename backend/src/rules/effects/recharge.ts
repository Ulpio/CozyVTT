/**
 * The uses of library items' effects that a rest gives back. It reads every
 * entry of the inventory, worn or not: a wand in the backpack recharges too.
 */

import { ITEM_CHARGES, sharesCharges, usesKey, type EffectLimit } from '../../utils/itemEffects';
import { effectKey, type InventoryEntry } from './collect';
import type { LibraryEffects } from './types';

/** How many uses the effect holds, when a rest of `kind` gives them back; null when it does not. */
function rechargedMax(limit: EffectLimit, kind: 'short' | 'long'): number | null {
  if (limit.kind !== 'charges' && limit.kind !== 'oncePerRest') return null;
  const recovers = limit.kind === 'charges' ? limit.recharge : limit.rest;
  if (recovers === 'none' || (recovers === 'long' && kind === 'short')) return null;
  return limit.kind === 'charges' ? limit.max : 1;
}

/** How many uses each count of the inventory's library items holds, by effectKey; an item not in `library` tells nothing. */
export function usesHeld(inventory: InventoryEntry[], library: Map<string, LibraryEffects>): Record<string, number> {
  const held: Record<string, number> = {};
  for (const { id, campaignItemId } of inventory) {
    const item = campaignItemId === undefined ? undefined : library.get(campaignItemId);
    if (!item || id === undefined) continue;
    for (const effect of item.effects) {
      const { limit } = effect;
      if (limit.kind !== 'charges' && limit.kind !== 'oncePerRest') continue;
      held[effectKey({ itemId: id, itemName: item.name, effectId: usesKey(effect) })] = limit.kind === 'charges' ? limit.max : 1;
    }
  }
  return held;
}

/**
 * The inventory after a rest, the names of the items that got uses back (each
 * once) and how many uses each count given back holds, by effectKey.
 * `library` holds the campaign's items by id; an entry whose item is not
 * there, and an effect the item no longer has, keep their counts; that of the
 * item's own charges goes, unnamed, once no effect shares them: effects that
 * share them again would find it spent. `changed` tells whether any count did.
 */
export function rechargeItems(
  inventory: InventoryEntry[],
  library: Map<string, LibraryEffects>,
  kind: 'short' | 'long',
): { inventory: InventoryEntry[]; names: string[]; usesMax: Record<string, number>; changed: boolean } {
  const names = new Set<string>();
  const usesMax: Record<string, number> = {};
  let changed = false;
  const next = inventory.map((entry) => {
    const item = entry?.campaignItemId === undefined ? undefined : library.get(entry.campaignItemId);
    if (!item || entry.id === undefined || !entry.effectUses) return entry;
    const { effectUses, ...rest } = entry;
    const left = { ...effectUses };
    if (ITEM_CHARGES in left && !item.effects.some((e) => sharesCharges(e.limit))) {
      delete left[ITEM_CHARGES];
      changed = true;
    }
    for (const effect of item.effects) {
      const max = rechargedMax(effect.limit, kind);
      const key = usesKey(effect);
      if (max === null || !(left[key] > 0)) continue;
      delete left[key];
      changed = true;
      names.add(item.name);
      usesMax[effectKey({ itemId: entry.id, itemName: item.name, effectId: key })] = max;
    }
    return { ...rest, ...(Object.keys(left).length > 0 ? { effectUses: left } : {}) };
  });
  return { inventory: next, names: [...names], usesMax, changed };
}
