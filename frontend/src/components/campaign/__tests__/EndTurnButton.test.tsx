/** "End turn": shown to a player on their own turn only, and one press ends one turn. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import EndTurnButton from '../EndTurnButton';
import { useGameStore } from '@/stores/gameStore';
import { resetAdvanceTurn } from '@/utils/advanceTurn';
import { freshSpend } from '@/utils/turnEconomy';
import type { CombatantEntry } from '@/types';

const seat = vi.hoisted(() => ({ role: 'PLAYER' }));
const emitInitiativeNext = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: seat.role }) }));
vi.mock('@/services/socket', () => ({ default: { emitInitiativeNext } }));

const entry = (tokenId: string): CombatantEntry =>
  ({ tokenId, mapId: 'm', name: tokenId, imageUrl: '', initiative: 5, hp: null, type: 'npc', disposition: null, characterId: null });
/** The server sends a player the spending of their own combatants only: two here, of three. */
const turnOf = (currentTokenId: string | null, active = true) => useGameStore.getState().setCombatState({
  active, round: 2, currentTokenId, combatants: ['cle', 'rog', 'gob'].map(entry), spend: { cle: freshSpend(), rog: freshSpend() },
});
const button = () => screen.queryByRole('button', { name: 'End turn' });

beforeEach(() => { vi.useFakeTimers(); resetAdvanceTurn(); seat.role = 'PLAYER'; emitInitiativeNext.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe('EndTurnButton', () => {
  it('ends the turn on screen', () => {
    turnOf('cle');
    render(<EndTurnButton />);
    fireEvent.click(button()!);
    expect(emitInitiativeNext.mock.calls).toEqual([[{ round: 2, currentTokenId: 'cle' }]]);
  });

  it('is not there on somebody else\'s turn, with no fight on, or for the GM and a spectator', () => {
    turnOf('gob');
    render(<EndTurnButton />);
    expect(button()).toBeNull();
    act(() => turnOf(null));
    expect(button()).toBeNull();
    act(() => turnOf('cle', false));
    expect(button()).toBeNull();
    for (const role of ['GM', 'SPECTATOR']) {
      seat.role = role;
      act(() => turnOf('cle'));
      expect(button()).toBeNull();
    }
  });

  it('pressed twice ends one turn, even when the next is theirs too and arrives in between', () => {
    turnOf('cle');
    render(<EndTurnButton />);
    fireEvent.click(button()!, { detail: 1 });
    act(() => turnOf('rog'));
    fireEvent.click(button()!, { detail: 1 });
    act(() => { vi.advanceTimersByTime(5000); });
    fireEvent.click(button()!, { detail: 2 });
    expect(emitInitiativeNext).toHaveBeenCalledTimes(1);
    fireEvent.click(button()!, { detail: 1 });
    expect(emitInitiativeNext).toHaveBeenLastCalledWith({ round: 2, currentTokenId: 'rog' });
  });
});
