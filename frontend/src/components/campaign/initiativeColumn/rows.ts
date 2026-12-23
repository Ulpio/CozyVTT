import type { CombatState } from '@/types';
import { tokenDisplayName } from '@/utils/tokenDisplayName';

export interface InitiativeRow {
  tokenId: string;
  mapId: string;
  /** What this viewer may call it: a masked creature comes with a blank name, and is an unknown one here. */
  name: string;
  /** Drawn where there is no picture; a question mark for a creature with no name, as on the map. */
  initial: string;
  imageUrl: string;
  /** The rolled value as text, or '–' when the combatant has not rolled. */
  value: string;
  current: boolean;
  /** Null when this viewer must not see it. */
  hp: { current: number; max: number; temp: number } | null;
}

/** The initiative column's rows, in the order the server sent them. */
export function initiativeRows(combat: CombatState, viewer: { isGM: boolean }): InitiativeRow[] {
  if (!combat.active) return [];
  return combat.combatants.map(c => ({
    tokenId: c.tokenId,
    mapId: c.mapId,
    name: tokenDisplayName(c),
    initial: c.name.trim().charAt(0).toUpperCase() || '?',
    imageUrl: c.imageUrl,
    value: c.initiative === null ? '–' : String(c.initiative),
    current: c.tokenId === combat.currentTokenId,
    hp: viewer.isGM || c.type === 'player' ? c.hp : null,
  }));
}
