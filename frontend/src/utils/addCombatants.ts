/**
 * Adds several tokens to the initiative order, in the order given. The server
 * takes one at a time and answers with the new order, so each is asked for
 * once the one before is in. It stops at the first that does not get in: the
 * server refused it, or did not answer.
 */

import type socketClient from '@/services/socket';
import { useGameStore } from '@/stores/gameStore';

type AddSocket = Pick<typeof socketClient, 'emitInitiativeAdd' | 'onServerRefusal' | 'off'>;

/** How long one token is waited for. */
const ANSWER_WAIT_MS = 8000;
/** A refusal does not say what it refuses: how long the token may still get in after one. */
const AFTER_REFUSAL_MS = 500;

const isIn = (tokenId: string) => useGameStore.getState().combat.combatants.some((c) => c.tokenId === tokenId);

function addOne(socket: AddSocket, tokenId: string, mapId: string): Promise<boolean> {
  return new Promise((resolve) => {
    let timer = setTimeout(() => done(false), ANSWER_WAIT_MS);
    const onRefusal = () => {
      clearTimeout(timer);
      timer = setTimeout(() => done(false), AFTER_REFUSAL_MS);
    };
    const stopWatching = useGameStore.subscribe(() => { if (isIn(tokenId)) done(true); });
    const done = (added: boolean) => {
      clearTimeout(timer);
      stopWatching();
      socket.off('error', onRefusal);
      resolve(added);
    };
    socket.onServerRefusal(onRefusal);
    socket.emitInitiativeAdd({ tokenId, mapId });
  });
}

/** Resolves to how many of the tokens are in the order at the end. */
export async function addCombatants(socket: AddSocket, tokenIds: readonly string[], mapId: string): Promise<number> {
  for (const tokenId of tokenIds) {
    if (!isIn(tokenId) && !(await addOne(socket, tokenId, mapId))) break;
  }
  return tokenIds.filter(isIn).length;
}
