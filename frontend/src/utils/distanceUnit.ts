/**
 * Distances are kept in feet, as the rules and the maps count them, and shown
 * in the unit of the app's language: feet in English, metres in Portuguese,
 * at the Portuguese books' own conversion (a square, 5 ft, is 1,5 m).
 */

import i18n from '@/i18n';

/** Feet on one side of a map square. */
const SQUARE_FEET = 5;
const METRES_PER_FOOT = 0.3;

/** "m" or "ft". */
export const distanceUnit = (): string => i18n.t('distance.unit');

const inMetres = () => distanceUnit() === 'm';

/** The number an input shows for a distance in feet. */
export const feetToShown = (feet: number): number => (inMetres() ? Math.round(feet * METRES_PER_FOOT * 100) / 100 : feet);

/** The feet a typed number stands for: whole ones, or with `squares` the nearest whole square. */
export function shownToFeet(shown: number, squares = false): number {
  const feet = inMetres() ? shown / METRES_PER_FOOT : shown;
  return squares ? Math.round(feet / SQUARE_FEET) * SQUARE_FEET : Math.round(feet);
}

/** What the arrows of an input add. */
export const distanceStep = (squares = false): number => (inMetres() ? 1.5 : squares ? SQUARE_FEET : 1);
