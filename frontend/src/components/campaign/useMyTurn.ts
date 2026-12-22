// ============================================
// Whether the turn is this player's, and which combatant's it is. The server
// sends a player the turn spending of the combatants they play and no other's,
// so the current one having it says the turn is theirs. A GM or a spectator
// has no turn of their own.
// ============================================

import { useCampaign } from '@/contexts/CampaignContext';
import { useCombatState } from '@/stores/gameStore';

/** The token whose turn it is, when this player plays it; otherwise null. */
export function useMyTurn(): string | null {
  const { userRole } = useCampaign();
  const { active, currentTokenId, spend } = useCombatState();
  return userRole === 'PLAYER' && active && currentTokenId !== null && spend?.[currentTokenId] !== undefined ? currentTokenId : null;
}
