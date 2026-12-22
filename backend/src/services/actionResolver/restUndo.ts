/**
 * Taking back what a rest gave, without what was spent since: each count
 * goes back by the amount the rest moved it, within its bounds. A count is
 * left alone when the rest did not move it.
 */

import type { Sheet } from './common';

/** The parts of a sheet a rest moves by an amount, before it or after it. */
export type RestParts = Partial<Pick<Sheet, 'featureUses' | 'hitDice' | 'activeStates'>> & {
  spellcasting?: { slots?: Record<string, { total: number; expended: number }> };
};

type Counts = Record<string, number>;
const count = (n: unknown): number => (typeof n === 'number' ? n : 0);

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

/** Takes back the slots, uses, hit dice and states a rest changed on a sheet; returns whether any had changed since. */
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
    if (given <= 0 || !now) return;
    if (count(now.remaining) !== left) changed = true;
    sheet.hitDice![i] = { ...now, remaining: Math.max(0, count(now.remaining) - given) };
  });

  const ended = (before.activeStates ?? []).filter((id) => !after.activeStates?.includes(id));
  if (ended.length > 0) {
    const running = sheet.activeStates ?? [];
    if (running.length !== (after.activeStates ?? []).length) changed = true;
    sheet.activeStates = [...new Set([...running, ...ended])];
  }
  return changed;
}
