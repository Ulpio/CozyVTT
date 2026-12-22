/** A library item whose fetch failed is asked for again when the ids change. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { resetCampaignItemsCache, useCampaignItems } from '../useCampaignItems';

const getCampaignItem = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({ api: { getCampaignItem } }));

const item = (id: string, name: string) => ({ item: { id, name, archivedAt: null } });

beforeEach(() => {
  resetCampaignItemsCache();
  getCampaignItem.mockReset();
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
});
