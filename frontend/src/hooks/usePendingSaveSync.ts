// ============================================
// usePendingSaveSync: keeps pendingSaveStore, which SavePrompt draws, in step
// with the server: the saves waiting on this player are read back on each
// join of the campaign (a reload, a reconnect), then each card the chat
// receives is handed to it. Mounted once, on the campaign page, so a change
// between its two arrangements neither empties the prompt nor asks again.
// ============================================

import { useEffect } from 'react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { usePendingSaveStore } from '@/stores/pendingSaveStore';
import type { ChatMessageBroadcast, ChatMessageUpdated } from '@/types';

export function usePendingSaveSync() {
  // The GM rolls through the card's Roll the rest; a spectator rolls nothing.
  const enabled = useCampaign().userRole === 'PLAYER';
  const { socket, joinedEpoch } = useWebSocket();

  useEffect(() => {
    if (!enabled || joinedEpoch < 1) return;
    void usePendingSaveStore.getState().load();
  }, [enabled, joinedEpoch]);

  useEffect(() => {
    if (!enabled || !socket) return;
    const onMessage = (data: ChatMessageBroadcast) => usePendingSaveStore.getState().apply(data.id, data.metadata);
    const onUpdated = (data: ChatMessageUpdated) => usePendingSaveStore.getState().apply(data.id, data.metadata);
    socket.onChatMessage(onMessage);
    socket.onChatMessageUpdated(onUpdated);
    return () => {
      socket.off('chat.message', onMessage);
      socket.off('chat.message.updated', onUpdated);
    };
  }, [enabled, socket]);

  useEffect(() => () => usePendingSaveStore.getState().clear(), []);
}
