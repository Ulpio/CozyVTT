/** The card of an item that fired and only the GM may read comes as the GM's own whisper: drawn as a card, with its buttons, not as its text. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MessageType, type Message } from '@/types';
import { LayoutProvider } from '@/contexts/LayoutContext';

vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: 'GM', campaign: { id: 'c1', characters: [] } }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm' } }) }));
vi.mock('@/services/actions.service', () => ({ actionsService: {} }));

import ChatMessage from '../ChatMessage';

const message = {
  id: 'm1', campaignId: 'c1', userId: 'gm', user: { id: 'gm', displayName: 'Mestre' }, recipientId: 'gm', type: MessageType.WHISPER, content: 'texto do cartão', createdAt: new Date().toISOString(),
  metadata: {
    kind: 'action', actor: { tokenId: 'a', name: 'Sombra' }, actionName: 'Anel de Seiva', mode: 'normal', undo: { mapId: 'm', hp: [], effectUses: [{}] }, targets: [],
    prompts: [{ id: 'p', characterId: 'x', itemName: 'Broche', status: 'open', asked: { controllerUserIds: [], gmOnly: true }, effect: { id: 'e', when: { on: 'kill' }, if: [], do: { do: 'note', text: 'Brilha.' }, limit: { kind: 'oncePerTurn' } } }],
  },
} as unknown as Message;

describe.each([[false], [true]])('a card whispered to the GM (compact: %s)', (compact) => {
  it('is drawn as a card, with Undo and the question', () => {
    const { container } = render(<LayoutProvider compact={compact}><ChatMessage message={message} isCurrentUser whisperLabel="Whisper to yourself" whisperPeer="Mestre" /></LayoutProvider>);
    expect(screen.getByText('Sombra · Anel de Seiva')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use' })).toBeInTheDocument();
    expect(screen.queryByText(/texto do cartão/)).toBeNull();
    expect(container.querySelector('pre')).toBeNull();
  });
});
