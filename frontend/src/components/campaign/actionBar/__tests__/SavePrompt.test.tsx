/** The banner over the map: one row per save waiting on this player, with the three roll modes. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { PlayerActionCard } from '@/types/actions';

const pendingSaves = vi.fn();
const save = vi.fn();
vi.mock('@/services/actions.service', () => ({
  actionsService: { pendingSaves: (...a: unknown[]) => pendingSaves(...a), save: (...a: unknown[]) => save(...a) },
}));
const ws = {
  joinedEpoch: 1,
  handlers: new Map<string, (data: unknown) => void>(),
};
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    joinedEpoch: ws.joinedEpoch,
    socket: {
      onChatMessage: (fn: (d: unknown) => void) => ws.handlers.set('chat.message', fn),
      onChatMessageUpdated: (fn: (d: unknown) => void) => ws.handlers.set('chat.message.updated', fn),
      off: (e: string) => ws.handlers.delete(e),
    },
  }),
}));
const role = { value: 'PLAYER' };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: role.value }) }));

import SavePrompt from '../SavePrompt';
import { usePendingSaveSync } from '@/hooks/usePendingSaveSync';
import { useActionStore } from '@/stores/actionStore';
import { usePendingSaveStore } from '@/stores/pendingSaveStore';

/** The prompt, with the store kept in step as the campaign page does it. */
function OnThePage() {
  usePendingSaveSync();
  return <SavePrompt />;
}

const card = (yourSave = true): PlayerActionCard => ({
  kind: 'action',
  actor: { tokenId: 'w1', name: 'Merlin' },
  actionName: 'Fireball',
  mode: 'normal',
  save: { ability: 'dex', dc: 15, halfOnSave: true },
  pendingSaves: 1,
  targets: [{ tokenId: 'c1t', name: 'Mara', isCharacter: true, save: { ability: 'dex', dc: 15, status: 'pending' }, ...(yourSave ? { yourSave: true as const } : {}) }],
});

beforeEach(() => {
  cleanup();
  pendingSaves.mockReset();
  save.mockReset();
  ws.handlers.clear();
  ws.joinedEpoch = 1;
  role.value = 'PLAYER';
  usePendingSaveStore.getState().clear();
});

/** Later than any press meant for what was there before. */
const later = () => act(async () => { vi.advanceTimersByTime(600); });
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['performance'] });
  useActionStore.getState().cancel();
  return () => { vi.useRealTimers(); };
});

describe('the save prompt', () => {
  it('asks for the pending saves on joining and shows one row with the three modes', async () => {
    pendingSaves.mockResolvedValue([{ messageId: 'm1', card: card() }]);
    render(<OnThePage />);
    const row = await screen.findByRole('group', { name: "Merlin's Fireball — Dexterity saving throw DC 15" });
    expect(pendingSaves).toHaveBeenCalledTimes(1);
    expect(within(row).getByRole('button', { name: 'Normal' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Advantage' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Disadvantage' })).toBeInTheDocument();
  });

  it('sends action.save with the mode picked', async () => {
    pendingSaves.mockResolvedValue([{ messageId: 'm1', card: card() }]);
    save.mockResolvedValue({ ok: true });
    render(<OnThePage />);
    const row = await screen.findByRole('group', { name: /Fireball/ });
    await later();
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Disadvantage' })); });
    expect(save).toHaveBeenCalledWith('m1', 'c1t', 'disadvantage');
  });

  it('says why a roll was refused', async () => {
    pendingSaves.mockResolvedValue([{ messageId: 'm1', card: card() }]);
    save.mockResolvedValue({ ok: false, error: 'Already rolled' });
    render(<OnThePage />);
    const row = await screen.findByRole('group', { name: /Fireball/ });
    await later();
    fireEvent.click(within(row).getByRole('button', { name: 'Normal' }));
    expect(await screen.findByText('That roll was already made.')).toBeInTheDocument();
  });

  it('shows a new card from the chat and leaves when its update says the save is rolled', async () => {
    pendingSaves.mockResolvedValue([]);
    render(<OnThePage />);
    await act(async () => {});
    act(() => ws.handlers.get('chat.message')?.({ id: 'm2', type: 'CHARACTER_ACTION', metadata: card() }));
    expect(screen.getByRole('group', { name: /Fireball/ })).toBeInTheDocument();
    act(() => ws.handlers.get('chat.message.updated')?.({ id: 'm2', metadata: card(false) }));
    expect(screen.queryByRole('group', { name: /Fireball/ })).toBeNull();
  });

  it('asks again on rejoining', async () => {
    pendingSaves.mockResolvedValue([]);
    const { rerender } = render(<OnThePage />);
    await act(async () => {});
    ws.joinedEpoch = 2;
    rerender(<OnThePage />);
    await act(async () => {});
    expect(pendingSaves).toHaveBeenCalledTimes(2);
  });

  it('asks nothing for a spectator', async () => {
    role.value = 'SPECTATOR';
    render(<OnThePage />);
    await act(async () => {});
    expect(pendingSaves).not.toHaveBeenCalled();
  });

  describe('with a press meant for what was there before', () => {
    const normal = () => screen.getAllByRole('button', { name: 'Normal' })[0];
    const press = (detail: number) => act(async () => { fireEvent.click(normal(), { detail }); });
    const arrive = (id: string) => act(() => ws.handlers.get('chat.message')?.({ id, type: 'CHARACTER_ACTION', metadata: card() }));
    beforeEach(async () => {
      pendingSaves.mockResolvedValue([]);
      save.mockResolvedValue({ ok: true });
      render(<OnThePage />);
      await act(async () => {});
    });

    it('rolls nothing as the save has just come under the finger, nor on the second press of a double tap', async () => {
      arrive('m2');
      await press(1);
      expect(save).not.toHaveBeenCalled();
      await later();
      await press(2);
      expect(save).not.toHaveBeenCalled();
      await press(1);
      expect(save).toHaveBeenCalledTimes(1);
    });

    it('rolls nothing right after the rows move: Confirm leaves, or another save comes', async () => {
      act(() => { useActionStore.setState({ pending: { actorTokenId: 'c1t', option: { id: 'a', name: 'Bolt' } as never, picked: [], area: null } }); });
      arrive('m2');
      await later();
      act(() => { useActionStore.getState().cancel(); });
      await press(1);
      expect(save).not.toHaveBeenCalled();
      await later();
      arrive('m3');
      await press(1);
      expect(save).not.toHaveBeenCalled();
      await later();
      await press(1);
      expect(save).toHaveBeenCalledTimes(1);
    });
  });
});
