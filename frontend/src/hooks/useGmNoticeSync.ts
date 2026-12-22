// ============================================
// useGmNoticeSync: puts each notice the GM sends this player into
// gmNoticeStore, which GmNoticeCards draws. Mounted once, on the campaign
// page: a notice is raised only as it arrives, so it has to outlast a change
// between the page's two arrangements, each of which draws its own cards.
// ============================================

import { useEffect } from 'react';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useAuth } from '@/contexts/AuthContext';
import { useGmNoticeStore, gmNoticeFor } from '@/stores/gmNoticeStore';
import type { ChatMessageBroadcast } from '@/types';

export function useGmNoticeSync() {
  const { socket } = useWebSocket();
  const { user } = useAuth();

  useEffect(() => {
    if (!socket) return;
    const onMessage = (data: ChatMessageBroadcast) => {
      const notice = gmNoticeFor(data, user?.id);
      if (notice) useGmNoticeStore.getState().add(notice);
    };
    socket.onChatMessage(onMessage);
    return () => {
      socket.off('chat.message', onMessage);
    };
  }, [socket, user?.id]);

  useEffect(() => () => useGmNoticeStore.getState().clear(), []);
}
