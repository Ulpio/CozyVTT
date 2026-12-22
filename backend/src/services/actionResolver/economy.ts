/**
 * The turn economy on the server: whether an action the bar resolves may be
 * taken with what its combatant has left this turn, spending it when it may,
 * and giving it back on an undo.
 *
 * It applies only while the campaign's fight is active and the acting token
 * is in the order; otherwise nothing is checked or spent. The read-modify-
 * write of a combatant's spending runs under the campaign's combat lock, so
 * two actions arriving together cannot both spend the one attack left.
 */

import type { Token } from '../../websocket/shared';
import type { ActionOption } from '../../rules/actions/catalogue';
import type { EconomySpent, UndoRecord } from '../../rules/actions/actionCard';
import { metresToFeet } from '../../rules/actions/rangeText';
import { getState, setState, withCombatLock, type CombatState } from '../../websocket/initiativeState';
import { resendInitiative } from '../../websocket/handlers/initiative';
import { REFUSAL_MESSAGES, applySpend, canSpend, movementBudgetFeet, type TurnSpend } from '../../utils/turnEconomy';
import { attacksPerAction, type ActorFeature } from '../../rules/actions/features';
import type { Sheet } from './common';

/** The ack text for a spell whose casting time is a minute or more, refused in a fight. */
export const TOO_LONG_FOR_COMBAT = 'Leva tempo demais para conjurar em combate.';

/** The ack text for attacks that follow the Attack action (Flurry of Blows) taken before it. */
export const NEEDS_ATTACK_ACTION = 'Use a ação Atacar antes.';

/** What an action spent of a combatant's turn, kept on its card so the GM's undo can give it back. */
export type EconomyUndo = NonNullable<UndoRecord['economy']>;

/** Speed the movement budget counts from when nothing on the sheet or stat block reads as one. */
const DEFAULT_SPEED_FEET = 30;

/**
 * How many weapon attacks one Attack action allows: a character's one, plus
 * what its features add (Extra Attack). A creature with no sheet (a monster)
 * is trusted with its Multiattack: it may go on attacking once it has spent
 * its action on an attack.
 */
export function attacksPerActionFor(sheet: Sheet | null, features: ActorFeature[] = []): number {
  return sheet ? attacksPerAction(features) : 100;
}

/** The token's speed in feet: its sheet's (the effective one, so an item's speed counts), or the first number of its stat block's (metres). */
export function speedFeetFor(token: Token, sheet: Sheet | null): number {
  if (sheet) return typeof sheet.speed === 'number' ? sheet.speed : DEFAULT_SPEED_FEET;
  const text = (token.statBlock as { speed?: unknown } | null | undefined)?.speed;
  const m = typeof text === 'string' ? text.match(/(\d+(?:[.,]\d+)?)\s*([a-zà-ú]*)/i) : null;
  if (!m) return DEFAULT_SPEED_FEET;
  const n = parseFloat(m[1].replace(',', '.'));
  const unit = m[2].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Feet as written ("30 ft.", "9 pés"); metres (or no unit) are converted.
  return unit === 'ft' || unit === 'pe' || unit === 'pes' ? n : metresToFeet(n);
}

/** Whether the turn economy binds this token: the fight is on and it is in the order. */
function binds(state: CombatState, tokenId: string): boolean {
  return state.active && state.combatants.some((c) => c.tokenId === tokenId);
}

/**
 * Check the option against what the actor has left this turn and spend it.
 * No-op when the economy does not bind the actor. Run it once every other
 * reason to refuse the action has passed, so a refused resolve spends nothing.
 * `requiresAttackAction` refuses it until the actor has taken the Attack
 * action this turn; `grantExtraAction` gives the actor an extra action
 * (Action Surge) along with the spend. `oncePerTurnCheck` refuses it when a
 * once-a-turn feature it names was used this turn, without marking it: an
 * attack's rider is marked only once it hits (markOncePerTurn), with `at`.
 */
