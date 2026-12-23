/**
 * What the bar reads of its actor, after the connection came back and when an
 * answer fails: the options are listed and the sheet is read
 * again on each join of the campaign, and a list that failed is no empty one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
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

describe("the actor's sheet", () => {
  const open = () => renderHook(() => useActorSheet('c1'));

  it('is read again when the connection comes back', async () => {
    const { result, rerender } = open();
    await waitFor(() => expect(result.current?.name).toBe('Mara'));
    h.getCharacter.mockResolvedValue({ character: at(2, 'Mara, healed') });
    rejoin(rerender);
    await waitFor(() => expect(result.current?.name).toBe('Mara, healed'));
  });
});
