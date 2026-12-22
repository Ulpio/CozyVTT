/** The GM's notice as a card over the player's map, and its label in the chat. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MessageType } from '@/types';
import type { ChatMessageBroadcast, Message } from '@/types';

const ws = { handlers: new Map<string, (data: ChatMessageBroadcast) => void>() };
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    socket: {
      onChatMessage: (fn: (d: ChatMessageBroadcast) => void) => ws.handlers.set('chat.message', fn),
      off: (e: string) => ws.handlers.delete(e),
    },
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Ash' } }) }));
const table = vi.hoisted(() => ({ campaign: null as { characters: { id: string; name: string }[] } | null }));
vi.mock('@/contexts/CampaignContext', () => ({ useOptionalCampaign: () => table }));
vi.mock('@/utils/localItemIcons', () => ({
  loadLocalItemIcons: () => Promise.resolve(),
  localItemIconUrl: () => null,
  libraryIconUrl: () => undefined,
  localItemIconsVersion: () => 0,
  subscribeLocalItemIcons: () => () => {},
}));

vi.mock('@/components/character-sheets/fifth-edition/components/ItemIcon', async (orig) => {
  const m = await orig<typeof import('@/components/character-sheets/fifth-edition/components/ItemIcon')>();
  return { ...m, ItemIcon: vi.fn(m.ItemIcon) };
});

import GmNoticeCards from '../GmNoticeCards';
import { useGmNoticeSync } from '@/hooks/useGmNoticeSync';
import ChatMessage from '../ChatMessage';
import { useGmNoticeStore } from '@/stores/gmNoticeStore';
import { useActionStore } from '@/stores/actionStore';
import { ItemIcon } from '@/components/character-sheets/fifth-edition/components/ItemIcon';

const noticeRow: Message = {
  id: 'n1', campaignId: 'c', userId: 'dm', user: { id: 'dm', displayName: 'Dana' }, type: MessageType.WHISPER,
  content: 'Meet me at the inn', metadata: null, createdAt: new Date().toISOString(), recipientId: 'me', recipient: null,
};

/** The cards, with their store fed as the campaign page does it. */
function OnThePage() {
  useGmNoticeSync();
  return <GmNoticeCards />;
}

const notice = (id: string, content: string, extra: Partial<ChatMessageBroadcast> = {}): ChatMessageBroadcast => ({
  id, userId: 'dm', userName: 'Dana', content, type: MessageType.WHISPER, timestamp: '2026-11-19T10:00:00.000Z',
  recipientId: 'me', recipientName: 'Ash', metadata: { kind: 'gmNotice', characterId: 'c1' }, ...extra,
});
const send = (data: ChatMessageBroadcast) => act(() => { ws.handlers.get('chat.message')?.(data); });

beforeEach(() => {
  cleanup();
  ws.handlers.clear();
  useGmNoticeStore.getState().clear();
  table.campaign = null;
  useActionStore.setState({ pending: null });
});

