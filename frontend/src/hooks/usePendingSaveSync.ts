// ============================================
// usePendingSaveSync: keeps pendingSaveStore, which SavePrompt draws, and
// effectPromptStore, which EffectPrompt draws, in step with the server: the
// saves and the items' questions waiting on this user are read back on each
// join of the campaign (a reload, a reconnect), then each card the chat
// receives is handed to both. Mounted once, on the campaign page, so a change
// between its two arrangements neither empties the prompt nor asks again.
// ============================================

import { useEffect } from 'react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { usePendingSaveStore } from '@/stores/pendingSaveStore';
import { useEffectPromptStore } from '@/stores/effectPromptStore';
import type { ChatMessageBroadcast, ChatMessageUpdated } from '@/types';

export function usePendingSaveSync() {
  // No save waits on the GM, who rolls through the card's Roll the rest, but questions do; nothing waits on a spectator.
  const { userRole } = useCampaign();
  const enabled = userRole === 'PLAYER' || userRole === 'GM';
  const { socket, joinedEpoch } = useWebSocket();

  useEffect(() => {
    if (!enabled || joinedEpoch < 1) return;
    void usePendingSaveStore.getState().load().then((listed) => { if (listed) useEffectPromptStore.getState().take(listed); });
  }, [enabled, joinedEpoch]);

  useEffect(() => {
    if (!enabled || !socket) return;
    const apply = (id: string, metadata: unknown) => {
      usePendingSaveStore.getState().apply(id, metadata);
      useEffectPromptStore.getState().apply(id, metadata);
    };
    const onMessage = (data: ChatMessageBroadcast) => apply(data.id, data.metadata);
    const onUpdated = (data: ChatMessageUpdated) => apply(data.id, data.metadata);
    socket.onChatMessage(onMessage);
    socket.onChatMessageUpdated(onUpdated);
    return () => {
      socket.off('chat.message', onMessage);
      socket.off('chat.message.updated', onUpdated);
    };
  }, [enabled, socket]);

  useEffect(() => () => {
    usePendingSaveStore.getState().clear();
    useEffectPromptStore.getState().clear();
  }, []);
}
