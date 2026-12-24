/** The GM's bar goes with the turn: the pending action is let go and the next combatant selected. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { CombatState, Token } from '@/types';
import { useActionStore } from '@/stores/actionStore';
import { useGameStore } from '@/stores/gameStore';

let onState: ((s: CombatState) => void) | null = null;
const socket = { onInitiativeState: (fn: typeof onState) => { onState = fn; }, off: vi.fn(), emitInitiativeRequestState: vi.fn() };
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, joinedEpoch: 0 }) }));

import { useInitiativeSync } from '../useInitiativeSync';

const turnOf = (currentTokenId: string) => act(() => onState!({ active: true, round: 1, currentTokenId, combatants: [] } as unknown as CombatState));
const pick = (actorTokenId: string) => act(() => { useActionStore.setState({ pending: { actorTokenId, option: { id: 'a' }, picked: [], area: null } as never }); });
const selected = () => useGameStore.getState().selectedTokenId;

beforeEach(() => {
  act(() => {
    useGameStore.getState().clearGameState();
    useGameStore.getState().setTokens(['a', 'b', 'c'].map((id) => ({ id, name: id, position: { x: 0, y: 0 } }) as unknown as Token), 'm');
    useGameStore.getState().selectToken('a');
    useActionStore.setState({ pending: null });
  });
});

it('lets go of the action of the creature whose turn ended and selects the next', () => {
  renderHook(() => useInitiativeSync(true));
  turnOf('a');
  pick('a');
  turnOf('b');
  expect(useActionStore.getState().pending).toBeNull();
  expect(selected()).toBe('b');
});

it("leaves another creature's reaction, a selection off the turn, and a player's bar alone", () => {
  const { unmount } = renderHook(() => useInitiativeSync(true));
  turnOf('a');
  pick('c');
  turnOf('b');
  expect(useActionStore.getState().pending).not.toBeNull();
  act(() => { useActionStore.setState({ pending: null }); });
  turnOf('c');
  expect(selected()).toBe('a');
  unmount();
  renderHook(() => useInitiativeSync(false));
  turnOf('a');
  turnOf('b');
  expect(selected()).toBe('a');
});

describe('the start of a fight', () => {
  const state = (active: boolean, currentTokenId: string | null, round = 1) =>
    act(() => onState!({ active, round: active ? round : 0, currentTokenId, combatants: [] } as unknown as CombatState));
  const played = (id: string) => act(() => { useGameStore.getState().patchToken(id, { controlledBy: 'ana' }); });

  it('selects the first combatant, when the GM runs it', () => {
    renderHook(() => useInitiativeSync(true));
    state(false, null);
    state(true, 'b');
    expect(selected()).toBe('b');
    state(true, 'c');
    expect(selected()).toBe('c');
  });

  it("stays put on a player's turn, and takes up the turns from there", () => {
    played('b');
    renderHook(() => useInitiativeSync(true));
    state(false, null);
    state(true, 'b');
    expect(selected()).toBe('a');
    state(true, 'c');
    expect(selected()).toBe('c');
    // With nothing selected as it began, too.
    state(false, null);
    act(() => { useGameStore.getState().selectToken(null); });
    state(true, 'b');
    expect(selected()).toBeNull();
    state(true, 'c');
    expect(selected()).toBe('c');
  });

  it("leaves alone a token picked during a player's first turn", () => {
    played('b');
    renderHook(() => useInitiativeSync(true));
    state(false, null);
    state(true, 'b');
    act(() => { useGameStore.getState().selectToken('c'); });
    state(true, 'a');
    expect(selected()).toBe('c');
  });

  it('is not a fight found running, a pending action, or the player\'s to follow', () => {
    const { unmount } = renderHook(() => useInitiativeSync(true));
    state(true, 'b', 3);
    expect(selected()).toBe('a');
    state(false, null);
    pick('c');
    state(true, 'b');
    expect(selected()).toBe('a');
    expect(useActionStore.getState().pending).not.toBeNull();
    unmount();
    act(() => { useActionStore.setState({ pending: null }); });
    state(false, null);
    renderHook(() => useInitiativeSync(false));
    state(false, null);
    state(true, 'b');
    expect(selected()).toBe('a');
  });
});
