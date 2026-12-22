/**
 * The library items a character can use: what each use does, at whom, and why
 * it cannot be used now.
 *
 * The use effects of one item under one cost are one use and happen together.
 * An item is used from its slot, one of kind "other", which no slot takes, from
 * the backpack, either attuned when the library asks for it; a consumable from
 * the backpack too, and each use takes one away.
 */

import type { Item } from '../../utils/inventory';
import type { ItemEffect, LibraryItemKind } from '../../utils/itemEffects';
import { usesLeft } from './collect';
import type { ActiveEffect, LibraryEffects } from './types';

/** How far a use reaches when its effect gives no distance of its own. */
const USE_RANGE_FEET = 60;

export interface ItemUseOption {
  entryId: string;
  itemName: string;
  cost: 'action' | 'bonus' | 'reaction';
  effects: ActiveEffect[];
  consumes: boolean;
  targeting: 'self' | 'touch' | 'creature' | 'none';
  rangeFeet?: number;
  unavailable?: 'charges' | 'equip' | 'attune' | 'quantity';
}

/** What a use can do; any other action does nothing at that moment. */
const ON_USE: ItemEffect['do']['do'][] = ['heal', 'extraDamage', 'applyCondition', 'note'];

const actsOnCreature = ({ effect }: ActiveEffect): boolean => effect.do.do === 'extraDamage' || effect.do.do === 'applyCondition';

/** How far an effect reaches: the closest of the distances it asks for. */
const reachOf = ({ effect }: ActiveEffect): number => {
  const asked = effect.if.flatMap((c) => (c.is === 'targetWithin' ? [c.feet] : []));
  return asked.length > 0 ? Math.min(...asked) : USE_RANGE_FEET;
};

/**
 * Whom the use is aimed at: a creature within the longest reach of its damage
 * and conditions (the healing beside them is then the user's own), else for
 * healing the user or a creature touched, else nobody.
 */
function aimOf(effects: ActiveEffect[]): Pick<ItemUseOption, 'targeting' | 'rangeFeet'> {
  const aimed = effects.filter(actsOnCreature);
  if (aimed.length > 0) return { targeting: 'creature', rangeFeet: Math.max(...aimed.map(reachOf)) };
  return { targeting: effects.some(({ effect }) => effect.do.do === 'heal') ? 'touch' : 'none' };
}

function whyNot(entry: Item, item: LibraryEffects & { kind: LibraryItemKind }, consumes: boolean, anyLeft: boolean): ItemUseOption['unavailable'] {
  if (consumes) {
    if ((entry.quantity ?? 1) < 1) return 'quantity';
  } else {
    if (entry.slot === undefined && item.kind !== 'other') return 'equip';
    if (item.requiresAttunement && entry.attuned !== true) return 'attune';
  }
  return anyLeft ? undefined : 'charges';
}

/** `library` holds the campaign's items by id; an entry whose item is not there has no use. */
export function itemUseOptions(inventory: Item[], library: Map<string, LibraryEffects & { kind: LibraryItemKind }>): ItemUseOption[] {
  const out: ItemUseOption[] = [];
  for (const entry of inventory) {
    const item = entry?.campaignItemId === undefined ? undefined : library.get(entry.campaignItemId);
    if (!item || entry.id === undefined) continue;
    const consumes = item.kind === 'consumable';
    const byCost = new Map<ItemUseOption['cost'], ActiveEffect[]>();
    for (const effect of item.effects) {
      if (effect.when.on !== 'use' || !ON_USE.includes(effect.do.do)) continue;
      // The charges of a consumable go with the one used up: the next of the stack has its own.
      const left = consumes && effect.limit.kind === 'charges' ? null : usesLeft(effect.limit, entry.effectUses?.[effect.id] ?? 0);
      const active = { source: { itemId: entry.id, itemName: item.name, effectId: effect.id }, effect, usesLeft: left };
      byCost.set(effect.when.cost, [...(byCost.get(effect.when.cost) ?? []), active]);
    }
    for (const [cost, effects] of byCost) {
      const able = effects.filter((a) => a.usesLeft !== 0);
      const unavailable = whyNot(entry, item, consumes, able.length > 0);
      out.push({
        entryId: entry.id, itemName: item.name, cost, effects, consumes,
        ...aimOf(able.length > 0 ? able : effects),
        ...(unavailable ? { unavailable } : {}),
      });
    }
  }
  return out;
}
