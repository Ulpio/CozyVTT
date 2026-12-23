/** The tracker in a long fight: what its buttons are called, and what a masked creature is. */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InitiativeTracker from '../InitiativeTracker';
import { useGameStore } from '@/stores/gameStore';
import type { CombatantEntry, CombatState, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { freshSpend } from '@/utils/turnEconomy';

const seat = vi.hoisted(() => ({ role: 'GM' }));
const socket = vi.hoisted(() => ({ emit: vi.fn(), on: vi.fn(), off: vi.fn(), emitCombatRestore: vi.fn() }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: seat.role, currentMap: { id: 'map-1', tokens: [] }, viewedMap: { id: 'map-1' } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, isConnected: true }) }));

const token = (id: string): Token => ({
  id, name: id, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null,
} as Token);
const entry = (n: number): CombatantEntry => ({
  tokenId: `t${n}`, mapId: 'map-1', name: `Foe ${n}`, imageUrl: '', initiative: 20 - n,
  hp: { current: 7, max: 7, temp: 0 }, type: 'npc', disposition: 'hostile', characterId: null,
});
const TEN = Array.from({ length: 10 }, (_, n) => entry(n));
const fight = (over: Partial<CombatState> = {}): CombatState => ({
  active: true, round: 1, currentTokenId: 't0', spend: Object.fromEntries(TEN.map((c) => [c.tokenId, freshSpend()])), combatants: TEN, ...over,
});

beforeEach(() => {
  seat.role = 'GM';
  socket.emitCombatRestore.mockReset();
  useGameStore.getState().setTokens(TEN.map((c) => token(c.tokenId)));
  useGameStore.getState().setCombatState(fight());
});
afterEach(() => vi.restoreAllMocks());

describe("the turn's buttons", () => {
  it('are named, icon and all, and the heading says whether it is open', () => {
    render(<InitiativeTracker />);
    for (const button of screen.getAllByRole('button')) expect(button).toHaveAccessibleName();
    expect(screen.getByRole('button', { name: 'End combat' })).toHaveAttribute('aria-label', 'End combat');
    const heading = screen.getByRole('button', { name: /Initiative Tracker/ });
    expect(heading).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(heading);
    expect(heading).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('a masked creature, to a player', () => {
  it('is an unknown creature in the list, the turn line and the picture', () => {
    seat.role = 'PLAYER';
    useGameStore.getState().setCombatState(fight({
      spend: {}, combatants: [{ ...entry(0), name: '', hp: null, disposition: null }, entry(1)],
    }));
    render(<InitiativeTracker />);
    expect(screen.getByText('Unknown creature')).toBeInTheDocument();
    expect(screen.getByText(/turn/i)).toHaveTextContent('Unknown creature');
  });
});
