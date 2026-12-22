// ============================================
// An action's result in a toast, while its card is not seen as it lands: the
// chat is not on screen (another tab open, the rail folded, the compact
// layout's sheet closed) or is scrolled up to older messages. A card waiting for saves is said as waiting, and once more when
// its last save is rolled. Draws nothing itself.
// ============================================

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useGameStore, chatOnScreen } from '@/stores/gameStore';
import { claimOwnRest } from './ownRests';
import { cardSummary, pendingSaves } from '../actionCardText';
import type { ActionCardView } from '@/types/actions';
import type { ChatMessageBroadcast, ChatMessageUpdated } from '@/types';

/** The names the server gives a rest's card (services/rest.ts): the rest buttons say the ones they took. */
const RESTS = ['Descanso curto', 'Descanso longo'];

const actionCardOf = (metadata: unknown): ActionCardView | null =>
  typeof metadata === 'object' && metadata !== null && (metadata as { kind?: unknown }).kind === 'action' ? (metadata as ActionCardView) : null;

export default function ActionResultToasts() {
  const { t } = useTranslation();
  const { socket } = useWebSocket();
  const { user } = useAuth();
  const { showToast } = useToast();
  const userId = user?.id;

  useEffect(() => {
    if (!socket) return;
    /** The cards said to be waiting for saves, by message. */
    const waiting = new Set<string>();
    const say = (card: ActionCardView) => {
      const table = useGameStore.getState();
      if (!chatOnScreen(table) || !table.chatFollowing) showToast(cardSummary(t, card), 'info');
    };
    const onMessage = (data: ChatMessageBroadcast) => {
      const card = actionCardOf(data.metadata);
      if (!card || (data.userId === userId && RESTS.includes(card.actionName) && claimOwnRest(data.id))) return;
      if (pendingSaves(card) > 0) waiting.add(data.id);
      say(card);
    };
    const onUpdated = (data: ChatMessageUpdated) => {
      const card = waiting.has(data.id) ? actionCardOf(data.metadata) : null;
      if (!card || pendingSaves(card) > 0) return;
      waiting.delete(data.id);
      // Undone, whole or target by target, there is no result to say.
      if (!card.undoneAt && card.targets.some((tg) => !tg.undoneAt)) say(card);
    };
    socket.onChatMessage(onMessage);
    socket.onChatMessageUpdated(onUpdated);
    return () => {
      socket.off('chat.message', onMessage);
      socket.off('chat.message.updated', onUpdated);
    };
  }, [socket, userId, showToast, t]);

  return null;
}
