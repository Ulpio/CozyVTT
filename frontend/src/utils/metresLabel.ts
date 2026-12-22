import { feetToMetresLabel } from './turnEconomy';

/** Every number of `feet` in metres, as feetToMetresLabel writes one: "+10" is "+3", "5/10" is "1,5/3". */
export const metresLabel = (feet: unknown): string =>
  String(feet).replace(/\d+(?:\.\d+)?/g, (n) => feetToMetresLabel(Number(n)));