export async function checkAndSpend(
  campaignId: string,
  actor: Token,
  option: ActionOption,
  opts: { attacksPerAction: number; oncePerTurnKey?: string; oncePerTurnCheck?: string[]; requiresAttackAction?: boolean; grantExtraAction?: boolean },
): Promise<{ ok: true; economy?: EconomyUndo; at?: TurnAt } | { ok: false; error: string }> {
  const outcome = await withCombatLock(campaignId, (state): { ok: true; economy?: EconomyUndo; at?: TurnAt } | { ok: false; error: string } => {
    if (!binds(state, actor.id)) return { ok: true };
    if (option.combatUnavailable) return { ok: false, error: TOO_LONG_FOR_COMBAT };
    const before = state.spend[actor.id];
    if (opts.oncePerTurnCheck?.some((key) => before.oncePerTurn.includes(key))) return { ok: false, error: REFUSAL_MESSAGES['once-per-turn'] };
    const yourTurn = state.currentTokenId === actor.id;
    const check = canSpend(before, option.cost, { yourTurn, meleeWeapon: option.meleeWeapon === true, oncePerTurnKey: opts.oncePerTurnKey });
    if (!check.ok) return { ok: false, error: REFUSAL_MESSAGES[check.refusal] };
    if (opts.requiresAttackAction && !before.attackActionTaken) return { ok: false, error: NEEDS_ATTACK_ACTION };
    const next = applySpend(before, check.as, { ...opts, startsAttackAction: option.startsAttackAction === true });
    const spent: EconomySpent = { as: check.as };
    if (before.actionRestores) spent.restores = before.actionRestores;
    // The action is taken by an `action`, or by the attack that starts the Attack action.
    const takesAction = check.as === 'action' || (check.as === 'attack' && !(before.attackActionTaken && before.attacksLeft > 0));
    if (takesAction) {
      spent.tookAction = { attacksLeft: before.attacksLeft, attackActionTaken: before.attackActionTaken };
      if (before.action) spent.extraAction = true;
    }
    // Which Attack action the card is part of: the one it starts, or the latest with attacks still to make.
    if (takesAction && (check.as === 'attack' || option.startsAttackAction)) {
      const id = String(1 + Math.max(0, ...Object.keys(before.attackActions ?? {}).map(Number)));
      next.attackActions = { ...before.attackActions, [id]: { made: 1, of: opts.attacksPerAction, ...(before.action ? { extra: true as const } : {}) } };
      spent.attackAction = id;
    } else if (check.as === 'attack') {
      const id = Object.keys(before.attackActions ?? {}).sort((a, b) => Number(b) - Number(a)).find((k) => !before.attackActions![k].restored && before.attackActions![k].made < before.attackActions![k].of);
      if (id) {
        next.attackActions = { ...before.attackActions, [id]: { ...before.attackActions![id], made: before.attackActions![id].made + 1 } };
        spent.attackAction = id;
      }
    }
    if (option.id === 'common:dash' || option.id === 'common:dash:bonus') {
      next.dashes += 1;
      spent.dash = true;
    }
    if (opts.grantExtraAction) {
      next.extraActions += 1;
      payOwed(next);
    }
    setState(campaignId, { ...state, spend: { ...state.spend, [actor.id]: next } });
    return { ok: true, economy: { campaignId, tokenId: actor.id, round: state.round, spent }, at: { round: state.round, currentTokenId: state.currentTokenId } };
  });
  if (outcome.ok && outcome.economy) await resendInitiative(campaignId);
  return outcome;
}

/** The once-a-turn features and effects this token used this turn, while the turn economy binds it. */
export function turnMarks(campaignId: string, tokenId: string): string[] {
  const state = getState(campaignId);
  return binds(state, tokenId) ? [...(state.spend[tokenId]?.oncePerTurn ?? [])] : [];
}

/** The turn an action was checked in: the round and whose turn it was. */
export interface TurnAt {
  round: number;
  currentTokenId: string | null;
}

/**
 * Marks once-a-turn features (Sneak Attack) as used by the actor, or with
 * `on: false` takes the marks back (the action that used them failed to be
 * stored, or the GM undid it). Only while the turn `at` is still going: a
 * turn that has passed since cleared every mark, and one made now would
 * wrongly hold in the next.
 * Run it under the same map lock as the checkAndSpend that gave `at`, so no
 * other action of the actor's can pass the check in between.
 */
