/**
 * What the features list of a sheet shows, and in what order. Only the view
 * reads this: the stored list keeps every entry, and the editor shows it whole.
 */

import type { FeatureEntry } from './featureEntries';
import { normalizeName } from './guidedCreation/names';

/**
 * The race's texts that only serve to make the character: their result is
 * already on the sheet, or in its biography. The books name a class's own
 * ability increase "Incremento no Valor de Habilidade", which stays.
 */
const CREATION_RULES = new Set(['aumento no valor de habilidade', 'idade', 'tendencia', 'sub-raca', 'sub-racas']);

/** `later`: the names the race, the subrace and the background give, which go after the class's. */
export function shownFeatures(features: FeatureEntry[], later: ReadonlySet<string>): FeatureEntry[] {
  const shown = features.filter((f) => !CREATION_RULES.has(normalizeName(f.name)));
  return [...shown.filter((f) => !later.has(f.name)), ...shown.filter((f) => later.has(f.name))];
}
