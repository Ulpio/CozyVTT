/**
 * The order names are listed in: the Portuguese alphabet's, where an accent
 * does not send a word to the end, whatever language the browser is in. The
 * books are in Portuguese.
 */
export const comparePt = (a: string, b: string): number => a.localeCompare(b, 'pt-BR');

export const byNamePt = (a: { name: string }, b: { name: string }): number => comparePt(a.name, b.name);
