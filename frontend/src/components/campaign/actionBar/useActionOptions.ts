// ============================================
// What the actor can do, as the server lists it
//
// Fetched again when the actor token changes, when the connection comes back
// to the campaign or when `refreshKey` changes (the character's sheet updated:
// a spell learned, a slot spent). A list that fails is no empty one: the last
// for the same actor stands. When none has come yet it is asked for again a few
// times (a refusal may be for good), then left to `retry`. While what is
// listed has a recharge on it, also whenever the token object itself is new
// (the map sent again): a player is never sent the spent mark, so this is how
// their button follows the GM's roll. An answer for an actor no longer shown
// is dropped.
//
// An item effect usable once a turn is listed with no use left once the turn's
// spend has it, so whoever asks what can still be chosen reads one number.
// ============================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import socketClient from '@/services/socket';
import type { CampaignItemChanged } from '@/types/campaignItems';
import { actionsService } from '@/services/actions.service';
import { useGameStore } from '@/stores/gameStore';
import type { ActionCombatTurn, ActionList, ActionOption } from '@/types/actions';

function withTurnSpent({ options, combat }: ActionList): ActionOption[] {
  const used = combat?.spend.oncePerTurn ?? [];
  if (used.length === 0) return options;
  return options.map((option) => (option.itemOptions?.some((o) => used.includes(o.key))
    ? { ...option, itemOptions: option.itemOptions.map((o) => (used.includes(o.key) ? { ...o, usesLeft: 0 } : o)) }
    : option));
}

/** The fight's turn and what it has spent, as part of what the options are listed again by; empty outside a fight. */
export const useCombatKey = (): string =>
  useGameStore((s) => (s.combat.active ? `${s.combat.currentTokenId}|${s.combat.round}|${JSON.stringify(s.combat.spend)}` : ''));

/** How long a burst of library edits is waited out. */
const ITEM_CHANGES_MS = 400;

/** Counts the times a library item among `carried` (ids joined by commas) changed, a burst as one: part of what the bar is listed again by. */
export function useCarriedItemChanges(carried: string): number {
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    if (!carried) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = ({ campaignItemId }: CampaignItemChanged) => {
      if (!carried.split(',').includes(campaignItemId)) return;
      clearTimeout(timer);
      timer = setTimeout(() => setChanges((n) => n + 1), ITEM_CHANGES_MS);
    };
    socketClient.on('campaign.item.changed', onChanged);
    return () => {
      clearTimeout(timer);
      socketClient.off('campaign.item.changed', onChanged);
    };
  }, [carried]);
  return changes;
}

/** How long after a first list that failed it is asked for again, and how many times at most. */
const RETRY_MS = 3000;
const MAX_RETRIES = 3;

/**
 * The options with the actor's turn when it is in a fight (`combat`), and
 * `loading` until this actor's first answer; listed again when `refreshKey`
 * changes. `retry` in place of `loading` when that answer never came: it asks
 * once more.
 */
export function useActionList(
  mapId: string | null | undefined,
  actorTokenId: string | null,
  refreshKey: string | number | undefined,
  token?: object,
): { options: ActionOption[]; combat?: ActionCombatTurn; loading?: true; retry?: () => void } {
  const joinedEpoch = useOptionalWebSocket()?.joinedEpoch;
  const [answer, setAnswer] = useState<{ key: string; list: ActionList } | null>(null);
  const key = `${mapId}:${actorTokenId}`;
  const list = answer && answer.key === key ? answer.list : null;
  // The first list's retries, counted anew for each actor; `byHand` counts the presses.
  const [tries, setTries] = useState({ key, n: 0, byHand: 0, failed: false });
  if (tries.key !== key) setTries({ key, n: 0, byHand: 0, failed: false });
  const { n: tried, byHand } = tries;
  const heldKey = useRef<string | null>(null);
  const options = useMemo(() => (list ? withTurnSpent(list) : []), [list]);

  // Counts the token objects seen while a recharge is listed.
  const seen = useRef<{ token: object | undefined; n: number }>({ token, n: 0 });
  if (seen.current.token !== token) {
    seen.current = { token, n: seen.current.n + (options.some((o) => o.recharge) ? 1 : 0) };
  }
  const tokenSeen = seen.current.n;

  useEffect(() => {
    if (!mapId || !actorTokenId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    actionsService.list(mapId, actorTokenId)
      .catch(() => null)
      .then((listed) => {
        if (!live) return;
        if (listed) {
          heldKey.current = key;
          setAnswer({ key, list: listed });
        } else if (heldKey.current === key) {
          // The last list stands.
        } else if (tried < MAX_RETRIES) {
          timer = setTimeout(() => setTries((was) => ({ ...was, n: was.n + 1 })), RETRY_MS);
        } else {
          setTries((was) => ({ ...was, failed: true }));
        }
      });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [mapId, actorTokenId, key, refreshKey, tokenSeen, joinedEpoch, tried, byHand]);

  if (!list && tries.failed) return { options, retry: () => setTries((was) => ({ ...was, byHand: was.byHand + 1 })) };
  if (!list) return { options, loading: true };
  return list.combat ? { options, combat: list.combat } : { options };
}

/** Just the options, for what does not read the turn. */
export function useActionOptions(
  mapId: string | null | undefined,
  actorTokenId: string | null,
  refreshKey: string | number | undefined,
  token?: object,
): ActionOption[] {
  return useActionList(mapId, actorTokenId, refreshKey, token).options;
}
