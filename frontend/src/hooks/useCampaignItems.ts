/**
 * The campaign library items a sheet names, fetched once each and kept by id.
 *
 * A sheet entry given from the library carries `campaignItemId`; its icon,
 * rarity and effects live in the library. Each distinct id is asked for once
 * each time a sheet opens (`getCampaignItem`, which players may call), so a
 * GM's edit shows on the next opening; what was read before shows meanwhile.
 * An item the server no longer has (404) or has archived is `'removed'`: the
 * sheet shows the entry's stored name and nothing from the library. Any other
 * failure leaves the id out, so the entry shows as a plain item and the next
 * change of ids asks again. Without a campaign nothing is fetched.
 */

import { useEffect, useReducer, useRef } from 'react';
import { api } from '@/services/api';
import { apiErrorStatus } from '@/utils/errors';
import type { CampaignItem } from '@/types/campaignItems';

export type CampaignItemLookup = CampaignItem | 'removed';

const cache = new Map<string, CampaignItemLookup>();
const inflight = new Map<string, Promise<void>>();

const keyOf = (campaignId: string, id: string) => `${campaignId}/${id}`;

function fetchOnce(campaignId: string, id: string): Promise<void> {
  const key = keyOf(campaignId, id);
  let pending = inflight.get(key);
  if (!pending) {
    pending = api
      .getCampaignItem(campaignId, id)
      .then(({ item }) => {
        cache.set(key, item.archivedAt ? 'removed' : item);
      })
      .catch((err: unknown) => {
        if (apiErrorStatus(err) === 404) cache.set(key, 'removed');
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, pending);
  }
  return pending;
}

/** The library item for each id that has one, or `'removed'`; ids still loading are absent. */
export function useCampaignItems(campaignId: string | null | undefined, ids: Array<string | undefined>): Record<string, CampaignItemLookup> {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const wanted = [...new Set(ids.filter((id): id is string => !!id))].sort().join(',');

  const asked = useRef(new Set<string>());

  useEffect(() => {
    if (!campaignId || !wanted) return;
    let alive = true;
    for (const id of wanted.split(',')) {
      const key = keyOf(campaignId, id);
      if (asked.current.has(key) && cache.has(key)) continue;
      asked.current.add(key);
      void fetchOnce(campaignId, id).then(() => {
        if (alive) refresh();
      });
    }
    return () => {
      alive = false;
    };
  }, [campaignId, wanted]);

  const found: Record<string, CampaignItemLookup> = {};
  if (campaignId && wanted) {
    for (const id of wanted.split(',')) {
      const hit = cache.get(keyOf(campaignId, id));
      if (hit) found[id] = hit;
    }
  }
  return found;
}

/** Tests only. */
export function resetCampaignItemsCache(): void {
  cache.clear();
  inflight.clear();
}
