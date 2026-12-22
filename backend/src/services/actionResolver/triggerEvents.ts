/**
 * What an action tells the item effects that fire by themselves: whom its
 * damage hurt, and whom it brought to 0 hit points. takeDamage notes each on
 * the token edits (common.ts), and the caller turns them into events once the
 * action is stored (triggered.ts fires them).
 */

import type { Moment } from '../../rules/effects/triggers';
import type { TokenEdits } from './common';

/** Something that happened to a character whose items may answer to it. */
export interface TriggerEvent {
  characterId: string;
  tokenId?: string;
  mapId?: string;
  moment: Moment;
  /** The other creature: who dealt the damage, or who was brought to 0. */
  other?: { tokenId: string };
}

/** The damage one creature took of an action, however many hits it came in. */
export interface Hurt {
  tokenId: string;
  characterId?: string;
  damageTypes: string[];
  amount: number;
  /** It went from above 0 hit points to 0. */
  fell: boolean;
}

/** Notes damage taken; what one creature takes of the same action is counted together. */
export function noteHurt(edits: TokenEdits, hurt: Hurt): void {
  const before = edits.hurt?.find((h) => h.tokenId === hurt.tokenId);
  if (!before) {
    edits.hurt = [...(edits.hurt ?? []), hurt];
    return;
  }
  before.damageTypes = [...new Set([...before.damageTypes, ...hurt.damageTypes])];
  before.amount += hurt.amount;
  before.fell ||= hurt.fell;
}

/** The events of an action by its actor's token: each character hurt, then each creature the actor's character brought down. */
export function eventsOf(edits: TokenEdits, actorTokenId: string, mapId: string | undefined): { events?: TriggerEvent[] } {
  const hurt = edits.hurt ?? [];
  if (hurt.length === 0) return {};
  const actor = edits.tokens.find((t) => t?.id === actorTokenId);
  // A creature that hurt itself was hurt by no other, and killed nobody.
  const isActor = (h: Hurt) => h.tokenId === actorTokenId || (!!actor?.characterId && h.characterId === actor.characterId);
  const taken = hurt.flatMap((h): TriggerEvent[] => (h.characterId ? [{
    characterId: h.characterId,
    tokenId: h.tokenId,
    ...(mapId ? { mapId } : {}),
    moment: { on: 'takeDamage', damageTypes: h.damageTypes, amount: h.amount },
    ...(isActor(h) ? {} : { other: { tokenId: actorTokenId } }),
  }] : []));
  const killed = hurt.flatMap((h): TriggerEvent[] => (h.fell && actor?.characterId && !isActor(h) ? [{
    characterId: actor.characterId, tokenId: actor.id, ...(mapId ? { mapId } : {}), moment: { on: 'kill' }, other: { tokenId: h.tokenId },
  }] : []));
  const events = [...taken, ...killed];
  return events.length > 0 ? { events } : {};
}
