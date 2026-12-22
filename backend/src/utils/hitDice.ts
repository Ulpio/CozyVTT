/**
 * A sheet's hit dice pools as the server spends them: the die of one and how
 * many it holds. The sheet reads them the same way (frontend/src/utils/hitDice.ts).
 */

import { parseDiceExpression, rollDice, type RollResult } from './dice-parser';
import type { Rng } from '../rules/actions/types';

export interface HitDicePool {
  die?: unknown;
  maximum?: unknown;
  /** The older field, count and die in one ("3d10"). */
  total?: unknown;
  remaining?: unknown;
}

/** How many dice a pool holds at full: its `maximum`, else the count in a legacy `total` such as "3d10". */
export function poolMaximum(pool: HitDicePool): number | null {
  if (typeof pool.maximum === 'number') return pool.maximum;
  const match = typeof pool.total === 'string' ? /^\s*(\d+)/.exec(pool.total) : null;
  return match ? Number(match[1]) : null;
}

/** The die one hit die of the pool rolls, or null when the sheet does not say. */
function dieOf(pool: HitDicePool): string | null {
  const written = typeof pool.die === 'string' ? pool.die.trim().replace(/\+$/, '').trimEnd() : '';
  if (written) return written;
  const size = typeof pool.total === 'string' ? /^(?:\d+\s*)?d\s*(\d+)$/i.exec(pool.total.trim()) : null;
  return size && Number(size[1]) > 0 ? `1d${Number(size[1])}` : null;
}

/** One hit die spent: the die plus the Constitution modifier, 0 at least; null when the die cannot be read. */
export function rollHitDie(pool: HitDicePool, con: number, rng?: Rng): { healed: number; text: string; roll: RollResult } | null {
  const die = dieOf(pool);
  if (!die) return null;
  try {
    // The die on its own too: one that ends in a sign would roll with Constitution after it, and not as a sum.
    parseDiceExpression(die);
    const expression = `${die}${con < 0 ? '-' : '+'}${Math.abs(con)}`;
    const roll = rollDice(expression, rng);
    const healed = Math.max(0, roll.total);
    return { healed, text: `${expression}: ${healed}`, roll };
  } catch {
    return null;
  }
}
