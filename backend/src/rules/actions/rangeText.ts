import type { ParsedRange } from './types';

/** Metres to feet at 1.5 m per 5 ft, rounded to the nearest 5. */
export function metresToFeet(m: number): number {
  return Math.round(((m / 1.5) * 5) / 5) * 5;
}

/**
 * Reads a Portuguese range line ("Pessoal", "Toque", "36 metros", "24/96 m",
 * "alcance 3 m") into feet. Text it does not understand gives null.
 */
export function parseRangeText(text: string): ParsedRange | null {
  const t = text.trim().toLowerCase();
  // "Pessoal (cone de 4,5 metros)" is still on the caster.
  if (t === 'pessoal' || /^pessoal\s*\(/.test(t)) return { kind: 'self' };
  if (t === 'toque') return { kind: 'touch' };
  const m = t.match(/^(?:alcance|dist[âa]ncia)?\s*(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?\s*(?:m|metros?)$/);
  if (!m) return null;
  const num = (s: string) => parseFloat(s.replace(',', '.'));
  const normal = metresToFeet(num(m[1]));
  return m[2] ? { kind: 'feet', normal, long: metresToFeet(num(m[2])) } : { kind: 'feet', normal };
}

/**
 * The distance a range on the caster gives in brackets ("Pessoal (3 metros)",
 * "Pessoal (raio de 4,5 metros)"), in feet; undefined when it gives none.
 */
export function selfRangeFeet(text: string): number | undefined {
  const m = text.trim().toLowerCase().match(/^pessoal\s*\([^)]*?(\d+(?:[.,]\d+)?)\s*(?:m|metros?)\b[^)]*\)/);
  return m ? metresToFeet(parseFloat(m[1].replace(',', '.'))) : undefined;
}

const metres = (text: string) => metresToFeet(parseFloat(text.replace(',', '.')));

/**
 * The distance a spell's text gives between the caster and the creature it
 * reaches ("uma criatura a até 9 metros de você"), in feet. Distances that are
 * not a creature's (how far a light shines) are not read.
 */
export function textRangeFeet(text: string): number | undefined {
  const m = text.match(/criaturas?\b[^.;]{0,40}?\ba até (?:de )?(\d+(?:[.,]\d+)?) metros? de você/i);
  return m ? metres(m[1]) : undefined;
}

/**
 * The most a spell's text lets its targets stand from each other ("estejam a
 * 1,5 metro uma da outra", "estar a 9 metros entre si"), in feet.
 */
export function targetsWithinFeet(text: string): number | undefined {
  const m = text.match(/(?:estejam|estar) a (?:até )?(\d+(?:[.,]\d+)?) metros? (?:entre si|umas? das? outras?|uns? dos? outros?)/i);
  return m ? metres(m[1]) : undefined;
}
