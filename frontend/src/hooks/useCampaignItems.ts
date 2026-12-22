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
 * change of ids, or the connection coming back to the campaign, asks again.
 * Without a campaign nothing is fetched. At a table, an item the server says has
 * changed (`campaign.item.changed`) is dropped and read again by the sheets
 * that show it.
 */

import { useEffect, useReducer, useRef } from 'react';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { api } from '@/services/api';
import { apiErrorStatus } from '@/utils/errors';
import type { CampaignItem, CampaignItemChanged } from '@/types/campaignItems';

export type CampaignItemLookup = CampaignItem | 'removed';

const cache = new Map<string, CampaignItemLookup>();
const inflight = new Map<string, Promise<boolean>>();

const keyOf = (campaignId: string, id: string) => `${campaignId}/${id}`;

/** Fetch one item into the cache; the answer is false when it could not be read. */
function fetchOnce(campaignId: string, id: string): Promise<boolean> {
  const key = keyOf(campaignId, id);
  let pending = inflight.get(key);
  if (!pending) {
    const started: Promise<boolean> = api
      .getCampaignItem(campaignId, id)
      .then(({ item }): CampaignItemLookup => (item.archivedAt ? 'removed' : item))
      .catch((err: unknown) => (apiErrorStatus(err) === 404 ? 'removed' as const : null))
      .then((read) => {
        // The item changed while this was on its way: a later read has the answer.
        const latest = inflight.get(key);
        if (latest !== started) return latest ?? cache.has(key);
        inflight.delete(key);
        if (read) cache.set(key, read);
        return read !== null;
      });
    inflight.set(key, started);
    pending = started;
  }
  return pending;
}

/** The library item for each id that has one, or `'removed'`; ids still loading are absent. */
export function useCampaignItems(campaignId: string | null | undefined, ids: Array<string | undefined>): Record<string, CampaignItemLookup> {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const wanted = [...new Set(ids.filter((id): id is string => !!id))].sort().join(',');

  // A read that failed because the network did is made again once it is back.
  const ws = useOptionalWebSocket();
  const joinedEpoch = ws?.joinedEpoch;
  const socket = ws?.socket;

  const asked = useRef(new Set<string>());

  useEffect(() => {
    if (!campaignId || !wanted) return;
    for (const id of wanted.split(',')) {
      const key = keyOf(campaignId, id);
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      void fetchOnce(campaignId, id).then((read) => {
        if (!read) asked.current.delete(key);
        // Also after the ids have changed: a key asked for once is not asked for again.
        refresh();
      });
    }
  }, [campaignId, wanted, joinedEpoch]);

  useEffect(() => {
    if (!socket || !campaignId || !wanted) return;
    const onChanged = ({ campaignItemId: id }: CampaignItemChanged) => {
      if (!wanted.split(',').includes(id)) return;
      const key = keyOf(campaignId, id);
      cache.delete(key);
      inflight.delete(key);
      refresh();
      void fetchOnce(campaignId, id).then((read) => {
        if (!read) asked.current.delete(key);
        refresh();
      });
    };
    socket.on('campaign.item.changed', onChanged);
    return () => { socket.off('campaign.item.changed', onChanged); };
  }, [socket, campaignId, wanted]);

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
