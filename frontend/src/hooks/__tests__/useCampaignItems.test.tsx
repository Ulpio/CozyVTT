/** A library item whose fetch failed is asked for again when the ids change, and when the connection comes back. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { resetCampaignItemsCache, useCampaignItems } from '../useCampaignItems';

const getCampaignItem = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({ api: { getCampaignItem } }));
const ws = vi.hoisted(() => ({ value: undefined as { joinedEpoch: number } | undefined }));
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => ws.value }));

const item = (id: string, name: string) => ({ item: { id, name, archivedAt: null } });

beforeEach(() => {
  resetCampaignItemsCache();
  getCampaignItem.mockReset();
  ws.value = undefined;
});

describe('useCampaignItems', () => {
  it('asks again at the next change of ids after a refresh that failed, though an older copy is kept', async () => {
    // An earlier opening of the sheet read the item.
    getCampaignItem.mockResolvedValueOnce(item('a', 'Old'));
    const first = renderHook(() => useCampaignItems('c', ['a']));
    await waitFor(() => expect(first.result.current.a).toBeTruthy());
    first.unmount();

    getCampaignItem.mockRejectedValueOnce(new Error('offline'));
    const { result, rerender } = renderHook(({ ids }) => useCampaignItems('c', ids), { initialProps: { ids: ['a'] } });
    await waitFor(() => expect(getCampaignItem).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.a).toMatchObject({ name: 'Old' });

    getCampaignItem.mockImplementation(async (_c: string, id: string) => item(id, 'New'));
    rerender({ ids: ['a', 'b'] });
    await waitFor(() => expect(result.current.a).toMatchObject({ name: 'New' }));
    // Read in this opening now: another change of ids does not ask for it again.
    const calls = getCampaignItem.mock.calls.length;
    rerender({ ids: ['a'] });
    expect(getCampaignItem).toHaveBeenCalledTimes(calls);
  });

  it('asks again for what could not be read, and only that, when the connection is back in the campaign', async () => {
    ws.value = { joinedEpoch: 1 };
    getCampaignItem.mockImplementation(async (_c: string, id: string) => {
      if (id === 'b') throw new Error('offline');
      return item(id, 'Read');
    });
    const { result, rerender } = renderHook(() => useCampaignItems('c', ['a', 'b']));
    await waitFor(() => expect(result.current.a).toBeTruthy());
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.b).toBeUndefined();

    getCampaignItem.mockClear();
    getCampaignItem.mockImplementation(async (_c: string, id: string) => item(id, 'Back'));
    ws.value = { joinedEpoch: 2 };
    rerender();
    await waitFor(() => expect(result.current.b).toMatchObject({ name: 'Back' }));
    expect(getCampaignItem.mock.calls).toEqual([['c', 'b']]);
  });
});
