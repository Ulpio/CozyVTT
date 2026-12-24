/**
 * A D&D 5e character at 0 hit points that regains any starts its death saves
 * over. Every path that changes a sheet's hit points asks here.
 */

const CLEARED = { successes: 0, failures: 0 };

/** The sheet with its death saves cleared when its hit points went from 0 (`before`) to more (`after`); else as it is. */
export function deathSavesOver<T>(gameSystem: string | null, sheet: T, before: number, after: number): T {
  if (gameSystem !== 'FIFTH_EDITION' || before > 0 || after <= 0) return sheet;
  return (sheet as { deathSaves?: unknown } | null)?.deathSaves ? { ...sheet, deathSaves: { ...CLEARED } } : sheet;
}
