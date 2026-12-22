/** Putting together the advantages and disadvantages of one roll. */

import type { RollMode } from './types';

/** Roll modes together: any advantage and any disadvantage cancel, however many there are of each. */
export function combineModes(...modes: RollMode[]): RollMode {
  const advantage = modes.includes('advantage');
  if (advantage === modes.includes('disadvantage')) return 'normal';
  return advantage ? 'advantage' : 'disadvantage';
}
