/**
 * Add Combatant's "Add all": every shown creature and character of the map in
 * one press, one at a time and in the list's order, without the hidden, the
 * down and the objects, and what it says when it stops half way.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import InitiativeTracker from '../InitiativeTracker';
import { useGameStore } from '@/stores/gameStore';
import { TokenLayer, TokenType, type CombatantEntry, type Token } from '@/types';

const showToast = vi.hoisted(() => vi.fn());
const socket = vi.hoisted(() => ({
  emitInitiativeAdd: vi.fn(), onServerRefusal: vi.fn(), off: vi.fn(), on: vi.fn(), emit: vi.fn(),
}));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    userRole: 'GM', currentMap: { id: 'map-1', tokens: [] }, viewedMap: { id: 'map-1' },
    campaign: { id: 'c1', characters: [{ id: 'c-ann', userId: 'ann' }], memberships: [{ userId: 'ann', role: 'PLAYER' }, { userId: 'gm', role: 'GM' }] },
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, isConnected: true }) }));

const token = (id: string, over: Partial<Token> = {}): Token => ({
  id, name: id, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, ...over,
} as Token);
const entry = (tokenId: string): CombatantEntry =>
  ({ tokenId, mapId: 'map-1', name: tokenId, imageUrl: '', initiative: null, hp: null, type: 'npc', disposition: null, characterId: null });
const hp = (current: number) => ({ current, max: 7, temp: 0 });

const inFight = (...ids: string[]) => act(() => {
  useGameStore.getState().setCombatState({ active: false, round: 0, currentTokenId: null, spend: {}, combatants: ids.map(entry) });
});
const joined = () => useGameStore.getState().combat.combatants.map((c) => c.tokenId);
/** The server takes each, except those named. */
const serverTakes = (except: string[] = []) => socket.emitInitiativeAdd.mockImplementation(({ tokenId }: { tokenId: string }) => {
  if (!except.includes(tokenId)) setTimeout(() => inFight(...joined(), tokenId), 10);
});
const asked = () => socket.emitInitiativeAdd.mock.calls.map(([data]) => data);
const refusalListeners = new Set<(data: unknown) => void>();
const refuse = () => act(() => { [...refusalListeners].forEach((fn) => fn({ message: 'x' })); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const open = (...tokens: Token[]) => {
  useGameStore.getState().setTokens(tokens);
  render(<InitiativeTracker />);
  fireEvent.click(screen.getByRole('button', { name: 'Add Combatant' }));
};
const dialog = () => screen.queryByRole('dialog', { name: 'Add Combatant' });
const all = () => within(dialog()!).queryByRole('button', { name: /^Add all/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.values(socket).forEach((f) => f.mockReset());
  refusalListeners.clear();
  socket.onServerRefusal.mockImplementation((fn) => { refusalListeners.add(fn); });
  socket.off.mockImplementation((_event, fn) => { refusalListeners.delete(fn); });
  showToast.mockReset();
  useGameStore.getState().clearGameState();
});
afterEach(() => { vi.useRealTimers(); });

describe('Add all', () => {
  it('adds everyone in the order of the list, each once the one before is in, and closes', async () => {
    serverTakes();
    open(token('a'), token('b'), token('c'));
    expect(all()).toHaveAccessibleName('Add all (3)');
    const button = all()!;
    fireEvent.click(button);
    fireEvent.click(button); // a double click
    expect(button).toHaveTextContent('Adding… 3 to go');
    expect(asked()).toEqual([{ tokenId: 'a', mapId: 'map-1' }]);
    await tick(500);
    expect(asked().map((d) => d.tokenId)).toEqual(['a', 'b', 'c']);
    expect(showToast).toHaveBeenCalledWith('3 combatants added.', 'success');
    expect(all()).toBeNull();
  });

  it('leaves the hidden, the down and the objects out, and says so', async () => {
    serverTakes();
    open(
      token('a'), token('hidden', { visible: false }), token('dead', { hp: hp(0) }), token('chest', { type: TokenType.OBJECT }),
      token('hurt', { hp: hp(1) }), token('masked', { obscured: true }),
    );
    expect(dialog()).toHaveTextContent('1 hidden token is not in this list.');
    expect(dialog()).toHaveTextContent('Left out of “Add all”: 1 creature at 0 HP.');
    expect(dialog()).toHaveTextContent('Left out of “Add all”: 1 object.');
    // Today's list: the down one by one, the hidden not at all.
    expect(within(dialog()!).getByRole('button', { name: /^dead/ })).toBeInTheDocument();
    expect(within(dialog()!).queryByRole('button', { name: /^hidden/ })).toBeNull();
    fireEvent.click(all()!);
    await tick(500);
    expect(asked().map((d) => d.tokenId)).toEqual(['a', 'hurt', 'masked']);
  });

  it("counts a player's character at 0 HP in: it still has turns", async () => {
    serverTakes();
    open(token('a'), token('ann', { type: TokenType.PLAYER, characterId: 'c-ann', hp: hp(0) }), token('ann2', { characterId: 'c-ann', hp: hp(0) }));
    expect(all()).toHaveAccessibleName('Add all (3)');
    expect(dialog()).not.toHaveTextContent('0 HP');
  });

  it('is not offered for one alone, which its own row adds', () => {
    open(token('a'), token('hidden', { visible: false }));
    expect(all()).toBeNull();
    fireEvent.click(within(dialog()!).getByRole('button', { name: /^a/ }));
    expect(asked()).toEqual([{ tokenId: 'a', mapId: 'map-1' }]);
  });

  it('does not ask again for one that joined meanwhile, nor take a row pressed while it runs', async () => {
    serverTakes();
    open(token('a'), token('b'), token('c'));
    fireEvent.click(all()!);
    fireEvent.click(within(dialog()!).getByRole('button', { name: /^c/ }));
    inFight('b');
    await tick(500);
    expect(asked().map((d) => d.tokenId)).toEqual(['a', 'c']);
  });

  it.each([['refused', true], ['never answered', false]])('stops at one that is %s, says how many got in, and keeps the rest to add', async (_, refused) => {
    serverTakes(['b']);
    open(token('a'), token('b'), token('c'), token('d'));
    fireEvent.click(all()!);
    await tick(50);
    expect(asked().map((d) => d.tokenId)).toEqual(['a', 'b']);
    if (refused) refuse();
    await tick(refused ? 1000 : 9000);
    expect(asked()).toHaveLength(2);
    expect(showToast).toHaveBeenCalledWith('Added 1 of 4. The others are still in the list: try again.', 'error');
    expect(all()).toHaveAccessibleName('Add all (3)');
    serverTakes();
    fireEvent.click(all()!);
    await tick(500);
    expect(asked().slice(2).map((d) => d.tokenId)).toEqual(['b', 'c', 'd']);
    // Nothing is left listening.
    expect(refusalListeners.size).toBe(0);
  });

  it('goes on past a refusal of something else, when the token got in all the same', async () => {
    serverTakes();
    open(token('a'), token('b'));
    fireEvent.click(all()!);
    refuse();
    await tick(500);
    expect(asked().map((d) => d.tokenId)).toEqual(['a', 'b']);
    expect(showToast).toHaveBeenCalledWith('2 combatants added.', 'success');
  });
});
