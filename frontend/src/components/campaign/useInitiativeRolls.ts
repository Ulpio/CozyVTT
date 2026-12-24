// ============================================
// Who may roll initiative for a combatant, which of the viewer's own still
// have to, and the roll itself: for the tracker's dice and for the prompt
// over the action bar (RollInitiativePrompt).
// ============================================

import { useCallback } from 'react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useAuth } from '@/contexts/AuthContext';
import type socketClient from '@/services/socket';
import { useCombatState, useTokenListIgnoringMovement } from '@/stores/gameStore';
import { tokenPublicName } from '@/utils/tokenDisplayName';
import { controlsToken } from '@/utils/tokenOwnership';

export function useInitiativeRolls(socket: Pick<typeof socketClient, 'emitInitiativeRoll'> | null) {
  const { userRole, currentMap } = useCampaign();
  const { user } = useAuth();
  const tokens = useTokenListIgnoringMovement();
  const { active, combatants } = useCombatState();
  const isGM = userRole === 'GM';
  const tableMapId = currentMap?.id ?? null;

  /**
   * Who may roll for a given combatant: the GM for anyone, a player only for a
   * token they control. `controlledBy` is the same field that decides who may
   * move a token, so the die appears exactly where the player already has
   * authority. The server enforces the same rule — this only decides whether to
   * draw the button.
   */
  const canRollFor = useCallback((tokenId: string) => {
    if (isGM) return true;
    // Only before the fight starts: the order is not renegotiated during it.
    // The server enforces the same rule, and that a spectator controls no
    // token.
    if (active) return false;
    return tokens.some((t) => t.id === tokenId && controlsToken(t, user?.id, userRole));
  }, [isGM, user, userRole, active, tokens]);

  /** The player's own combatants that still have no initiative value; none for the GM. */
  const ownUnrolled = isGM ? [] : combatants.filter((c) => c.initiative === null && canRollFor(c.tokenId));

  const roll = useCallback((tokenId: string) => {
    // An entry follows its token to another map, so the table's is only the fallback.
    const mapId = combatants.find((c) => c.tokenId === tokenId)?.mapId ?? tableMapId;
    if (!socket || !mapId) return;

    // No expression is sent. The server derives initiative from the combatant's
    // character sheet or stat block — it holds both, and this panel holds
    // neither. It also means a roll from here and a roll from the map's
    // right-click menu produce the same number by construction.
    //
    // This used to send a flat `1d20` for everything, so a Dexterity 20 rogue
    // rolled exactly what a Dexterity 8 wizard did.
    const token = tokens.find((t) => t.id === tokenId);
    socket.emitInitiativeRoll({ tokenId, mapId, characterName: token ? tokenPublicName(token) : undefined });
  }, [socket, combatants, tableMapId, tokens]);

  return { canRollFor, ownUnrolled, roll };
}