export async function markOncePerTurn(campaignId: string, tokenId: string, keys: string[], at: TurnAt, on = true): Promise<void> {
  if (keys.length === 0) return;
  const changed = await withCombatLock(campaignId, (state) => {
    const now = state.spend[tokenId];
    if (!binds(state, tokenId) || !now || state.round !== at.round || state.currentTokenId !== at.currentTokenId) return false;
    const marks = on ? [...new Set([...now.oncePerTurn, ...keys])] : now.oncePerTurn.filter((key) => !keys.includes(key));
    setState(campaignId, { ...state, spend: { ...state.spend, [tokenId]: { ...now, oncePerTurn: marks } } });
    return true;
  });
  if (changed) await resendInitiative(campaignId);
}

type AttackActions = NonNullable<TurnSpend['attackActions']>;

/** The Attack actions the GM has not given back since, oldest first. */
const liveAttackActions = (all: AttackActions = {}): [string, AttackActions[string]][] =>
  Object.entries(all).filter(([, a]) => !a.restored).sort(([a], [b]) => Number(a) - Number(b));

/**
 * The attacks the Attack actions still allow: what they hold less the attacks
 * standing, none while an action is owed, and one before any action is taken.
 */
function attacksAllowed(spend: TurnSpend): number {
  if (spend.extraActionsOwed) return 0;
  const live = liveAttackActions(spend.attackActions);
  if (live.length === 0) return spend.action ? 0 : 1;
  return live.reduce((left, [, a]) => left + a.of - a.made, 0);
}

/**
 * Pays the extra actions owed with the extra actions, then the action, there
 * are. Paid with the action, an extra action still standing is counted as the
 * action from then on. Changes `spend`.
 */
function payOwed(spend: TurnSpend): void {
  while (spend.extraActionsOwed) {
    if (spend.extraActions > 0) {
      spend.extraActions -= 1;
    } else if (!spend.action) {
      spend.action = true;
      const extra = liveAttackActions(spend.attackActions).find(([, a]) => a.extra);
      if (extra) {
        const { extra: _extra, ...plain } = extra[1];
        spend.attackActions = { ...spend.attackActions, [extra[0]]: plain };
      } else {
        spend.extraAsAction = spend.actionRestores ?? 0;
      }
    } else return;
    if (spend.extraActionsOwed > 1) spend.extraActionsOwed -= 1;
    else delete spend.extraActionsOwed;
  }
}

/**
 * Takes one attack out and closes the others up in the fewest Attack actions,
 * the oldest filled first: which attack was made under which does not matter
 * to what the turn allows. Returns the Attack actions this leaves empty.
 */
function removeAttack(spend: TurnSpend): AttackActions[string][] {
  const live = liveAttackActions(spend.attackActions);
  let standing = live.reduce((sum, [, a]) => sum + a.made, 0) - 1;
  const all = { ...spend.attackActions };
  const emptied: AttackActions[string][] = [];
  for (const [id, a] of live) {
    const made = Math.min(a.of, Math.max(0, standing));
    standing -= made;
    if (made > 0) all[id] = { ...a, made };
    else {
      delete all[id];
      emptied.push(a);
    }
  }
  if (Object.keys(all).length > 0) spend.attackActions = all;
  else delete spend.attackActions;
  return emptied;
}

/**
 * The spend with one card's share given back, and nothing else: no other
 * card's spending, no movement, no once-per-turn mark. With `granted`, the
 * extra action the card gave (Action Surge) is taken back too; when it was
 * already taken it is owed, and the next action given back pays for it.
 *
 * What is left is what fits beside the cards that stand: the actions granted,
 * less the ones taken, and the attacks the standing ones leave open. An
 * action the GM gave back since (combat.restore) is not given again. Pure.
 */
