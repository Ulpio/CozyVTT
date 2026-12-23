/**
 * What the bar reads of its actor, after the connection came back and when an
 * answer fails or comes late: the options are listed and the sheet is read
 * again on each join of the campaign, a list that failed is no empty one, and
 * a sheet older than the one held is not taken. A first list that failed is
 * asked for again a few times, then by hand.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { longsword, fireBolt } from './barHarness';

const h = vi.hoisted(() => ({
  epoch: 1, listActions: vi.fn(), getCharacter: vi.fn(), handlers: new Map<string, (data: unknown) => void>(),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => ({ joinedEpoch: h.epoch }) }));
vi.mock('@/services/socket', () => ({
  default: {
    listActions: h.listActions,
    on: (event: string, fn: (data: unknown) => void) => { h.handlers.set(event, fn); },
    off: () => undefined,
  },
}));
vi.mock('@/services/api', () => ({ api: { getCharacter: h.getCharacter } }));

import { useActionList } from '../useActionOptions';
import { useActorSheet } from '../useBarActor';

const refused = { ok: false, error: 'No answer' };
const listed = (...options: unknown[]) => ({ ok: true, options });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const at = (second: number, name: string) => ({ id: 'c1', name, updatedAt: `2026-01-01T00:00:0${second}.000Z` });
const rejoin = (rerender: () => void) => { h.epoch += 1; rerender(); };

beforeEach(() => {
  h.epoch = 1;
  h.handlers.clear();
  h.listActions.mockReset().mockResolvedValue(listed(longsword));
  h.getCharacter.mockReset().mockResolvedValue({ character: at(1, 'Mara') });
});

describe("the actor's options", () => {
  const open = (actor = 't1') => renderHook(({ id }) => useActionList('map-1', id, ''), { initialProps: { id: actor } });

  it('are listed again when the connection comes back', async () => {
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.options).toEqual([longsword]));
    h.listActions.mockResolvedValue(listed(fireBolt));
    rejoin(() => rerender({ id: 't1' }));
    await waitFor(() => expect(result.current.options).toEqual([fireBolt]));
  });

  it.each([['refused', () => Promise.resolve(refused)], ['thrown', () => Promise.reject(new Error('gone'))]])('stay as last listed when a list is %s', async (_, fail) => {
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.options).toEqual([longsword]));
    h.listActions.mockImplementation(fail);
    rejoin(() => rerender({ id: 't1' }));
    await settle();
    expect(h.listActions).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual({ options: [longsword] });
  });

  it('are still loading, not none, when the first list failed, until one arrives', async () => {
    h.listActions.mockResolvedValue(refused);
    const { result, rerender } = open();
    await settle();
    expect(result.current).toEqual({ options: [], loading: true });
    h.listActions.mockResolvedValue(listed(longsword));
    rejoin(() => rerender({ id: 't1' }));
    await waitFor(() => expect(result.current).toEqual({ options: [longsword] }));
  });

  it("are never another actor's when its own list failed", async () => {
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.options).toEqual([longsword]));
    h.listActions.mockResolvedValue(refused);
    rerender({ id: 't2' });
    await settle();
    expect(result.current).toEqual({ options: [], loading: true });
  });
});

describe('a first list that failed', () => {
  const open = (actor = 't1') => renderHook(({ id }) => useActionList('map-1', id, ''), { initialProps: { id: actor } });
  // In steps: what a timer sets is rendered only as its act ends.
  const pass = async (ms: number) => {
    for (let at = 0; at <= ms; at += 100) await act(async () => { await vi.advanceTimersByTimeAsync(at ? 100 : 0); });
  };
  const asked = () => h.listActions.mock.calls.length;

  beforeEach(() => { vi.useFakeTimers(); h.listActions.mockResolvedValue(refused); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([['refused', () => Promise.resolve(refused)], ['thrown', () => Promise.reject(new Error('gone'))]])('is asked for again after 3 s when %s', async (_, fail) => {
    h.listActions.mockImplementation(fail);
    const { result } = open();
    await pass(2900);
    expect(asked()).toBe(1);
    h.listActions.mockResolvedValue(listed(longsword));
    await pass(200);
    expect(asked()).toBe(2);
    expect(result.current).toEqual({ options: [longsword] });
    await pass(20000);
    expect(asked()).toBe(2);
  });

  it('is asked for 3 more times at most, then left to be asked for by hand', async () => {
    const { result } = open();
    await pass(8900);
    expect(asked()).toBe(3);
    expect(result.current).toEqual({ options: [], loading: true });
    await pass(200);
    expect(asked()).toBe(4);
    expect(result.current).toEqual({ options: [], retry: expect.any(Function) });
    await pass(60000);
    expect(asked()).toBe(4);
  });

  it('is asked for once each time by hand, and the offer stands until it comes', async () => {
    const { result } = open();
    await pass(10000);
    act(() => result.current.retry!());
    await pass(60000);
    expect(asked()).toBe(5);
    expect(result.current.retry).toBeDefined();
    h.listActions.mockResolvedValue(listed(longsword));
    act(() => result.current.retry!());
    await pass(0);
    expect(result.current).toEqual({ options: [longsword] });
  });

  it('is counted anew for another actor, and for the same one shown again', async () => {
    const { result, rerender } = open();
    await pass(10000);
    for (const id of ['t2', 't1']) {
      h.listActions.mockClear();
      rerender({ id });
      expect(result.current).toEqual({ options: [], loading: true });
      await pass(60000);
      expect(h.listActions.mock.calls.length).toBe(4);
      expect(result.current.retry).toBeDefined();
    }
  });

  it('is not counted anew when something else has it listed again', async () => {
    const { result, rerender } = open();
    await pass(10000);
    rejoin(() => rerender({ id: 't1' }));
    await pass(60000);
    expect(asked()).toBe(5);
    expect(result.current.retry).toBeDefined();
  });

  it('is not asked for again once the bar is gone', async () => {
    const { unmount } = open();
    await pass(100);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await pass(60000);
    expect(asked()).toBe(1);
  });

  it('is only the first: with a list held, a failure waits for the next change', async () => {
    h.listActions.mockResolvedValue(listed(longsword));
    const { result, rerender } = open();
    await pass(0);
    h.listActions.mockResolvedValue(refused);
    rejoin(() => rerender({ id: 't1' }));
    await pass(60000);
    expect(asked()).toBe(2);
    expect(result.current).toEqual({ options: [longsword] });
  });
});

describe("the actor's sheet", () => {
  const open = () => renderHook(() => useActorSheet('c1'));

  it('is read again when the connection comes back', async () => {
    const { result, rerender } = open();
    await waitFor(() => expect(result.current?.name).toBe('Mara'));
    h.getCharacter.mockResolvedValue({ character: at(2, 'Mara, healed') });
    rejoin(rerender);
    await waitFor(() => expect(result.current?.name).toBe('Mara, healed'));
  });

  it('is not put back by a reply older than the one held', async () => {
    let reply = (_: unknown) => undefined as void;
    h.getCharacter.mockReturnValue(new Promise((r) => { reply = r; }));
    const { result } = open();
    act(() => { h.handlers.get('character.updated')!({ characterId: 'c1', character: at(3, 'Newest') }); });
    await act(async () => { reply({ character: at(2, 'Late') }); });
    expect(result.current?.name).toBe('Newest');
    act(() => { h.handlers.get('character.updated')!({ characterId: 'c1', character: at(4, 'Newer still') }); });
    expect(result.current?.name).toBe('Newer still');
  });
});
