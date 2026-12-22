/**
 * Whose bar it is: a player's own character token on this map (the one chosen
 * by portrait when there are several, remembered per campaign), the GM's
 * selected token, nobody for a spectator.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import type { CombatState } from '@/types';
import { h, longsword, token } from './barHarness';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: h.role, campaign: { id: 'camp-1', gameSystem: h.gameSystem, characters: h.characters }, currentMap: { id: 'map-1' } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: h.userId } }) }));

import { chooseBarActor, useBarActor, useBarActorChoice, useDropForeignPending } from '../useBarActor';

beforeEach(() => {
  h.role = 'PLAYER';
  h.gameSystem = 'FIFTH_EDITION';
  h.userId = 'u1';
  h.characters = [{ id: 'c1', userId: 'u1', name: 'A' }, { id: 'c2', userId: 'u1', name: 'B' }, { id: 'c3', userId: 'u2', name: 'C' }];
  window.localStorage.clear();
  act(() => {
    useActionStore.getState().cancel();
    useGameStore.getState().clearGameState();
    useGameStore.getState().setTokens([
      token({ id: 't1', characterId: 'c1' }), token({ id: 't2', characterId: 'c2' }), token({ id: 't3', characterId: 'c3' }),
      token({ id: 'npc' }),
    ], 'map-1');
  });
});

describe('useBarActor', () => {
  it("is a player's own character token", () => {
    h.characters = h.characters.filter((c) => c.id !== 'c2');
    const { result } = renderHook(() => useBarActor());
    expect(result.current?.token.id).toBe('t1');
    expect(result.current?.kind).toBe('character');
  });

  it('with several, takes the first and then the one chosen, remembered', () => {
    const { result, rerender } = renderHook(() => useBarActorChoice());
    expect(result.current.actor?.token.id).toBe('t1');
    expect(result.current.candidates.map((t) => t.id)).toEqual(['t1', 't2']);
    act(() => result.current.choose('t2'));
    expect(result.current.actor?.token.id).toBe('t2');
    expect(window.localStorage.getItem('cozyvtt-action-bar-actor:camp-1')).toBe('t2');
    rerender();
    const again = renderHook(() => useBarActor());
    expect(again.result.current?.token.id).toBe('t2');
  });

  it('chosen from elsewhere on the page (an item used from the sheet), every bar follows', () => {
    const { result } = renderHook(() => useBarActorChoice());
    act(() => chooseBarActor('another', 't2'));
    expect(result.current.actor?.token.id).toBe('t1');
    act(() => chooseBarActor('camp-1', 't2'));
    expect(result.current.actor?.token.id).toBe('t2');
  });

  describe('with several of the player\'s own', () => {
    const turnOf = (tokenId: string | null, round = 1) => act(() => {
      useGameStore.getState().setCombatState({ active: tokenId !== null, round, currentTokenId: tokenId, combatants: [] } as unknown as CombatState);
    });
    const barOf = () => renderHook(() => useBarActorChoice()).result;

    it('takes the one whose turn it is, before the selected and the last used', () => {
      window.localStorage.setItem('cozyvtt-action-bar-actor:camp-1', 't1');
      const bar = barOf();
      act(() => { useGameStore.getState().selectToken('t1'); });
      turnOf('t2');
      expect(bar.current.actor?.token.id).toBe('t2');
    });

    it("takes the selected one while it is nobody's turn or another's", () => {
      window.localStorage.setItem('cozyvtt-action-bar-actor:camp-1', 't1');
      const bar = barOf();
      act(() => { useGameStore.getState().selectToken('t2'); });
      expect(bar.current.actor?.token.id).toBe('t2');
      turnOf('t3');
      expect(bar.current.actor?.token.id).toBe('t2');
      act(() => { useGameStore.getState().selectToken('npc'); });
      expect(bar.current.actor?.token.id).toBe('t1');
    });

    it('keeps the one picked by hand until the turn changes', () => {
      const bar = barOf();
      turnOf('t2');
      act(() => bar.current.choose('t1'));
      expect(bar.current.actor?.token.id).toBe('t1');
      turnOf('t3');
      turnOf('t2', 2);
      expect(bar.current.actor?.token.id).toBe('t2');
    });

    it('keeps the one whose action waits for its target when the turn passes', () => {
      const bar = barOf();
      turnOf('t1');
      act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
      turnOf('t2');
      expect(bar.current.actor?.token.id).toBe('t1');
      act(() => { useActionStore.getState().cancel(); });
      expect(bar.current.actor?.token.id).toBe('t2');
    });

    it('does not bring back a pick from before a fight when the fight ends', () => {
      const bar = barOf();
      act(() => bar.current.choose('t2'));
      turnOf('t1');
      expect(bar.current.actor?.token.id).toBe('t1');
      act(() => { useGameStore.getState().selectToken('t1'); });
      turnOf(null);
      expect(bar.current.actor?.token.id).toBe('t1');
    });

    it('nor one from a turn the GM steps back to', () => {
      const bar = barOf();
      turnOf('t2');
      act(() => bar.current.choose('t1'));
      turnOf('t3');
      turnOf('t2');
      expect(bar.current.actor?.token.id).toBe('t2');
    });

    it('keeps an action waiting for its target when the fight ends, over an old pick', () => {
      const { result: bar } = renderHook(() => {
        const choice = useBarActorChoice();
        useDropForeignPending(choice.actor ? [choice.actor.token.id] : []);
        return choice;
      });
      act(() => bar.current.choose('t2'));
      turnOf('t1');
      act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
      turnOf(null);
      expect(bar.current.actor?.token.id).toBe('t1');
      expect(useActionStore.getState().pending?.actorTokenId).toBe('t1');
    });

    it('keeps the pick while the same turn is sent again', () => {
      const bar = barOf();
      turnOf('t2');
      act(() => bar.current.choose('t1'));
      turnOf('t2');
      expect(bar.current.actor?.token.id).toBe('t1');
    });

    it('goes back to the last one used once the turn is over', () => {
      const bar = barOf();
      turnOf('t2');
      act(() => { useActionStore.setState({ pending: { actorTokenId: 't2', option: longsword, picked: [], area: null } }); });
      act(() => { useActionStore.getState().cancel(); });
      turnOf('t3');
      expect(bar.current.actor?.token.id).toBe('t2');
    });
  });

  it('is null when the player has no token here', () => {
    h.userId = 'u9';
    const { result } = renderHook(() => useBarActor());
    expect(result.current).toBeNull();
  });

  it('is null outside a 5e campaign, for the GM too', () => {
    h.gameSystem = 'FANTASY_D20';
    expect(renderHook(() => useBarActorChoice()).result.current).toMatchObject({ actor: null, candidates: [] });
    h.role = 'GM';
    act(() => { useGameStore.getState().selectToken('npc'); });
    expect(renderHook(() => useBarActor()).result.current).toBeNull();
  });

  it('is null for a spectator', () => {
    h.role = 'SPECTATOR';
    const { result } = renderHook(() => useBarActor());
    expect(result.current).toBeNull();
  });

  it('is the GM\'s selected token, npc or character, and null with none', () => {
    h.role = 'GM';
    h.userId = 'gm';
    const { result } = renderHook(() => useBarActor());
    expect(result.current).toBeNull();
    act(() => { useGameStore.getState().selectToken('npc'); });
    expect(result.current).toMatchObject({ kind: 'npc' });
    act(() => { useGameStore.getState().selectToken('t3'); });
    expect(result.current).toMatchObject({ kind: 'character' });
  });
});