describe('the GM notice cards', () => {
  it('shows a notice for me and closes it', () => {
    render(<OnThePage />);
    send(notice('n1', 'Meet me at the inn'));
    expect(screen.getByText('Meet me at the inn')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Meet me at the inn')).not.toBeInTheDocument();
  });

  it('groups several in one card, counted, the newest on top, which one press closes', () => {
    render(<OnThePage />);
    send(notice('n1', 'First'));
    send(notice('n2', 'Second'));
    const texts = screen.getAllByTestId('gm-notice-text').map((e) => e.textContent);
    expect(texts).toEqual(['Second', 'First']);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('GM notice (2)');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryAllByTestId('gm-notice-text')).toHaveLength(0);
  });

  it('leaves by itself some seconds after the last one arrived', () => {
    vi.useFakeTimers();
    try {
      render(<OnThePage />);
      send(notice('n1', 'First'));
      act(() => { vi.advanceTimersByTime(8000); });
      send(notice('n2', 'Second'));
      act(() => { vi.advanceTimersByTime(8000); });
      expect(screen.getAllByTestId('gm-notice-text')).toHaveLength(2);
      act(() => { vi.advanceTimersByTime(5000); });
      expect(screen.queryAllByTestId('gm-notice-text')).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });

  it('stays while the pointer or the keyboard is on it', () => {
    vi.useFakeTimers();
    try {
      render(<OnThePage />);
      send(notice('n1', 'A long letter'));
      fireEvent.pointerEnter(screen.getByRole('status'));
      act(() => { vi.advanceTimersByTime(60000); });
      expect(screen.getByText('A long letter')).toBeInTheDocument();
      fireEvent.pointerLeave(screen.getByRole('status'));
      act(() => { vi.advanceTimersByTime(13000); });
      expect(screen.queryByText('A long letter')).not.toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('is out of the way while a target is being picked, and comes back after', () => {
    vi.useFakeTimers();
    try {
      render(<OnThePage />);
      send(notice('n1', 'You received: Rope'));
      act(() => { useActionStore.setState({ pending: { actorTokenId: 't' } as never }); });
      expect(screen.queryByText('You received: Rope')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(60000); });
      act(() => { useActionStore.setState({ pending: null }); });
      expect(screen.getByText('You received: Rope')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('shows nothing for someone else, a plain whisper, or the GM who sent it', () => {
    render(<OnThePage />);
    send(notice('n1', 'For Bruno', { recipientId: 'bruno' }));
    send(notice('n2', 'Just a whisper', { metadata: undefined }));
    send(notice('n3', 'Sent by me', { userId: 'me', recipientId: 'dm' }));
    expect(screen.queryAllByTestId('gm-notice-text')).toHaveLength(0);
  });

  it('shows the same notice once when it arrives twice', () => {
    render(<OnThePage />);
    send(notice('n1', 'Once'));
    send(notice('n1', 'Once'));
    expect(screen.getAllByTestId('gm-notice-text')).toHaveLength(1);
  });

  it('shows an item notice with its icon', () => {
    render(<OnThePage />);
    send(notice('n1', 'Você recebeu: Flechas ×20', { metadata: { kind: 'gmNotice', characterId: 'c1', item: { name: 'Flechas', quantity: 20 } } }));
    expect(screen.getByText('Você recebeu: Flechas ×20')).toBeInTheDocument();
    expect(screen.getByTestId('item-icon')).toBeInTheDocument();
  });

  it('names the character that got the item, on the card and in the chat', () => {
    table.campaign = { characters: [{ id: 'c1', name: 'Zilda' }, { id: 'c2', name: 'Bento' }] };
    const given = { kind: 'gmNotice', characterId: 'c1', item: { name: 'Flechas', quantity: 20 } };
    render(<OnThePage />);
    send(notice('n1', 'Você recebeu: Flechas ×20', { metadata: given }));
    send(notice('n2', 'Meet me at the inn'));
    expect(screen.getAllByTestId('gm-notice-text').map((e) => e.textContent)).toEqual(['Meet me at the inn', 'Zilda received: Flechas ×20']);
    cleanup();
    render(<ChatMessage message={{ ...noticeRow, content: 'Você recebeu: Flechas ×20', metadata: given }} whisperLabel="Whisper from Dana" whisperPeer="Dana" sentByGM />);
    expect(screen.getByText('Zilda received: Flechas ×20')).toBeInTheDocument();
  });

  it('says a whisper to oneself is for oneself alone', () => {
    render(<ChatMessage message={{ ...noticeRow, userId: 'me', recipientId: 'me' }} isCurrentUser whisperLabel="Whisper to Ash" whisperPeer="Ash" />);
    expect(screen.getByText('Only you can see this.')).toBeInTheDocument();
    expect(screen.queryByText(/Only you and/)).not.toBeInTheDocument();
  });

  it('hands the item icon the compendium reference, when the notice has one', () => {
    render(<OnThePage />);
    const ref = { bookId: 'b1', slug: 'flechas-20' };
    send(notice('n1', 'Você recebeu: Flechas ×20', { metadata: { kind: 'gmNotice', characterId: 'c1', item: { name: 'Flechas', quantity: 20, compendiumRef: ref } } }));
    expect(vi.mocked(ItemIcon).mock.calls[vi.mocked(ItemIcon).mock.calls.length - 1]![0].item).toEqual({ name: 'Flechas', compendiumRef: ref });
  });

  it('gives the icon the name alone for a free item', () => {
    render(<OnThePage />);
    send(notice('n1', 'x', { metadata: { kind: 'gmNotice', characterId: 'c1', item: { name: 'Mapa', quantity: 1 } } }));
    expect(vi.mocked(ItemIcon).mock.calls[vi.mocked(ItemIcon).mock.calls.length - 1]![0].item).toEqual({ name: 'Mapa' });
  });

  it('shows nothing when a history page is loaded (only the live stream raises cards)', () => {
    render(<OnThePage />);
    expect(screen.queryAllByTestId('gm-notice-text')).toHaveLength(0);
  });
});

describe('a notice in the chat', () => {
  const row = (metadata: Message['metadata']): Message => ({
    id: 'n1', campaignId: 'c', userId: 'dm', user: { id: 'dm', displayName: 'Dana' }, type: MessageType.WHISPER,
    content: 'Meet me at the inn', metadata, createdAt: new Date().toISOString(), recipientId: 'me', recipient: null,
  });

  it('is labelled GM notice and does not print its metadata', () => {
    render(<ChatMessage message={row({ kind: 'gmNotice', characterId: 'c1' })} whisperLabel="Whisper from Dana" whisperPeer="Dana" sentByGM />);
    expect(screen.getByText('GM notice')).toBeInTheDocument();
    expect(screen.queryByText(/Whisper from/)).not.toBeInTheDocument();
    expect(screen.queryByText(/characterId/)).not.toBeInTheDocument();
    expect(screen.getByText('Meet me at the inn')).toBeInTheDocument();
  });

  it('tells the GM who got the notice, and the recipient just sees GM notice', () => {
    const { rerender } = render(<ChatMessage message={row({ kind: 'gmNotice', characterId: 'c1' })} isCurrentUser whisperLabel="Whisper to Ana" whisperPeer="Ana" sentByGM />);
    expect(screen.getByText('GM notice to Ana')).toBeInTheDocument();
    rerender(<ChatMessage message={row({ kind: 'gmNotice', characterId: 'c1' })} whisperLabel="Whisper from Dana" whisperPeer="Dana" sentByGM />);
    expect(screen.getByText('GM notice')).toBeInTheDocument();
  });

  it('keeps the whisper label on a plain whisper', () => {
    render(<ChatMessage message={row(null)} whisperLabel="Whisper from Dana" whisperPeer="Dana" />);
    expect(screen.getByText('Whisper from Dana')).toBeInTheDocument();
  });
});
