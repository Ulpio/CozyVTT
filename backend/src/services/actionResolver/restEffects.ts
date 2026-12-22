/**
 * What a character's items do at the end of a rest: part of the rest, once the
 * uses it recharges are back. Healing with no limit goes on the rest's own card
 * and is taken back by its undo; what costs a use is asked about on that card.
 */

import type { ActionCardTarget, CardPrompt } from '../../rules/actions/actionCard';
import type { Rng } from '../../rules/actions/types';
import { usesLeft } from '../../rules/effects/collect';
import { triggeredBy } from '../../rules/effects/triggers';
import type { Token } from '../../websocket/shared';
import logger from '../../utils/logger';
import { changeHitPoints, controllersOf, defaultRng, raiseTemporaryHitPoints, type HeldSheet, type TokenEdits } from './common';
import { factsOf } from './itemEffects';
import { rollHealing } from './itemUse';
import { promptsFor } from './prompts';

/** Fires them on a held sheet; returns the words for the card and its questions. A failure leaves the rest without them. */
export function fireOnRest(
  held: HeldSheet,
  token: Token | undefined,
  kind: 'short' | 'long',
  roles: Map<string, string>,
  edits: TokenEdits,
  rng: Rng = defaultRng,
): { came: string[]; prompts: CardPrompt[] } {
  if (!held.active) return { came: [], prompts: [] };
  const { data, changed, hpChanged } = held;
  try {
    // The effects were read before the rest gave uses back.
    const spent = new Map((data.inventory ?? []).map((i) => [i.id, i.effectUses ?? {}]));
    const active = held.active.map((a) => ({ ...a, usesLeft: usesLeft(a.effect.limit, spent.get(a.source.itemId)?.[a.source.effectId] ?? 0) }));
    const { now, ask } = triggeredBy(active, { on: 'rest', rest: kind }, { self: factsOf(token, data) });
    if (now.length + ask.length === 0) return { came: [], prompts: [] };
    held.data = structuredClone(data);
    const at = token ?? ({ id: '' } as Token);
    const came = now.flatMap(({ source, effect: { do: action } }) => {
      if (action.do === 'note') return [`${source.itemName}: ${action.text}`];
      if (action.do !== 'heal') return [];
      const amount = rollHealing(action.amount, rng);
      const entry = { hpBefore: 0, hpAfter: 0, hpMax: 0 } as ActionCardTarget;
      if (action.temporary) return [`${source.itemName}: +${raiseTemporaryHitPoints(entry, at, held, amount, edits, { hp: [] })} PV temporários`];
      changeHitPoints(entry, at, held, amount, edits, { hp: [] });
      return [`${source.itemName}: +${entry.hpAfter - entry.hpBefore} PV`];
    });
    const { character } = held;
    const controllerUserIds = controllersOf(token ?? ({ id: '' } as Token), character, roles);
    return { came, prompts: promptsFor(ask, { characterId: character.id, ...(token ? { tokenId: token.id } : {}), controllerUserIds }, 'rest') };
  } catch (err) {
    Object.assign(held, { data, changed, hpChanged });
    logger.error('Item effects of a rest failed; the rest stands without them', { err, characterId: held.character.id });
    return { came: [], prompts: [] };
  }
}
