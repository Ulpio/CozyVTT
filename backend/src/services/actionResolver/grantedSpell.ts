/**
 * A spell cast from a library item: it goes through the same resolvers as any
 * other spell, and this file is what the item adds. The item is read again on
 * the locked sheet; the cast spends its charges, or the consumable, in place
 * of a slot.
 *
 * What the effect asks of a target, or of the attack roll, is asked of each: the
 * spell is cast all the same, and does nothing to one that does not meet it.
 * Beside a masked target the players' card tells nothing of what became of it,
 * met or not, and what the caster's items bring once goes to a target they see.
 */

import type { Prisma } from '@prisma/client';
import type { ActionCard } from '../../rules/actions/actionCard';
import type { ResolvedActionSpec } from '../../rules/actions/catalogue';
import { asksOfTarget, tellsOfTarget } from '../../rules/effects/aboutTarget';
import { effectKey } from '../../rules/effects/collect';
import { conditionsHold } from '../../rules/effects/conditions';
import { itemSpellOptions, mayCast } from '../../rules/effects/itemActions';
import type { RollMode } from '../../rules/actions/types';
import type { CreatureFacts } from '../../rules/effects/types';
import type { Token } from '../../websocket/shared';
import { CANNOT_RESOLVE, refuse, sameJson, type HeldSheet, type Refusal } from './common';
import { carriedLibrary, factsOf, useEffect } from './itemEffects';
import type { ItemUse } from './itemUse';
import { ITEM_USED_UP, consumeOne, whyNot } from './useItem';

export const ITEM_CONDITIONS = 'As condições do item não valem agora.';

export interface HeldGrant {
  /** The mark of an effect that casts once a turn, to refuse a second. */
  onceKeys: string[];
  /** Whether the spell does anything to this target; `rollMode` works out how the attack on it would be rolled, for a spell that rolls one. */
  affects(target: CreatureFacts, distanceFeet: number, rollMode?: () => RollMode): boolean;
  /** Whether what became of a target tells something of it that players may not know of a masked one. */
  tells: boolean;
  /** Spends what the cast takes of the item, and tells the card what the effect did not reach. Run it before the marks are made and the card is finished. */
  settle(card: ActionCard, use: ItemUse): void;
}

/** The item behind a cast as the held sheet and the library have it now, or why it cannot cast; undefined for any other action. */
export async function holdGrant(
  campaignId: string,
  spec: ResolvedActionSpec,
  held: HeldSheet | null,
  token: Token,
  tx: Prisma.TransactionClient,
): Promise<HeldGrant | Refusal | undefined> {
  if (!spec.granted) return undefined;
  if (!held) return refuse(CANNOT_RESOLVE);
  const listed = spec.granted.option;
  const now = itemSpellOptions(held.data.inventory ?? [], await carriedLibrary(campaignId, held.data, tx))
    .find((o) => o.entryId === listed.entryId && o.effect.source.effectId === listed.effect.source.effectId);
  if (!now) return refuse(listed.consumes ? ITEM_USED_UP : CANNOT_RESOLVE);
  // Its numbers were read from the effect as it was listed.
  if (!sameJson(now.effect.effect, listed.effect.effect)) return refuse(CANNOT_RESOLVE);
  if (now.unavailable) return refuse(now.unavailable === 'conditions' ? ITEM_CONDITIONS : whyNot(now.unavailable));
  const { source, effect } = now.effect;
  const self = factsOf(token, held.data);
  const damageTypes = spec.damage.flatMap((d) => (d.type ? [d.type] : []));
  if (!mayCast(now.effect, self, damageTypes)) return refuse(ITEM_CONDITIONS);

  const asksRoll = spec.attack !== undefined && effect.if.some((c) => c.is === 'rollMode');
  const asked = effect.if.filter((c) => asksOfTarget(c) || (asksRoll && c.is === 'rollMode'));
  // A roll mode an item gives by asking about the target tells as much.
  const tells = tellsOfTarget(effect) || (asksRoll && (held.active ?? []).some((a) => a.effect.do.do === 'rollMode' && a.effect.do.on === 'attack' && tellsOfTarget(a.effect)));
  const onceKeys = effect.limit.kind === 'oncePerTurn' ? [effectKey(source)] : [];
  let reached = false;
  return {
    onceKeys,
    tells,
    affects: (target, distanceFeet, rollMode) => {
      const met = conditionsHold(asked, { self, target, distanceFeet, ...(asksRoll && rollMode ? { rollMode: rollMode() } : {}) });
      reached ||= met;
      return met;
    },
    settle: (card, use) => {
      if (asked.length > 0 && card.targets.length > 0 && !reached) use.unmet(now.effect);
      const masked = tells ? card.targets.filter((t) => t.maskedName) : [];
      for (const target of masked) target.castKept = true;
      // The uses left of an effect chosen for the cast would tell whether there was a roll or a hit.
      if (masked.length > 0) use.spendUnmet(use.active.map((a) => a.source));
      use.onceKeys.push(...onceKeys);
      if (now.spends > 0) useEffect(held, now.effect, use.undo, now.spends);
      if (now.consumes) consumeOne(held, now.entryId, use.undo);
    },
  };
}
