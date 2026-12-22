/**
 * Weights are kept in pounds, as the books' data has them, and shown in
 * kilograms at the Portuguese books' own conversion (1 lb is 0,5 kg). A
 * weight typed is in kilograms in Portuguese and in pounds in English.
 */

import { distanceUnit } from './distanceUnit';

const KG_PER_LB = 0.5;

/** A weight in pounds in kilograms, to two decimals. */
export const kilograms = (lb: number): number => Math.round(lb * KG_PER_LB * 100) / 100;

/** The language that measures in metres weighs in kilograms. */
const inKilograms = () => distanceUnit() === 'm';

/** What an input shows for a weight in pounds. */
export const poundsToShown = (lb: number): string => (inKilograms() ? String(lb * KG_PER_LB).replace('.', ',') : String(lb));

/** The pounds a typed number stands for. */
export const shownToPounds = (shown: number): number => (inKilograms() ? shown / KG_PER_LB : shown);
