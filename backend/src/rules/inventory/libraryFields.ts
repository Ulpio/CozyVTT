/**
 * What of a library entry on a 5e sheet only the server and the GM change.
 *
 * An inventory entry given from the campaign's library carries the library
 * item's id, whether it needs attunement, whether the character is attuned to
 * it, and the uses spent of its effects. Attuning goes through the server
 * (three items at most) and uses are spent by the rules, so a sheet saved by
 * anyone but the GM keeps those four as stored on each library entry, and the
 * book item it stands for, whose stack the rules add to; an entry that is not
 * a library one cannot become one, nor carry uses. How many there are is a
 * limit of use too: that save lowers it and never raises it. The GM
 * changes them on what names an item of the campaign the sheet is in, and
 * nothing of another campaign's: a stored link is thus always one that
 * campaign's own GM gave, so a character that leaves and returns keeps it.
 */

import type { Item } from '../../utils/inventory';

export const MAX_ATTUNED = 3;

const LIBRARY_FIELDS = ['campaignItemId', 'requiresAttunement', 'attuned', 'effectUses', 'compendiumRef'] as const;

function storedEntries(stored: unknown): Map<string, Item> {
  const inventory = (stored as { inventory?: unknown } | null)?.inventory;
  const byId = new Map<string, Item>();
  if (!Array.isArray(inventory)) return byId;
  for (const entry of inventory as Item[]) {
    if (typeof entry?.id === 'string' && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return byId;
}

/**
 * The inventory `sent` by someone other than the GM, with the library fields
 * of each library entry taken from the stored sheet's entry of the same id
 * (only the first entry sent under an id is that entry). An entry that names an
 * item it may not is a plain one, attuned to nothing.
 * For the GM, `own` has the ids of the items the sheet names of its campaign's
 * own library: every entry stays as sent but those that name another.
 */
export function keepLibraryFields(sent: Item[] | undefined, stored: unknown, own?: ReadonlySet<string>): Item[] | undefined {
  if (!Array.isArray(sent)) return sent;
  const before = storedEntries(stored);
  const used = new Set<string>();
  return sent.map((entry) => {
    const id = typeof entry?.id === 'string' ? entry.id : undefined;
    const was = id !== undefined && !used.has(id) ? before.get(id) : undefined;
    if (id !== undefined) used.add(id);
    if (own && (typeof entry?.campaignItemId !== 'string' || own.has(entry.campaignItemId))) return entry;
    const out: Item = { ...entry };
    if (was && typeof was.campaignItemId === 'string') {
      for (const field of LIBRARY_FIELDS) {
        if (was[field] === undefined) delete out[field];
        else (out as unknown as Record<string, unknown>)[field] = was[field];
      }
      // An absent quantity is one.
      const most = was.quantity ?? 1;
      if ((out.quantity ?? 1) > most) out.quantity = most;
    } else {
      if (out.campaignItemId !== undefined) delete out.attuned;
      delete out.campaignItemId;
      delete out.effectUses;
    }
    return out;
  });
}

/**
 * The inventory with the attunement ended on every copy of the library items
 * in `freed`, which no longer need it. Left on, a copy would take a fourth
 * place as soon as its item asked for attunement again.
 */
export function endFreedAttunements(inventory: Item[] | undefined, freed: ReadonlySet<string>): Item[] | undefined {
  if (!Array.isArray(inventory)) return inventory;
  return inventory.map((i) => (i?.attuned === true && freed.has(i.campaignItemId ?? '') ? { ...i, attuned: false } : i));
}

/** Whether the inventory has the character attuned to more items than the rules allow. */
export function tooManyAttuned(inventory: Item[] | undefined): boolean {
  if (!Array.isArray(inventory)) return false;
  return inventory.filter((i) => i?.attuned === true).length > MAX_ATTUNED;
}
