/**
 * The library items a character can use: what each use does, at whom, and why
 * it cannot be used now; and the spells its items let it cast.
 *
 * The use effects of one item under one cost are one use and happen together.
 * An item is used from its slot, one of kind "other", which no slot takes, from
 * the backpack, either attuned when the library asks for it; a consumable from
 * the backpack too, and each use takes one away. A spell is cast from an item
 * under the same rules, each granted spell on its own.
 */

import type { Item } from '../../utils/inventory';
import type { EffectAction, ItemEffect, LibraryItemKind } from '../../utils/itemEffects';
import { asksOfTarget } from './aboutTarget';
import { usesLeft } from './collect';
import { conditionsHold } from './conditions';
import type { ActiveEffect, CreatureFacts, LibraryEffects } from './types';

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

export interface ItemSpellOption {
  entryId: string;
  itemName: string;
  effect: ActiveEffect;
  grant: Extract<EffectAction, { do: 'grantSpell' }>;
  consumes: boolean;
  /** How many of the effect's uses one cast takes; 0 when nothing counts them. */
  spends: number;
  /** `conditions`: what the effect asks of its wearer, or of the spell, does not hold. */
  unavailable?: ItemUseOption['unavailable'] | 'conditions';
}

type KnownItem = LibraryEffects & { kind: LibraryItemKind };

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

function whyNot(entry: Item, item: KnownItem, consumes: boolean, anyLeft: boolean): ItemUseOption['unavailable'] {
  if (consumes) {
    if ((entry.quantity ?? 1) < 1) return 'quantity';
  } else {
    if (entry.slot === undefined && item.kind !== 'other') return 'equip';
    if (item.requiresAttunement && entry.attuned !== true) return 'attune';
  }
  return anyLeft ? undefined : 'charges';
}

/** The library items an inventory carries; an entry whose item is not in `library` has no use. */
const carried = (inventory: Item[], library: Map<string, KnownItem>) => inventory.flatMap((entry) => {
  const item = entry?.campaignItemId === undefined ? undefined : library.get(entry.campaignItemId);
  return item && entry.id !== undefined ? [{ entry, entryId: entry.id, item, consumes: item.kind === 'consumable' }] : [];
});

/** An effect of an entry with its uses left. The charges of a consumable go with the one used up: the next of the stack has its own. */
const activeOf = (effect: ItemEffect, { entry, entryId, item, consumes }: ReturnType<typeof carried>[number]): ActiveEffect => ({
  source: { itemId: entryId, itemName: item.name, effectId: effect.id },
  effect,
  usesLeft: consumes && effect.limit.kind === 'charges' ? null : usesLeft(effect.limit, entry.effectUses?.[effect.id] ?? 0),
});

/** `library` holds the campaign's items by id. */
export function itemUseOptions(inventory: Item[], library: Map<string, KnownItem>): ItemUseOption[] {
  const out: ItemUseOption[] = [];
  for (const from of carried(inventory, library)) {
    const { entry, entryId, item, consumes } = from;
    const byCost = new Map<ItemUseOption['cost'], ActiveEffect[]>();
    for (const effect of item.effects) {
      if (effect.when.on !== 'use' || !ON_USE.includes(effect.do.do)) continue;
      byCost.set(effect.when.cost, [...(byCost.get(effect.when.cost) ?? []), activeOf(effect, from)]);
    }
    for (const [cost, effects] of byCost) {
      const able = effects.filter((a) => a.usesLeft !== 0);
      const unavailable = whyNot(entry, item, consumes, able.length > 0);
      out.push({
        entryId, itemName: item.name, cost, effects, consumes,
        ...aimOf(able.length > 0 ? able : effects),
        ...(unavailable ? { unavailable } : {}),
      });
    }
  }
  return out;
}

/** The spells the items carried let their wearer cast, one option each, at any moment the effect names. */
export function itemSpellOptions(inventory: Item[], library: Map<string, KnownItem>): ItemSpellOption[] {
  return carried(inventory, library).flatMap((from) => from.item.effects.flatMap((effect): ItemSpellOption[] => {
    if (effect.do.do !== 'grantSpell') return [];
    const { entry, entryId, item, consumes } = from;
    const active = activeOf(effect, from);
    const spends = active.usesLeft === null ? 0 : effect.limit.kind === 'charges' ? effect.do.chargeCost : 1;
    const unavailable = whyNot(entry, item, consumes, (active.usesLeft ?? 0) >= spends);
    return [{ entryId, itemName: item.name, effect: active, grant: effect.do, consumes, spends, ...(unavailable ? { unavailable } : {}) }];
  }));
}

/**
 * Whether what a granted spell asks of its wearer and of the spell holds. What
 * it asks of a target or of the roll waits for one, and is left out of a spell
 * that has none.
 */
export function mayCast({ effect }: ActiveEffect, self: CreatureFacts, damageTypes: string[]): boolean {
  return conditionsHold(effect.if.filter((c) => !asksOfTarget(c) && c.is !== 'rollMode'), { self, damageTypes });
}
