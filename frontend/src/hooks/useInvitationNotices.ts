/**
 * Tell a page outside any campaign that the player's invitations changed.
 *
 * It opens a live connection of its own, as services/liveConnectionCheck does.
 * A connection is in its user's own room from the moment the server takes its
 * sign-in, which is where invitations are sent, and this one sends nothing, so
 * it never joins a campaign and nobody sees the player arrive at a table.
 */

import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { liveConnectionTarget } from '@/services/socket';

/** `onChange` gets the id of an invitation that was withdrawn, or nothing when there may be a new one. */
export function useInvitationNotices(onChange: (withdrawnId?: string) => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });

  useEffect(() => {
    const { origin, options } = liveConnectionTarget();
    const socket = io(origin, { ...options, forceNew: true, reconnectionDelayMax: 30_000 });
    let connectedBefore = false;
    // `connected` is the server's word that it took the sign-in. After a
    // connection that was lost, what was sent meanwhile has to be read.
    socket.on('connected', () => {
      if (connectedBefore) latest.current();
      connectedBefore = true;
    });
    socket.on('invitation.received', () => latest.current());
    socket.on('invitation.withdrawn', (data: { invitationId: string }) => latest.current(data.invitationId));
    return () => {
      socket.disconnect();
    };
  }, []);
}
