/**
 * Ends the turn on screen, once per press: the GM's Next and a player's
 * "End turn" both go through here.
 *
 * The server ignores a turn that is over already, but the second click of a
 * pair can come after the new turn has been drawn and then names a turn that
 * is valid. So the second click of a double click does nothing, and neither
 * does any press for a moment after one was sent (a finger's second tap is not
 * counted as a double click). The moment is shared by every button on the page.
 */

import type { MouseEvent } from 'react';
import socketClient from '@/services/socket';
import { useGameStore } from '@/stores/gameStore';

const LOCK_MS = 500;
let lockedUntil = 0;

export function advanceTurn(event: MouseEvent, socket: Pick<typeof socketClient, 'emitInitiativeNext'> = socketClient): void {
  if (event.detail > 1 || Date.now() < lockedUntil) return;
  lockedUntil = Date.now() + LOCK_MS;
  const { round, currentTokenId } = useGameStore.getState().combat;
  socket.emitInitiativeNext({ round, currentTokenId });
}

/** Tests only. */
export function resetAdvanceTurn(): void {
  lockedUntil = 0;
}
