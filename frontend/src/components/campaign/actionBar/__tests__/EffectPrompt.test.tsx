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

  it('keeps the question shown until it is answered; another that arrives only raises the count', async () => {
    await ready();
    live('m1', card(prompt()));
    live('m2', card(prompt({ id: 'p2', itemName: 'Broche' })));
    expect(within(notice()!).getAllByRole('group')).toHaveLength(1);
    expect(within(notice()!).getByRole('group', { name: 'Mara: usar Anel de Seiva?' })).toBeInTheDocument();
    expect(notice()).toHaveTextContent('Mais 1 pergunta depois desta');
    await act(async () => { fireEvent.click(within(notice()!).getByRole('button', { name: 'Não usar' })); });
    expect(within(notice()!).getByRole('group', { name: 'Mara: usar Broche?' })).toBeInTheDocument();
    expect(notice()).not.toHaveTextContent('depois desta');
  });

  it('keeps it too when a rejoin lists an older one', async () => {
    const { rerender } = render(<OnThePage />);
    await act(async () => {});
    live('m2', card(prompt({ id: 'p2', itemName: 'Broche' })));
    h.pending.mockResolvedValue([{ messageId: 'm1', card: card(prompt()) }, { messageId: 'm2', card: card(prompt({ id: 'p2', itemName: 'Broche' })) }]);
    h.epoch = 2;
    rerender(<OnThePage />);
    await act(async () => {});
    expect(within(notice()!).getByRole('group', { name: 'Mara: usar Broche?' })).toBeInTheDocument();
    expect(notice()).toHaveTextContent('Mais 1 pergunta depois desta');
  });

  describe('with a second question waiting', () => {
    const use = () => within(notice()!).getByRole('button', { name: 'Usar' });
    const two = async () => {
      await ready();
      live('m1', card(prompt()));
      live('m2', card(prompt({ id: 'p2', itemName: 'Broche' })));
    };
    beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
    afterEach(() => { vi.useRealTimers(); });

    it('a double click answers one', async () => {
      await two();
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      vi.advanceTimersByTime(100);
      await act(async () => { fireEvent.click(use(), { detail: 2 }); });
      expect(h.answer.mock.calls).toEqual([['m1', 'p1', true]]);
      // A finger's second tap comes with no count of its own.
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      expect(h.answer).toHaveBeenCalledTimes(1);
    });

    it('nor does a press made as a slow answer changes the question', async () => {
      let settle: (a: unknown) => void = () => undefined;
      h.answer.mockImplementationOnce(() => new Promise((r) => { settle = r; }));
      await two();
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      vi.advanceTimersByTime(3000);
      await act(async () => { settle({ ok: true, status: 'used' }); });
      vi.advanceTimersByTime(50);
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      expect(h.answer).toHaveBeenCalledTimes(1);
    });

    it('nor one made as another screen closes the one shown', async () => {
      await two();
      vi.advanceTimersByTime(5000);
      updated('m1', card(prompt({ status: 'declined' })));
      vi.advanceTimersByTime(50);
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      expect(h.answer).not.toHaveBeenCalled();
    });

    it('a press of its own answers the second', async () => {
      await two();
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      vi.advanceTimersByTime(700);
      await act(async () => { fireEvent.click(use(), { detail: 1 }); });
      expect(h.answer.mock.calls).toEqual([['m1', 'p1', true], ['m2', 'p2', true]]);
    });

    it('a key held down does not press the button', async () => {
      await two();
      expect(fireEvent.keyDown(use(), { key: 'Enter', repeat: true })).toBe(false);
      expect(fireEvent.keyDown(use(), { key: 'Enter' })).toBe(true);
    });

    it('the keyboard goes on in the notice, off the new buttons', async () => {
      await two();
      act(() => use().focus());
      await act(async () => { fireEvent.click(use()); });
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toContainElement(notice());
    });
  });

  describe('using none of those waiting', () => {
    const none = () => within(notice()!).queryByRole('button', { name: /^Não usar nenhum/ });
    const arrive = (n: number, itemName = `Item ${n}`) => live(`m${n}`, card(prompt({ id: `p${n}`, itemName })));
    /** Questions 1 to `count`, seen for a while. */
    const waiting = async (count: number) => {
      await ready();
      for (let n = 1; n <= count; n += 1) arrive(n);
      vi.advanceTimersByTime(2000);
    };
    const pressNone = (detail = 1) => act(async () => { fireEvent.click(none()!, { detail }); await vi.advanceTimersByTimeAsync(0); });
    const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
      h.answer.mockResolvedValue({ ok: true, status: 'declined' });
    });
    afterEach(() => { vi.useRealTimers(); });

    it('is offered from two up, with how many', async () => {
      await waiting(1);
      expect(none()).toBeNull();
      arrive(2);
      expect(none()).toHaveAccessibleName('Não usar nenhum (2)');
    });

    it('declines each once, in order, within what the server takes a second', async () => {
      await waiting(11);
      await pressNone();
      expect(notice()).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(990); });
      expect(h.answer.mock.calls.length).toBeLessThanOrEqual(10);
      await settle();
      expect(h.answer.mock.calls).toEqual(Array.from({ length: 11 }, (_, i) => [`m${i + 1}`, `p${i + 1}`, false]));
    });

    it('leaves alone a question that arrives meanwhile, which can be answered at once', async () => {
      await waiting(3);
      await pressNone();
      arrive(4, 'Broche');
      expect(within(notice()!).getByRole('group', { name: 'Mara: usar Broche?' })).toBeInTheDocument();
      await settle();
      expect(h.answer).toHaveBeenCalledTimes(3);
      expect(within(notice()!).getByRole('group', { name: 'Mara: usar Broche?' })).toBeInTheDocument();
    });

    it('drops a press made as one more arrives, or right after another answer', async () => {
      await waiting(2);
      arrive(3);
      vi.advanceTimersByTime(100);
      await pressNone();
      expect(h.answer).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2000);
      await act(async () => { fireEvent.click(within(notice()!).getByRole('button', { name: 'Não usar' }), { detail: 1 }); });
      vi.advanceTimersByTime(100);
      await pressNone(2);
      expect(h.answer).toHaveBeenCalledTimes(1);
    });

    it('skips one that closed, or was answered elsewhere, before its turn', async () => {
      await waiting(3);
      await pressNone();
      updated('m2', card(prompt({ id: 'p2', status: 'used' })));
      await settle();
      expect(h.answer.mock.calls.map(([id]) => id)).toEqual(['m1', 'm3']);
    });

    it('stops and says so when an answer never arrives, with the rest still waiting', async () => {
      await waiting(3);
      h.answer.mockResolvedValueOnce({ ok: true, status: 'declined' }).mockResolvedValue({ ok: false, error: 'Not connected to server' });
      await pressNone();
      await settle();
      expect(h.answer).toHaveBeenCalledTimes(2);
      expect(none()).toHaveAccessibleName('Não usar nenhum (2)');
      expect(screen.getByRole('group', { name: 'Mara: usar Item 2?' })).toBeInTheDocument();
      expect(h.answer.mock.calls[1]).toEqual(['m2', 'p2', false]);
    });

    it("leaves the GM's hands off what a player can answer", async () => {
      h.role = 'GM';
      await ready();
      live('m1', card(prompt({ asked: { controllerUserIds: ['u1'] } })));
      for (const n of [2, 3]) live(`m${n}`, card(prompt({ id: `p${n}`, asked: { controllerUserIds: [] } })));
      vi.advanceTimersByTime(2000);
      expect(none()).toHaveAccessibleName('Não usar nenhum (2)');
      await pressNone();
      await settle();
      expect(h.answer.mock.calls.map(([id]) => id)).toEqual(['m2', 'm3']);
    });

    it('keeps the keyboard in the notice', async () => {
      const { container } = render(<OnThePage />);
      await act(async () => {});
      arrive(1); arrive(2);
      vi.advanceTimersByTime(2000);
      act(() => none()!.focus());
      await pressNone();
      expect(document.activeElement).toBe(container.querySelector('[aria-live="polite"]'));
      expect(fireEvent.keyDown(container, { key: 'Enter' })).toBe(true);
    });
  });

  it('is announced from an area that was there before it, which keeps the keyboard when the last question leaves', async () => {
    const { container } = render(<OnThePage />);
    await act(async () => {});
    const area = container.querySelector('[aria-live="polite"]');
    expect(area).not.toBeNull();
    live('m1', card(prompt()));
    expect(area).toContainElement(notice());
    const button = within(notice()!).getByRole('button', { name: 'Usar' });
    act(() => button.focus());
    await act(async () => { fireEvent.click(button); });
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(area);
  });

  it('does not take the keyboard from elsewhere', async () => {
    await ready();
    live('m1', card(prompt()));
    updated('m1', card(prompt({ status: 'used' })));
    expect(document.activeElement).toBe(document.body);
  });

  it.each(['Not your token', 'Ação não encontrada.', 'Espectadores não podem usar ações.'])('leaves when the server says this person may not answer (%s)', async (error) => {
    h.answer.mockResolvedValue({ ok: false, error });
    await ready();
    live('m1', card(prompt()));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Usar' })); });
    expect(notice()).toBeNull();
    expect(screen.getByText('Anel de Seiva: você não pode mais responder a essa pergunta.')).toBeInTheDocument();
  });

  it.each(['No answer from the server', 'Not connected to server'])('stays when the answer never arrived (%s)', async (error) => {
    h.answer.mockResolvedValue({ ok: false, error });
    await ready();
    live('m1', card(prompt()));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Usar' })); });
    expect(within(notice()!).getByRole('button', { name: 'Usar' })).toBeEnabled();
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
