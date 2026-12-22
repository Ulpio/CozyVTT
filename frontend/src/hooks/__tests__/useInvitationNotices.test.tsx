/** The dashboard's own live connection: told of invitations, and of nothing else. */

import { it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const { handlers, socket, io } = vi.hoisted(() => {
  const handlers: Record<string, (data?: unknown) => void> = {};
  const socket = {
    on: vi.fn((event: string, handler: (data?: unknown) => void) => { handlers[event] = handler; }),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  return { handlers, socket, io: vi.fn(() => socket) };
});
vi.mock('socket.io-client', () => ({ io }));
vi.mock('@/services/socket', () => ({ liveConnectionTarget: () => ({ origin: '', options: { path: '/socket.io' } }) }));

import { useInvitationNotices } from '../useInvitationNotices';

beforeEach(() => vi.clearAllMocks());

it('tells of an invitation and of one withdrawn, and closes with the page', () => {
  const onChange = vi.fn();
  const { unmount, rerender } = renderHook(() => useInvitationNotices(onChange));
  handlers['invitation.received']({ invitationId: 'i1' });
  expect(onChange).toHaveBeenLastCalledWith();
  handlers['invitation.withdrawn']({ invitationId: 'i1' });
  expect(onChange).toHaveBeenLastCalledWith('i1');
  rerender();
  expect(io).toHaveBeenCalledTimes(1);
  expect(io).toHaveBeenCalledWith('', expect.objectContaining({ forceNew: true }));
  // It joins no campaign, so nobody sees the player arrive at a table.
  expect(socket.emit).not.toHaveBeenCalled();
  unmount();
  expect(socket.disconnect).toHaveBeenCalled();
});

it('reads the list again after a connection that was lost, not after the first one', () => {
  const onChange = vi.fn();
  renderHook(() => useInvitationNotices(onChange));
  handlers.connected();
  expect(onChange).not.toHaveBeenCalled();
  handlers.connected();
  expect(onChange).toHaveBeenCalledTimes(1);
});
