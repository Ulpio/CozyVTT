/** "Roll your initiative": asked of a player for each combatant of theirs with no value, while the tracker lets them roll. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useGameStore } from '@/stores/gameStore';
import type { CombatantEntry, Token } from '@/types';

const seat = vi.hoisted(() => ({ role: 'PLAYER' }));
const emitInitiativeRoll = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: seat.role, currentMap: { id: 'm' } }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'ana' } }) }));
vi.mock('@/services/socket', () => ({ default: { emitInitiativeRoll } }));

import RollInitiativePrompt from '../RollInitiativePrompt';

const token = (id: string, name: string, controlledBy: string | null) =>
  ({ id, name, controlledBy, characterId: null, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, conditions: [] }) as unknown as Token;
const entry = (tokenId: string, initiative: number | null): CombatantEntry =>
  ({ tokenId, mapId: 'm', name: { bri: 'Brienne', wolf: 'Wolf' }[tokenId] ?? tokenId, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null });
const order = (combatants: CombatantEntry[], active = false) => act(() => {
  useGameStore.getState().setCombatState({ active, round: active ? 1 : 0, currentTokenId: active ? combatants[0].tokenId : null, combatants, spend: {} });
});
const prompt = () => screen.queryByRole('status');
const buttons = () => screen.queryAllByRole('button');

beforeEach(() => {
  vi.useFakeTimers();
  seat.role = 'PLAYER';
  emitInitiativeRoll.mockReset();
  act(() => { useGameStore.getState().setTokens([token('bri', 'Brienne', 'ana'), token('wolf', 'Wolf', 'ana'), token('mer', 'Merlo', 'rui'), token('gob', 'Goblin', null)], 'm'); });
  order([]);
});
afterEach(() => { vi.useRealTimers(); });

describe('RollInitiativePrompt', () => {
  it('rolls as the tracker does, once per press, and goes with the value', () => {
    render(<RollInitiativePrompt />);
    expect(prompt()).toBeNull();
    order([entry('gob', 12), entry('bri', null), entry('mer', null)]);
    expect(prompt()).toHaveTextContent('Roll your initiative');
    expect(buttons()).toHaveLength(1);
    fireEvent.click(buttons()[0]);
    fireEvent.click(buttons()[0]);
    expect(emitInitiativeRoll.mock.calls).toEqual([[{ tokenId: 'bri', mapId: 'm', characterName: 'Brienne' }]]);
    order([entry('bri', 15), entry('gob', 12), entry('mer', null)]);
    expect(prompt()).toBeNull();
  });

  it('can be pressed again when no value came', () => {
    render(<RollInitiativePrompt />);
    order([entry('bri', null)]);
    fireEvent.click(buttons()[0]);
    expect(buttons()[0]).toBeDisabled();
    act(() => { vi.advanceTimersByTime(4000); });
    fireEvent.click(buttons()[0]);
    expect(emitInitiativeRoll).toHaveBeenCalledTimes(2);
  });

  it('asks for each of several, by name', () => {
    render(<RollInitiativePrompt />);
    order([entry('bri', null), entry('wolf', null)]);
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Roll initiative for Brienne', 'Roll initiative for Wolf']);
    order([entry('wolf', null)]);
    expect(buttons()).toHaveLength(1);
  });

  it('is gone once the fight is on, when the tracker no longer lets them roll, and never there for the GM or a spectator', () => {
    render(<RollInitiativePrompt />);
    order([entry('gob', 12), entry('bri', null)]);
    expect(prompt()).not.toBeNull();
    order([entry('gob', 12), entry('bri', null)], true);
    expect(prompt()).toBeNull();
    for (const role of ['GM', 'SPECTATOR']) {
      seat.role = role;
      order([entry('gob', 12), entry('bri', null)]);
      expect(prompt()).toBeNull();
    }
  });
});
