/**
 * What the library items a 5e character wears change on its sheet, as the
 * server works it out (GET /api/characters/:id/effective).
 *
 * Gives a lookup: the change to a field of the sheet beside the value stored
 * there, or undefined where items leave it alone. It is asked for when a sheet
 * that wears a library item is shown, again when the character is updated,
 * when an item it wears changes in the library and when the connection comes
 * back to the campaign. Until the first answer, and after one that failed, the
 * lookup finds nothing and the sheet shows its stored values. While a later
 * answer is on its way the last one stands, for the fields whose stored value
 * is still the one it started from.
 *
 * A condition marked only on a token is not known here: the route reads the
 * sheet alone.
 */

import { useCallback, useEffect, useReducer, useState } from 'react';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { api } from '@/services/api';
import type { Character } from '@/types';
import type { CampaignItemChanged, EffectiveChange } from '@/types/campaignItems';
import type { FifthEditionCharacterData } from '@/types/game-systems';

/** The change to `field`, from its `stored` value; undefined when it is as stored. */
export type ChangeOf = (field: string, stored: number) => EffectiveChange | undefined;

/** The library ids of what the character wears; an item in the backpack does nothing. */
function wornLibraryIds(character: Character): string {
  const inventory = (character.data as Partial<FifthEditionCharacterData> | null)?.inventory;
  if (!character.campaignId || !Array.isArray(inventory)) return '';
  const ids = inventory.flatMap((i) => (i?.slot !== undefined && i.campaignItemId ? [i.campaignItemId] : []));
  return [...new Set(ids)].sort().join(',');
}

export function useEffectiveSheet(character: Character): ChangeOf {
  const ws = useOptionalWebSocket();
  const socket = ws?.socket;
  const joinedEpoch = ws?.joinedEpoch;
  const [itemChanges, itemChanged] = useReducer((n: number) => n + 1, 0);
  const [answer, setAnswer] = useState<{ id: string; key: string; changes: EffectiveChange[] } | null>(null);
  const { id } = character;
  const worn = wornLibraryIds(character);
  const key = `${id}|${character.updatedAt}|${worn}|${itemChanges}|${joinedEpoch ?? ''}`;

  useEffect(() => {
    if (!worn) return;
    let live = true;
    api.getEffectiveSheet(id)
      .then(({ changes }) => { if (live) setAnswer({ id, key, changes }); })
      .catch(() => { if (live) setAnswer(null); });
    return () => { live = false; };
  }, [id, worn, key]);

  useEffect(() => {
    if (!socket || !worn) return;
    const onChanged = ({ campaignItemId }: CampaignItemChanged) => {
      if (worn.split(',').includes(campaignItemId)) itemChanged();
    };
    socket.on('campaign.item.changed', onChanged);
    return () => { socket.off('campaign.item.changed', onChanged); };
  }, [socket, worn]);

  return useCallback((field, stored) => {
    if (!worn || answer?.id !== id) return undefined;
    const change = answer.changes.find((c) => c.field === field);
    if (!change || change.to === stored) return undefined;
    if (answer.key !== key && change.from !== stored) return undefined;
    return { ...change, from: stored };
  }, [answer, id, key, worn]);
}
