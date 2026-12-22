/**
 * The chat following what arrives: a tall card, a card that changes, late
 * height and a new layout keep a reader at the newest message there, and one
 * who has scrolled up is told how many arrived and stays where they were.
 */

import { it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { ChatMessageBroadcast, ChatMessageUpdated } from '@/types';

vi.mock('react-router', () => ({ useParams: () => ({ id: 'campaign-1' }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: 'PLAYER', campaign: { id: 'campaign-1', status: 'ACTIVE', memberships: [], characters: [], chatCooldownEnabled: false } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }) }));
let onChat: ((data: ChatMessageBroadcast) => void) | null = null;
let onUpdated: ((data: ChatMessageUpdated) => void) | null = null;
const socket = {
  onChatMessage: (fn: typeof onChat) => { onChat = fn; }, onChatMessageUpdated: (fn: typeof onUpdated) => { onUpdated = fn; },
  onChatSystem: vi.fn(), off: vi.fn(), sendChatMessage: vi.fn(),
};
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, joinedEpoch: 1 }) }));
vi.mock('@/services/message.service', () => ({ getMessages: async () => ({ messages: [], pagination: { limit: 50, hasMore: false, nextCursor: null } }) }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

import ChatPanel from '../ChatPanel';
import { useGameStore } from '@/stores/gameStore';

const observers: Array<{ report: () => void; targets: Element[] }> = [];
const scrolls = vi.fn();

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: scrolls, configurable: true, writable: true });
});
beforeEach(() => {
  observers.length = 0;
  scrolls.mockClear();
  vi.stubGlobal('ResizeObserver', class {
    private readonly entry: { report: () => void; targets: Element[] };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { report: () => callback([], this as unknown as ResizeObserver), targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element) { this.entry.targets.push(target); }
    unobserve() {}
    disconnect() { this.entry.targets = []; }
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** Lay the log out, `height` px of messages in a box, scrolled to `top`, with no event. */
function layOut(log: HTMLElement, height: number, top: number, box = { width: 300, height: 400 }) {
  Object.defineProperty(log, 'scrollHeight', { value: height, configurable: true });
  Object.defineProperty(log, 'clientHeight', { value: box.height, configurable: true });
  Object.defineProperty(log, 'clientWidth', { value: box.width, configurable: true });
  Object.defineProperty(log, 'scrollTop', { value: top, configurable: true, writable: true });
}
/** The box or what it holds changes size, as the browser reports it. */
const resized = (target: Element) => act(() => observers.filter((o) => o.targets.includes(target)).forEach((o) => o.report()));
const messagesOf = (log: HTMLElement) => log.firstElementChild!;
const arrives = (id: string) => act(() => onChat!({ id, userId: 'them', userName: 'Them', content: `Said ${id}`, type: 'PLAYER' as ChatMessageBroadcast['type'], timestamp: new Date().toISOString() }));

async function openAtNewest() {
  render(<ChatPanel />);
  const log = await screen.findByRole('log', { name: 'Chat messages' });
  layOut(log, 2000, 1600);
  resized(log);
  fireEvent.scroll(log);
  scrolls.mockClear();
  return log;
}

it('goes to the end when what it holds gets taller, as an image loads or a card is undone', async () => {
  const log = await openAtNewest();
  layOut(log, 2500, 1600);
  resized(messagesOf(log));
  expect(scrolls).toHaveBeenLastCalledWith({ top: 2500, behavior: 'auto' });
});

it('still follows when a second card lands while it scrolls down to the first', async () => {
  const log = await openAtNewest();
  arrives('m1');
  layOut(log, 2400, 1700);
  fireEvent.scroll(log);
  arrives('m2');
  expect(screen.queryByRole('button', { name: /new message/ })).toBeNull();
  layOut(log, 2800, 1720);
  resized(messagesOf(log));
  expect(scrolls).toHaveBeenLastCalledWith({ top: 2800, behavior: 'auto' });
});

it('goes to the end when a card it holds changes', async () => {
  const log = await openAtNewest();
  arrives('m1');
  scrolls.mockClear();
  vi.useFakeTimers();
  try {
    act(() => onUpdated!({ id: 'm1', metadata: null } as unknown as ChatMessageUpdated));
    act(() => { vi.advanceTimersByTime(100); });
    expect(scrolls).toHaveBeenCalled();
    expect(log).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

it('stays at the newest message when a new layout moves it, whatever scroll event that sends', async () => {
  const log = await openAtNewest();
  layOut(log, 1700, 600, { width: 420, height: 700 });
  fireEvent.scroll(log);
  resized(log);
  expect(scrolls).toHaveBeenLastCalledWith({ top: 1700, behavior: 'auto' });
});

it('counts what arrives below a reader who has scrolled up, and says so to the rest of the table', async () => {
  const log = await openAtNewest();
  expect(useGameStore.getState().chatFollowing).toBe(true);
  layOut(log, 2000, 900);
  fireEvent.scroll(log);
  expect(useGameStore.getState().chatFollowing).toBe(false);
  arrives('m1');
  expect(screen.getByRole('button', { name: '1 new message' })).toBeInTheDocument();
  arrives('m2');
  fireEvent.click(screen.getByRole('button', { name: '2 new messages' }));
  expect(screen.queryByRole('button', { name: /new message/ })).toBeNull();
  expect(useGameStore.getState().chatFollowing).toBe(true);
});

it('keeps the message a scrolled up reader was on under their eyes in a new layout', async () => {
  const log = await openAtNewest();
  arrives('m1');
  arrives('m2');
  const [first, second] = Array.from(messagesOf(log).children) as HTMLElement[];
  const rect = (top: number, height: number) => () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => null }) as DOMRect;
  log.getBoundingClientRect = rect(100, 400);
  first.getBoundingClientRect = rect(-200, 250);
  second.getBoundingClientRect = rect(130, 300);
  layOut(log, 2000, 900);
  fireEvent.scroll(log);
  // Wider, the messages are shorter: the one they were on is 250 px higher.
  layOut(log, 1500, 900, { width: 420, height: 700 });
  second.getBoundingClientRect = rect(-120, 200);
  resized(log);
  expect(log.scrollTop).toBe(650);
});
