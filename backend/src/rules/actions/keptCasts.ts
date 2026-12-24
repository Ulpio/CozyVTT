/**
 * The spells in force on a 5e sheet when someone other than the GM saves it.
 * The table's casts write them, so the save keeps those stored: sent as they
 * like, they would be a spell cast again for no slot, or an armour class from
 * nobody's spell.
 */

type Sheet = Record<string, unknown>;
interface Held { name?: unknown; compendiumRef?: { bookId?: unknown; slug?: unknown } }

const sameSpell = (a: Held, b: Held): boolean =>
  a.name === b.name && a.compendiumRef?.bookId === b.compendiumRef?.bookId && a.compendiumRef?.slug === b.compendiumRef?.slug;

/**
 * The sheet sent with the casts `stored` holds, or with none for a new
 * character. The concentration stays the player's to drop or type: the one
 * stored is kept whole when it is sent again, and any other is of no cast.
 */
export function keepCasts(sheet: unknown, stored: unknown): unknown {
  if (!sheet || typeof sheet !== 'object') return sheet;
  const { activeSpells: _spells, spellEffects: _effects, ...out } = sheet as Sheet;
  const had = (stored && typeof stored === 'object' ? stored : {}) as Sheet;
  for (const key of ['activeSpells', 'spellEffects']) if (had[key] !== undefined) out[key] = had[key];
  const on = out.concentratingOn as (Held & Sheet) | null | undefined;
  if (on && typeof on === 'object') {
    const before = had.concentratingOn as Held | null | undefined;
    const { castId: _cast, endsRound: _round, ...typed } = on;
    out.concentratingOn = before && sameSpell(on, before) ? before : typed;
  }
  return out;
}
