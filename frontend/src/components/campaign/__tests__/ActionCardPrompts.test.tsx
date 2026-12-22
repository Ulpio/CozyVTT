/** The questions of items that fired, on their card in the chat: who is offered the buttons, what the answer leaves, and why one closed. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import type { ActionCardPrompt, ActionCardView } from '@/types/actions';

const h = vi.hoisted(() => ({ role: 'PLAYER', answer: vi.fn() }));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: h.role, campaign: { id: 'camp-1', characters: [{ id: 'c1', userId: 'u1', name: 'Mara' }] } }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/services/actions.service', () => ({ actionsService: { answerEffect: (...a: unknown[]) => h.answer(...a) } }));

import ActionCardMessage from '../ActionCardMessage';
import { useEffectPromptStore } from '@/stores/effectPromptStore';

const prompt = (over: Partial<ActionCardPrompt> = {}): ActionCardPrompt => ({
  id: 'p1', characterId: 'c1', itemName: 'Anel de Seiva', status: 'open',
  effect: { id: 'e', when: { on: 'takeDamage' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'charges', max: 3, recharge: 'long' } },
  ...over,
});
const card = (prompts: ActionCardPrompt[], over: object = {}) => ({
  kind: 'action', actor: { tokenId: 'g', name: 'Goblin' }, actionName: 'Cimitarra', mode: 'normal', targets: [], undo: {}, prompts, ...over,
}) as unknown as ActionCardView;
const draw = (c: ActionCardView) => render(<ActionCardMessage messageId="m1" card={c} />);
const question = () => screen.getByRole('group', { name: 'Mara: usar Anel de Seiva?' });
const press = (name: string) => act(async () => { fireEvent.click(within(question()).getByRole('button', { name })); });

beforeEach(async () => {
  h.role = 'PLAYER';
  h.answer.mockReset();
  useEffectPromptStore.getState().clear();
  await i18n.changeLanguage('pt-BR');
});
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('a question on the card', () => {
  it('names the character and the item, with its sentence and what a yes spends, and sends the answer', async () => {
    h.answer.mockResolvedValue({ ok: true, status: 'used' });
    draw(card([prompt()]));
    expect(question()).toHaveTextContent('Ao receber dano: recupera 5 PV');
    expect(question()).toHaveTextContent('Gasta 1 carga.');
    await press('Usar');
    expect(h.answer).toHaveBeenCalledWith('m1', 'p1', true);
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
    expect(screen.getByText('Usado: Anel de Seiva')).toBeInTheDocument();
  });

  it('declines with "Não usar"', async () => {
    h.answer.mockResolvedValue({ ok: true, status: 'declined' });
    draw(card([prompt()]));
    await press('Não usar');
    expect(h.answer).toHaveBeenCalledWith('m1', 'p1', false);
    expect(screen.getByText('Não usado: Anel de Seiva')).toBeInTheDocument();
  });

  it('shows why an answer came too late, and takes the buttons away', async () => {
    h.answer.mockResolvedValue({ ok: true, status: 'closed', reason: 'charges' });
    draw(card([prompt()]));
    await press('Usar');
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
    expect(screen.getByText('Anel de Seiva: sem usos restantes. Nada foi gasto.')).toBeInTheDocument();
  });

  it('takes the buttons away when another answered first', async () => {
    h.answer.mockResolvedValue({ ok: false, error: 'Essa pergunta já foi respondida.' });
    draw(card([prompt()]));
    await press('Usar');
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
    expect(screen.getByText('Anel de Seiva: essa pergunta já foi respondida.')).toBeInTheDocument();
  });

  it('keeps the buttons when the server did not answer', async () => {
    h.answer.mockResolvedValue({ ok: false, error: 'No answer from the server' });
    draw(card([prompt()]));
    await press('Usar');
    expect(within(question()).getByRole('button', { name: 'Usar' })).toBeEnabled();
  });

  it('takes the buttons away when this person may no longer answer', async () => {
    h.answer.mockResolvedValue({ ok: false, error: 'Not your token' });
    draw(card([prompt()]));
    await press('Usar');
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
    expect(screen.getByText('Anel de Seiva: você não pode mais responder a essa pergunta.')).toBeInTheDocument();
  });

  it('a double click answers one of two questions, though the second moves up', async () => {
    h.answer.mockResolvedValue({ ok: true, status: 'used' });
    draw(card([prompt(), prompt({ id: 'p2', itemName: 'Broche' })]));
    await press('Usar');
    const second = within(screen.getByRole('group', { name: 'Mara: usar Broche?' })).getByRole('button', { name: 'Usar' });
    await act(async () => { fireEvent.click(second, { detail: 2 }); });
    expect(h.answer).toHaveBeenCalledTimes(1);
  });

  it('keeps the keyboard on the card when the buttons go', async () => {
    h.answer.mockResolvedValue({ ok: true, status: 'used' });
    draw(card([prompt()]));
    act(() => within(question()).getByRole('button', { name: 'Usar' }).focus());
    await press('Usar');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toContainElement(screen.getByText('Usado: Anel de Seiva'));
  });

  it('follows the card when another screen answers', () => {
    const { rerender } = draw(card([prompt()]));
    rerender(<ActionCardMessage messageId="m1" card={card([prompt({ status: 'declined' })])} />);
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
    expect(screen.getByText('Não usado: Anel de Seiva')).toBeInTheDocument();
  });

  it.each([
    ['item', 'o item não está mais em uso'],
    ['once-per-turn', 'já foi usado neste turno'],
    ['gone', 'o personagem não está mais no mapa'],
    ['target', 'a outra criatura não está mais no mapa'],
    ['undone', 'a ação foi desfeita'],
  ] as const)('says %s in words', (reason, text) => {
    draw(card([prompt({ status: 'closed', reason })]));
    expect(screen.getByText(`Anel de Seiva: ${text}. Nada foi gasto.`)).toBeInTheDocument();
  });

  it('does not hint at what a player was not told', () => {
    draw(card([prompt({ status: 'closed', reason: 'unavailable' })]));
    const line = screen.getByText(/^Anel de Seiva:/);
    expect(line).toHaveTextContent('Anel de Seiva: não dá mais para usar isso agora. Nada foi gasto.');
    expect(line.textContent).not.toMatch(/criatura|alvo|mestre|ver/);
  });

  it('offers the GM the buttons, and a spectator none', () => {
    h.role = 'GM';
    const asked = { asked: { controllerUserIds: ['u2'] } };
    const { unmount } = draw(card([prompt(asked)]));
    expect(within(question()).getByRole('button', { name: 'Usar' })).toBeInTheDocument();
    unmount();
    h.role = 'SPECTATOR';
    draw(card([prompt()]));
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
  });

  it('offers nothing on a card that was undone', () => {
    draw(card([prompt()], { undoneAt: 'x' }));
    expect(screen.queryByRole('button', { name: 'Usar' })).toBeNull();
  });
});
