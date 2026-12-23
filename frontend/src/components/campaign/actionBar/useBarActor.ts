// ============================================
// Whose bar it is
//
// A player's own character, by its token on the map being played. With
// several: the one picked by portrait since the turn last changed, else the
// one whose action still waits for its target, else the one whose turn it is,
// else the one selected on the map, else the last used, remembered per
// campaign, else the first. The GM's is the selected token, a character's or an NPC's, and none while nothing is
// selected. A spectator, a viewer outside a campaign, or any viewer of a
// campaign that is not 5e (the server resolves 5e sheets only) has no bar.
//
// `useActorSheet` reads the sheet of a character actor (its AC, its spell
// slots, its checks), kept current from the table's live updates, and read
// again when the connection comes back, for those missed. Only the
// actor's own sheet is ever read, never another token's numbers.
// ============================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useAuth } from '@/contexts/AuthContext';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { api } from '@/services/api';
import socketClient from '@/services/socket';
import { optionalStorage } from '@/utils/optionalStorage';
import type { Character, Token } from '@/types';

export interface BarActor { token: Token; kind: 'character' | 'npc' }

const storageKey = (campaignId: string) => `cozyvtt-action-bar-actor:${campaignId}`;

/** Every bar drawn hears which character was last used. */
const listeners = new Set<(campaignId: string, tokenId: string) => void>();

/** The character last used, for every bar of the campaign, remembered. */
function rememberUsed(campaignId: string, tokenId: string): void {
  optionalStorage.setItem(storageKey(campaignId), tokenId);
  for (const listener of [...listeners]) listener(campaignId, tokenId);
}

/** Picks a player's character by its token, for every bar of the campaign, here or from their sheet: it holds until the turn changes. */
export function chooseBarActor(campaignId: string, tokenId: string): void {
  useGameStore.getState().pickForBar(campaignId, tokenId);
  rememberUsed(campaignId, tokenId);
}

/** The actor, with the player's own tokens to pick from and the way to pick one. */
export function useBarActorChoice(): { actor: BarActor | null; candidates: Token[]; choose: (tokenId: string) => void } {
  const { userRole, campaign, currentMap } = useCampaign();
  const { user } = useAuth();
  const tokens = useGameStore((s) => s.tokens);
  const tokenOrder = useGameStore((s) => s.tokenOrder);
  const tokensMapId = useGameStore((s) => s.tokensMapId);
  const selectedTokenId = useGameStore((s) => s.selectedTokenId);
  const campaignId = campaign?.id;
  const fifthEdition = campaign?.gameSystem === 'FIFTH_EDITION';
  const [lastUsed, setLastUsed] = useState<string | null>(() => (campaignId ? optionalStorage.getItem(storageKey(campaignId)) : null));

  const byHand = useGameStore((s) => (s.barPick?.campaignId === campaignId ? s.barPick?.tokenId ?? null : null));
  const onTurn = useGameStore((s) => (s.combat.active ? s.combat.currentTokenId : null));
  const waiting = useActionStore((s) => s.pending?.actorTokenId ?? null);

  // A campaign of another id brings its own remembered character.
  useEffect(() => {
    setLastUsed(campaignId ? optionalStorage.getItem(storageKey(campaignId)) : null);
    const onChosen = (of: string, tokenId: string) => { if (of === campaignId) setLastUsed(tokenId); };
    listeners.add(onChosen);
    return () => { listeners.delete(onChosen); };
  }, [campaignId]);

  const choose = useCallback((tokenId: string) => {
    if (campaignId) chooseBarActor(campaignId, tokenId);
  }, [campaignId]);

  const candidates = useMemo(() => {
    if (!fifthEdition || userRole !== 'PLAYER' || !user || !currentMap || tokensMapId !== currentMap.id) return [];
    const mine = new Set((campaign?.characters ?? []).filter((c) => c.userId === user.id).map((c) => c.id));
    return tokenOrder.map((id) => tokens[id]).filter((t): t is Token => !!t && t.characterId !== null && mine.has(t.characterId));
  }, [fifthEdition, userRole, user, currentMap, tokensMapId, campaign?.characters, tokenOrder, tokens]);

  const actor = useMemo<BarActor | null>(() => {
    if (!fifthEdition) return null;
    if (userRole === 'GM') {
      const selected = selectedTokenId ? tokens[selectedTokenId] : undefined;
      if (!selected || !currentMap || tokensMapId !== currentMap.id) return null;
      return { token: selected, kind: selected.characterId ? 'character' : 'npc' };
    }
    const picked = [byHand, waiting, onTurn, selectedTokenId, lastUsed]
      .map((id) => candidates.find((t) => t.id === id)).find((t) => t !== undefined) ?? candidates[0];
    return picked ? { token: picked, kind: 'character' } : null;
  }, [fifthEdition, userRole, selectedTokenId, tokens, currentMap, tokensMapId, candidates, byHand, waiting, onTurn, lastUsed]);

  // An action picked is a use of its character.
  const using = waiting !== null && candidates.some((t) => t.id === waiting) ? waiting : null;
  useEffect(() => {
    if (campaignId && using) rememberUsed(campaignId, using);
  }, [campaignId, using]);

  return { actor, candidates, choose };
}

/**
 * Drops the picked action when its actor is none of `actorTokenIds`: it would
 * otherwise wait out of sight and be sent for a character no longer shown.
 */
export function useDropForeignPending(actorTokenIds: string[]): void {
  const foreign = useActionStore((s) => s.pending !== null && !actorTokenIds.includes(s.pending.actorTokenId));
  useEffect(() => {
    if (foreign) useActionStore.getState().cancel();
  }, [foreign]);
}

export function useBarActor(): BarActor | null {
  return useBarActorChoice().actor;
}

/** The sheet of a character actor, fetched and kept current; null for an NPC or while unread. */
export function useActorSheet(characterId: string | null): Character | null {
  const joinedEpoch = useOptionalWebSocket()?.joinedEpoch;
  const [sheet, setSheet] = useState<{ id: string; character: Character } | null>(null);

  useEffect(() => {
    if (!characterId) return;
    let live = true;
    // A reply may come after a newer sheet: the older of the two is dropped.
    const take = (character: Character) => {
      if (!live) return;
      setSheet((held) => (held?.id === characterId && Date.parse(character.updatedAt) < Date.parse(held.character.updatedAt) ? held : { id: characterId, character }));
    };
    const load = () => {
      api.getCharacter(characterId)
        .then(({ character }) => take(character))
        .catch(() => { /* No sheet: the bar goes without its numbers. */ });
    };
    load();
    const onUpdated = (data: { characterId?: string; character?: Character }) => {
      if (data?.characterId === characterId && data.character) take(data.character);
    };
    const onHp = (data: { characterId?: string }) => { if (data?.characterId === characterId) load(); };
    socketClient.on('character.updated', onUpdated);
    socketClient.on('character.hp.updated', onHp);
    return () => {
      live = false;
      socketClient.off('character.updated', onUpdated);
      socketClient.off('character.hp.updated', onHp);
    };
  }, [characterId, joinedEpoch]);

  return sheet && sheet.id === characterId ? sheet.character : null;
}
