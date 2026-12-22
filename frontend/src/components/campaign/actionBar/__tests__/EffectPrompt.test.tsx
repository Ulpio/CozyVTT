/** The notice of an item that fired and asks whether to use it: who sees it, that it leaves with the answer, and that it comes back on a reload. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import type { ActionCardPrompt } from '@/types/actions';

const h = vi.hoisted(() => ({ role: 'PLAYER', pending: vi.fn(), answer: vi.fn(), epoch: 1, handlers: new Map<string, (data: unknown) => void>() }));
vi.mock('@/services/actions.service', () => ({
  actionsService: { pendingSaves: () => h.pending(), answerEffect: (...a: unknown[]) => h.answer(...a), save: vi.fn() },
}));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    joinedEpoch: h.epoch,
    socket: {
      onChatMessage: (fn: (d: unknown) => void) => h.handlers.set('chat.message', fn),
      onChatMessageUpdated: (fn: (d: unknown) => void) => h.handlers.set('chat.message.updated', fn),
      off: (e: string) => h.handlers.delete(e),
    },
  }),
}));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: h.role, campaign: { id: 'camp-1', characters: [{ id: 'c1', userId: 'u1', name: 'Mara' }, { id: 'c2', userId: 'u2', name: 'Bruno' }] } }),
}));

import EffectPrompt from '../EffectPrompt';
import { usePendingSaveSync } from '@/hooks/usePendingSaveSync';
import { useEffectPromptStore } from '@/stores/effectPromptStore';
import { useActionStore } from '@/stores/actionStore';
import { longsword } from './barHarness';

function OnThePage() {
  usePendingSaveSync();
  return <EffectPrompt />;
}

const prompt = (over: Partial<ActionCardPrompt> = {}): ActionCardPrompt => ({
  id: 'p1', characterId: 'c1', itemName: 'Anel de Seiva', status: 'open',
  effect: { id: 'e', when: { on: 'takeDamage' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'charges', max: 3, recharge: 'long' } },
  ...over,
});
const card = (...prompts: ActionCardPrompt[]) => ({ kind: 'action', actor: { tokenId: 'g', name: 'Goblin' }, actionName: 'Cimitarra', mode: 'normal', targets: [], prompts });
const live = (id: string, metadata: unknown) => act(() => h.handlers.get('chat.message')?.({ id, type: 'CHARACTER_ACTION', metadata }));
const updated = (id: string, metadata: unknown) => act(() => h.handlers.get('chat.message.updated')?.({ id, metadata }));
const ready = async () => { render(<OnThePage />); await act(async () => {}); };
const notice = () => screen.queryByRole('region', { name: 'Itens que podem agir' });

beforeEach(async () => {
  Object.assign(h, { role: 'PLAYER', epoch: 1 });
  h.pending.mockReset().mockResolvedValue([]);
  h.answer.mockReset().mockResolvedValue({ ok: true, status: 'used' });
  useEffectPromptStore.getState().clear();
  useActionStore.setState({ pending: null });
  await i18n.changeLanguage('pt-BR');
});
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('the notice of an open question', () => {
  it('shows a question as its card arrives, and leaves with the answer', async () => {
    await ready();
    expect(notice()).toBeNull();
    live('m1', card(prompt()));
    const row = within(notice()!).getByRole('group', { name: 'Mara: usar Anel de Seiva?' });
    expect(row).toHaveTextContent('recupera 5 PV');
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Usar' })); });
    expect(h.answer).toHaveBeenCalledWith('m1', 'p1', true);
    expect(notice()).toBeNull();
  });

  it('comes back when the page is loaded again', async () => {
    h.pending.mockResolvedValue([{ messageId: 'old', card: card(prompt()) }]);
    await ready();
    expect(h.pending).toHaveBeenCalledTimes(1);
    expect(notice()).toBeInTheDocument();
  });

  it('leaves when another screen answers, or the action is undone', async () => {
    await ready();
    live('m1', card(prompt()));
    updated('m1', card(prompt({ status: 'used' })));
    expect(notice()).toBeNull();
    live('m2', card(prompt({ id: 'p2' })));
    expect(notice()).toBeInTheDocument();
    updated('m2', { ...card(prompt({ id: 'p2', status: 'closed', reason: 'undone' })), undoneAt: 'x' });
    expect(notice()).toBeNull();
  });

  it('says why when it could no longer be used', async () => {
    h.answer.mockResolvedValue({ ok: true, status: 'closed', reason: 'unavailable' });
    await ready();
    live('m1', card(prompt()));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Usar' })); });
    expect(notice()).toBeNull();
    expect(screen.getByText('Anel de Seiva: não dá mais para usar isso agora. Nada foi gasto.')).toBeInTheDocument();
  });

  it('asks one at a time, the newest first, and says how many wait', async () => {
    await ready();
    live('m1', card(prompt()));
    live('m2', card(prompt({ id: 'p2', itemName: 'Broche' })));
    expect(within(notice()!).getAllByRole('group')).toHaveLength(1);
    expect(within(notice()!).getByRole('group', { name: 'Mara: usar Broche?' })).toBeInTheDocument();
    expect(notice()).toHaveTextContent('Mais 1 pergunta depois desta');
    await act(async () => { fireEvent.click(within(notice()!).getByRole('button', { name: 'Não usar' })); });
    expect(within(notice()!).getByRole('group', { name: 'Mara: usar Anel de Seiva?' })).toBeInTheDocument();
  });

  it('stays out of the way while a target is being picked', async () => {
    await ready();
    live('m1', card(prompt()));
    act(() => useActionStore.setState({ pending: { actorTokenId: 'a', option: longsword, picked: [], area: null } }));
    expect(notice()).toBeNull();
    act(() => useActionStore.setState({ pending: null }));
    expect(notice()).toBeInTheDocument();
  });

  it('asks the GM only what no player can answer; the rest is on the card', async () => {
    h.role = 'GM';
    await ready();
    live('m1', card(prompt({ asked: { controllerUserIds: ['u1'] } })));
    expect(notice()).toBeNull();
    live('m2', card(prompt({ id: 'p2', characterId: 'c2', itemName: 'Broche', asked: { controllerUserIds: [] } })));
    expect(within(notice()!).getByRole('group', { name: 'Bruno: usar Broche?' })).toBeInTheDocument();
    updated('m2', card(prompt({ id: 'p2', status: 'used', asked: { controllerUserIds: [] } })));
    live('m3', card(prompt({ id: 'p3', asked: { controllerUserIds: ['u1'], gmOnly: true } })));
    expect(notice()).toBeInTheDocument();
  });

  it('never asks a spectator', async () => {
    h.role = 'SPECTATOR';
    await ready();
    expect(h.pending).not.toHaveBeenCalled();
    expect(h.handlers.size).toBe(0);
    expect(notice()).toBeNull();
  });
});