export function withoutCardSpend(now: TurnSpend, spent: EconomySpent, granted: { extraAction?: boolean } = {}): TurnSpend {
  const next: TurnSpend = { ...now, oncePerTurn: [...now.oncePerTurn] };
  // The GM gave the action back after this card was made.
  const restored = (now.actionRestores ?? 0) > (spent.restores ?? 0);
  // Attacks the GM gave on top of what the Attack actions allow.
  const onTop = Math.max(0, now.attacksLeft - attacksAllowed(now));
  const giveAction = (extra: boolean) => {
    const asAction = extra && now.extraAsAction !== undefined && now.extraAsAction === (spent.restores ?? 0);
    if (asAction) delete next.extraAsAction;
    if (extra && !asAction) next.extraActions += 1;
    else if (!restored) next.action = false;
  };
  /** Counts the attacks left again from what stands. */
  const recount = () => {
    if (liveAttackActions(next.attackActions).length === 0) next.attackActionTaken = false;
    next.attacksLeft = attacksAllowed(next) + onTop;
  };
  const counted = spent.attackAction !== undefined && now.attackActions !== undefined;
  // Stored before Attack actions were counted: only what the card itself noted can be put back.
  const uncounted = now.attackActionTaken && liveAttackActions(now.attackActions).length === 0;

  if (counted && restored) {
    const all = { ...now.attackActions };
    const own = all[spent.attackAction as string];
    const id = own?.restored ? (spent.attackAction as string) : Object.keys(all).find((k) => all[k].restored);
    if (id !== undefined) {
      const { made, extra } = all[id];
      if (made > 1) all[id] = { ...all[id], made: made - 1 };
      else {
        delete all[id];
        giveAction(extra === true);
      }
      if (Object.keys(all).length > 0) next.attackActions = all;
      else delete next.attackActions;
    }
  } else if (counted) {
    for (const emptied of removeAttack(next)) giveAction(emptied.extra === true);
  } else if (spent.tookAction && spent.as === 'action') {
    giveAction(spent.extraAction === true);
    if (uncounted && !restored && spent.tookAction.attackActionTaken) next.attacksLeft += spent.tookAction.attacksLeft;
  } else if (spent.tookAction && !restored) {
    giveAction(spent.extraAction === true);
    delete next.attackActions;
    next.attacksLeft = spent.tookAction.attacksLeft;
    next.attackActionTaken = spent.tookAction.attackActionTaken;
  } else if (spent.as === 'attack') {
    if (!restored) next.attacksLeft += 1;
  } else if (spent.as === 'bonus') {
    next.bonus = false;
  } else if (spent.as === 'reaction') {
    next.reaction = false;
  }
  if (spent.dash) next.dashes = Math.max(0, next.dashes - 1);
  if (granted.extraAction) next.extraActionsOwed = (next.extraActionsOwed ?? 0) + 1;
  payOwed(next);
  if (!restored && !uncounted && (counted || spent.as === 'action' || granted.extraAction)) recount();
  return next;
}

/**
 * Give back what an action spent, when the turn it was spent in is still
 * going: the same round, and the same combatant acting (or, for a reaction,
 * only the same round). Otherwise the economy is left as it is. Also used to
 * take back a spend whose action then failed to be stored. `granted` as in
 * withoutCardSpend.
 */
export async function giveBack(economy: EconomyUndo, granted: { extraAction?: boolean } = {}): Promise<void> {
  const { campaignId, tokenId, spent } = economy;
  const changed = await withCombatLock(campaignId, (state) => {
    const now = state.spend[tokenId];
    if (!binds(state, tokenId) || !now || state.round !== economy.round) return false;
    if (spent.as !== 'reaction' && state.currentTokenId !== tokenId) return false;
    setState(campaignId, { ...state, spend: { ...state.spend, [tokenId]: withoutCardSpend(now, spent, granted) } });
    return true;
  });
  if (changed) await resendInitiative(campaignId);
}

/** The actor's turn as the bar shows it. */
export interface CombatTurn {
  yourTurn: boolean;
  spend: TurnSpend;
  attacksPerAction: number;
  budgetFeet: number;
}

/** What the bar shows of the actor's turn, when the economy binds it. */
export function combatFor(campaignId: string, token: Token, sheet: Sheet | null, features: ActorFeature[] = []): CombatTurn | undefined {
  const state = getState(campaignId);
  const spend = state.spend[token.id];
  if (!binds(state, token.id) || !spend) return undefined;
  return {
    yourTurn: state.currentTokenId === token.id,
    spend: { ...spend, oncePerTurn: [...spend.oncePerTurn] },
    attacksPerAction: attacksPerActionFor(sheet, features),
    budgetFeet: movementBudgetFeet(speedFeetFor(token, sheet), spend),
  };
}
