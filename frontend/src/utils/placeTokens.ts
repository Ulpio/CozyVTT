/**
 * Places several new tokens on a map, one after the other: each one's square
 * and name are picked with those before it already there. One refused does not
 * stop the rest; the caller says how many got in.
 */

import type { CreateTokenRequest, Token } from '@/types';
import { api } from '@/services/api';
import { useGameStore } from '@/stores/gameStore';
import { settledToken } from './tokenPlacement';

export async function placeTokens(
  campaignId: string,
  map: { id: string; width: number; height: number },
  requests: readonly CreateTokenRequest[],
): Promise<{ placed: Token[]; error: unknown }> {
  const placed: Token[] = [];
  let error: unknown = null;
  // Kept here too: the GM may go to another map before the last one is placed.
  let known: Record<string, Token> = {};
  for (const request of requests) {
    const { tokens, tokensMapId } = useGameStore.getState();
    if (tokensMapId === map.id) known = tokens;
    try {
      const { token } = await api.addToken(campaignId, map.id, settledToken(request, map, Object.values(known)));
      known = { ...known, [token.id]: token };
      placed.push(token);
      useGameStore.getState().addToken(token, map.id);
    } catch (err) {
      error = err;
    }
  }
  return { placed, error };
}
