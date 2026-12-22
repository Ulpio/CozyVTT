/**
 * Starting a fight and resting between two: the GM rolls for everyone without
 * a value in one click, is asked when a fight would start with some unrolled,
 * and confirms the party's long rest. Also what a row says of a combatant whose
 * turn in this round is still to come above the current one, and that the
 * GM's row gives the name room before its buttons.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import InitiativeTracker from '../InitiativeTracker';
import { useGameStore } from '@/stores/gameStore';
import type { CombatantEntry, CombatState, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

const seat = vi.hoisted(() => ({ role: 'GM' }));
const socket = vi.hoisted(() => ({
  emitInitiativeStart: vi.fn(), emitInitiativeRollMissing: vi.fn(), takeRest: vi.fn(), on: vi.fn(), off: vi.fn(), emit: vi.fn(),
}));
const showToast = vi.hoisted(() => vi.fn());
const hero = vi.hoisted(() => ({ id: 'h', type: 'player', characterId: 'c-ann' }));

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    userRole: seat.role, currentMap: { id: 'map-1', tokens: [hero] }, viewedMap: { id: 'map-1' },
    campaign: { id: 'c1', characters: [{ id: 'c-ann', userId: 'ann' }], memberships: [{ userId: 'ann', role: 'PLAYER' }] },
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, isConnected: true }) }));

const token = (id: string): Token => ({
  id, name: id, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null,
} as Token);
const entry = (tokenId: string, name: string, initiative: number | null): CombatantEntry =>
  ({ tokenId, mapId: 'map-1', name, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null });
const show = (over: Partial<CombatState>) => {
  useGameStore.getState().setCombatState({
    active: false, round: 0, currentTokenId: null, spend: {},
    combatants: [entry('h', 'Hero', 12), entry('g', 'Goblin', null), entry('o', 'Ogre', null)], ...over,
  });
  render(<InitiativeTracker />);
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  seat.role = 'GM';
  Object.values(socket).forEach((f) => f.mockReset());
  socket.takeRest.mockResolvedValue({ ok: true });
  showToast.mockReset();
  useGameStore.getState().setTokens([token('h'), token('g'), token('o')]);
});

describe('rolling for everyone who has none', () => {
  it('is one click, before the fight and during it', () => {
    show({});
    press('Roll for those without one');
    expect(socket.emitInitiativeRollMissing).toHaveBeenCalledWith({ start: false });
  });

  it('is offered during a fight too, and to no player', () => {
    show({ active: true, round: 1, currentTokenId: 'h' });
    expect(screen.getByRole('button', { name: 'Roll for those without one' })).toBeInTheDocument();
  });

  it('is not offered to a player, or with everyone rolled', () => {
    seat.role = 'PLAYER';
    show({});
    expect(screen.queryByRole('button', { name: 'Roll for those without one' })).toBeNull();
  });

  it('is not offered with everyone rolled', () => {
    show({ combatants: [entry('h', 'Hero', 12)] });
    expect(screen.queryByRole('button', { name: 'Roll for those without one' })).toBeNull();
  });
});

describe('Start Combat', () => {
  it('starts at once when everyone has rolled', () => {
    show({ combatants: [entry('h', 'Hero', 12), entry('g', 'Goblin', 3)] });
    press('Start Combat');
    expect(socket.emitInitiativeStart).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('with someone unrolled names them and rolls for them before starting', () => {
    show({});
    press('Start Combat');
    expect(socket.emitInitiativeStart).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent('Goblin, Ogre');
    press('Roll for them and start');
    expect(socket.emitInitiativeRollMissing.mock.calls).toEqual([[{ start: true }]]);
    expect(socket.emitInitiativeStart).not.toHaveBeenCalled();
  });

  it('with someone unrolled may start anyway', () => {
    show({});
    press('Start Combat');
    press('Start anyway');
    expect(socket.emitInitiativeStart).toHaveBeenCalledTimes(1);
    expect(socket.emitInitiativeRollMissing).not.toHaveBeenCalled();
  });
});

describe('a combatant above the current one', () => {
  const rowOf = (name: string) => screen.getByText(name).closest('div[class*="group/combatant"]') as HTMLElement;
  it('is marked as still to act when it has not acted in this round, and only then', () => {
    show({
      active: true, round: 1, currentTokenId: 'g', acted: ['h', 'g'],
      combatants: [entry('late', 'Late', 20), entry('h', 'Hero', 12), entry('g', 'Goblin', 9), entry('o', 'Ogre', 1)],
    });
    expect(within(rowOf('Late')).getByText('Still to act this round')).toBeInTheDocument();
    expect(screen.getAllByText('Still to act this round')).toHaveLength(1);
  });
});

describe('Rest for the party', () => {
  const choose = (kind: string) => { press('Rest for the party'); fireEvent.click(screen.getByRole('menuitem', { name: kind })); };

  it('asks before a long rest, and says when it is done', async () => {
    show({});
    choose('Long rest');
    expect(socket.takeRest).not.toHaveBeenCalled();
    press('Take the long rest');
    expect(socket.takeRest).toHaveBeenCalledWith({ characterIds: ['c-ann'], kind: 'long' });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('The party took a long rest.', 'success'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('takes no long rest when the GM cancels', () => {
    show({});
    choose('Long rest');
    press('Cancel');
    expect(socket.takeRest).not.toHaveBeenCalled();
  });

  it('takes a short rest at once, and says when it is done', async () => {
    show({});
    choose('Short rest');
    expect(socket.takeRest).toHaveBeenCalledWith({ characterIds: ['c-ann'], kind: 'short' });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('The party took a short rest.', 'success'));
  });

  it('says a refusal and nothing of success', async () => {
    socket.takeRest.mockResolvedValue({ ok: false, error: 'x' });
    show({});
    choose('Short rest');
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expect(showToast).toHaveBeenCalledTimes(1);
  });
});

describe('the GM\'s row in a narrow column', () => {
  // jsdom lays nothing out: these are the classes that send the buttons to a line of their own.
  it('keeps room for the name and wraps its buttons, with a mouse too', () => {
    show({ combatants: [{ ...entry('g', 'Goblin', 3), hp: { current: 7, max: 7, temp: 0 } }] });
    const row = screen.getByText('Goblin').closest('div[class*="group/combatant"]') as HTMLElement;
    expect(row.className.split(/\s+/)).toContain('flex-wrap');
    expect(screen.getByText('Goblin').closest('div[class*="min-w-0"]')!.className.split(/\s+/)).toContain('basis-24');
    expect(screen.getByRole('button', { name: 'Remove Goblin from initiative' }).parentElement!.className.split(/\s+/)).toContain('ml-auto');
    expect(screen.getByText('HP 7/7').className).toContain('whitespace-nowrap');
  });
});
