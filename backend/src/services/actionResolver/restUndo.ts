/**
 * Taking back what a rest gave, without what was spent since: each count
 * goes back by the amount the rest moved it, within its bounds. A count is
 * left alone when the rest did not move it.
 */

import { effectKey } from '../../rules/effects/collect';
import { poolMaximum } from '../../utils/hitDice';
import type { Sheet } from './common';

/** The parts of a sheet a rest moves by an amount, before it or after it. */
export type RestParts = Partial<Pick<Sheet, 'featureUses' | 'hitDice' | 'activeStates' | 'activeSpells' | 'deathSaves'>> & {
  spellcasting?: { slots?: Record<string, { total: number; expended: number }> };
  /** Uses spent of library items' effects, by inventory entry and effect. */
  itemUses?: Record<string, Counts>;
};

type Counts = Record<string, number>;
const count = (n: unknown): number => (typeof n === 'number' ? n : 0);

/** The uses spent of the library items' effects on a sheet, by inventory entry and effect. */
export function spentItemUses(sheet: Sheet): Record<string, Counts> {
  const uses: Record<string, Counts> = {};
  for (const entry of Array.isArray(sheet.inventory) ? sheet.inventory : []) {
    if (entry?.id && entry.campaignItemId && entry.effectUses && Object.keys(entry.effectUses).length > 0) uses[entry.id] = { ...entry.effectUses };
  }
  return uses;
}

/**
 * Puts back on `now` the spent counts a rest cleared (`before` less `after`),
 * up to `limit`. Returns the new counts and whether any had changed since.
 */
export function spendAgain(now: Counts, before: Counts, after: Counts, limit: (key: string) => number): { counts: Counts; changed: boolean } {
  const counts = { ...now };
  let changed = false;
  for (const key of Object.keys(before)) {
    const given = count(before[key]) - count(after[key]);
    if (given <= 0) continue;
    if (count(now[key]) !== count(after[key])) changed = true;
    counts[key] = Math.max(count(now[key]), Math.min(limit(key), count(now[key]) + given));
  }
  return { counts, changed };
}

/**
 * Spends again the item uses a rest gave back, entry by entry, so that the
 * rest of the inventory stays as it is now. An entry that has left it is
 * passed over. Returns whether any had changed since.
 */
function takeBackItemUses(sheet: Sheet, before: Record<string, Counts>, after: Record<string, Counts>, usesMax: Counts): boolean {
  let changed = false;
  for (const [itemId, was] of Object.entries(before)) {
    const left = after[itemId] ?? {};
    if (!Object.keys(was).some((effectId) => count(was[effectId]) > count(left[effectId]))) continue;
    const entry = sheet.inventory?.find((i) => i?.id === itemId);
    if (!entry) {
      changed = true;
      continue;
    }
    const back = spendAgain(entry.effectUses ?? {}, was, left, (effectId) => usesMax[effectKey({ itemId, itemName: '', effectId })] ?? Infinity);
    if (back.changed) changed = true;
    sheet.inventory = sheet.inventory!.map((i) => (i === entry ? { ...i, effectUses: back.counts } : i));
  }
  return changed;
}

/** What one rest did to a sheet, as its card records it. */
export interface RestedSheet {
  characterId: string;
  before: RestParts;
  after?: RestParts;
}

/** Reads what was spent of one thing off the parts of a sheet a rest kept: its counts, by key. */
export type SpentCounts = (parts: RestParts) => Counts | undefined;

/**
 * Takes `amount` that a character spent and is being undone off the first of
 * the later `rests` that gave it back, which would spend it again if it were
 * undone too. Returns how much of it no rest gave back: what is still spent.
 */
export function forgetSpent(rests: RestedSheet[][], characterId: string, counts: SpentCounts, key: string, amount: number): number {
  let owed = amount;
  for (const sheets of rests) {
    const rested = sheets.find((s) => s.characterId === characterId);
    const before = rested?.after && counts(rested.before);
    if (!before) continue;
    const given = count(before[key]) - count(counts(rested!.after!)?.[key]);
    const taken = Math.min(owed, Math.max(0, given));
    if (taken > 0) before[key] = count(before[key]) - taken;
    owed -= taken;
  }
  return owed;
}

/** Takes back the slots, uses, hit dice, states and item uses a rest changed on a sheet; returns whether any had changed since. */
export function takeBackRest(sheet: Sheet, before: RestParts, after: RestParts, usesMax: Counts = {}): boolean {
  let changed = false;

  const slots = sheet.spellcasting?.slots as NonNullable<RestParts['spellcasting']>['slots'];
  if (before.spellcasting?.slots && slots) {
    const expended = (all: typeof slots = {}) => Object.fromEntries(Object.entries(all).map(([level, slot]) => [level, count(slot?.expended)]));
    const back = spendAgain(expended(slots), expended(before.spellcasting.slots), expended(after.spellcasting?.slots), (level) => count(slots[level]?.total));
    if (back.changed) changed = true;
    for (const [level, slot] of Object.entries(slots)) if (slot) slots[level] = { ...slot, expended: back.counts[level] };
  }

  if (before.featureUses) {
    const back = spendAgain(sheet.featureUses ?? {}, before.featureUses, after.featureUses ?? {}, (key) => usesMax[key] ?? Infinity);
    if (back.changed) changed = true;
    sheet.featureUses = back.counts;
  }

  (before.hitDice ?? []).forEach((pool, i) => {
    const left = count(after.hitDice?.[i]?.remaining);
    const given = left - count(pool.remaining);
    const now = sheet.hitDice?.[i];
    if (given === 0 || !now) return;
    if (count(now.remaining) !== left) changed = true;
    // Below 0 it was spent in the rest, and comes back up to what the pool holds.
    const most = given < 0 ? Math.max(count(now.remaining), poolMaximum(now) ?? Infinity) : Infinity;
    sheet.hitDice![i] = { ...now, remaining: Math.min(most, Math.max(0, count(now.remaining) - given)) };
  });

  const ended = (before.activeStates ?? []).filter((id) => !after.activeStates?.includes(id));
  if (ended.length > 0) {
    const running = sheet.activeStates ?? [];
    if (running.length !== (after.activeStates ?? []).length) changed = true;
    sheet.activeStates = [...new Set([...running, ...ended])];
  }

  const over = (before.activeSpells ?? []).filter((s) => !after.activeSpells?.some((a) => a.id === s.id));
  if (over.length > 0) {
    // One cast again since stays, in place of the one the rest ended.
    const running = sheet.activeSpells ?? [];
    sheet.activeSpells = [...running, ...over.filter((s) => !running.some((r) => r.id === s.id || (r.actionId === s.actionId && r.onto === s.onto)))];
  }

  if (before.itemUses && takeBackItemUses(sheet, before.itemUses, after.itemUses ?? {}, usesMax)) changed = true;
  return changed;
}
