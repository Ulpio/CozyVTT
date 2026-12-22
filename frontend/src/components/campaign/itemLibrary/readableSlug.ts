/**
 * A name to show from a compendium slug ("pocao-de-cura" → "Poção de cura"),
 * when the entry's own name is not at hand. A slug has no accents, so the
 * words of equipment that need one are listed.
 */

const ACCENTED: Record<string, string> = {
  aneis: 'anéis', antidoto: 'antídoto', bastao: 'bastão', bau: 'baú', bordao: 'bordão', bracadeiras: 'braçadeiras', brunea: 'brúnea',
  camisao: 'camisão', canhamo: 'cânhamo', chapeu: 'chapéu', cinturao: 'cinturão', gibao: 'gibão', lamina: 'lâmina', lampada: 'lâmpada',
  lanca: 'lança', maca: 'maça', mao: 'mão', medalhao: 'medalhão', municao: 'munição', oleo: 'óleo', pe: 'pé', perola: 'pérola',
  pocao: 'poção', pocoes: 'poções', racoes: 'rações', refeicao: 'refeição', sabao: 'sabão', sandalias: 'sandálias', simbolo: 'símbolo',
  talisma: 'talismã',
};

export function readableSlug(slug: string): string {
  const words = slug.split('-').filter(Boolean).map((word) => ACCENTED[word] ?? word).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
