/**
 * Turn economy: what a combatant may still spend this turn, and what spending
 * it leaves behind. One copy for the server (which decides) and the action bar
 * (which greys things out); the two files must stay identical.
 */

/** What one combatant has spent in the turn it is taking (or last took). */
export interface TurnSpend {
  action: boolean;
  bonus: boolean;
  reaction: boolean;
  movedFeet: number;
  dashes: number;
  extraActions: number;
  attacksLeft: number;
  attackActionTaken: boolean;
  /** Features used that can be used once each turn, by id. */
  oncePerTurn: string[];
  overBudgetWarned: boolean;
  /** Weapons drawn or stowed this turn: the first is free, each further one takes the action. */
  objectInteractions: number;
  /**
   * The Attack actions taken this turn, by order: how many of the attacks each
   * allows (`of`) stand, and whether it took an extra action. Kept by the
   * server so the undo of any one attack gives back that attack alone.
   * `restored`: the GM gave the action back since, so the undo of its attacks
   * gives no action again.
   */
  attackActions?: Record<string, { made: number; of: number; extra?: true; restored?: true }>;
  /** Extra actions taken whose grant (Action Surge) was undone since: the next action given back pays for one. */
  extraActionsOwed?: number;
  /**
   * An extra action that is no attack and still stands counts as the action,
   * which paid for it: its undo gives the action back. Holds `actionRestores` as
   * it was, so only a card of that time is taken for it.
   */
  extraAsAction?: number;
  /** How many times the GM gave the action back this turn. */
  actionRestores?: number;
}

/** The GM gives a combatant its action back, the Attack action too. Changes `spend`. */
export function restoreAction(spend: TurnSpend): void {
  spend.action = false;
  spend.attacksLeft = 0;
  spend.attackActionTaken = false;
  spend.actionRestores = (spend.actionRestores ?? 0) + 1;
  for (const attackAction of Object.values(spend.attackActions ?? {})) attackAction.restored = true;
  // What was owed goes with the action given back: one extra action from before gives nothing when undone.
  if (spend.extraActionsOwed) {
    const extra = Object.values(spend.attackActions ?? {}).find((a) => a.extra);
    if (extra) delete extra.extra;
    else spend.extraAsAction = spend.actionRestores - 1;
    delete spend.extraActionsOwed;
  }
}

export function freshSpend(): TurnSpend {
  return {
    action: false,
    bonus: false,
    reaction: false,
    movedFeet: 0,
    dashes: 0,
    extraActions: 0,
    attacksLeft: 1,
    attackActionTaken: false,
    oncePerTurn: [],
    overBudgetWarned: false,
    objectInteractions: 0,
  };
}

/** `attack` is a weapon attack made under the Attack action. */
export type ActionCost = 'action' | 'bonus' | 'reaction' | 'none' | 'attack';

export type EconomyRefusal =
  | 'action-spent'
  | 'bonus-spent'
  | 'reaction-spent'
  | 'not-your-turn'
  | 'once-per-turn';

export const REFUSAL_MESSAGES: Record<EconomyRefusal, string> = {
  'action-spent': 'Você já usou a ação neste turno.',
  'bonus-spent': 'Você já usou a ação bônus neste turno.',
  'reaction-spent': 'Você já usou a reação.',
  'not-your-turn': 'Não é a sua vez.',
  'once-per-turn': 'Uma vez por turno.',
};

export interface CanSpendContext {
  yourTurn: boolean;
  meleeWeapon?: boolean;
  oncePerTurnKey?: string;
}

export type CanSpendResult = { ok: true; as: ActionCost } | { ok: false; refusal: EconomyRefusal };

export function canSpend(spend: TurnSpend, cost: ActionCost, ctx: CanSpendContext): CanSpendResult {
  if (ctx.oncePerTurnKey && spend.oncePerTurn.includes(ctx.oncePerTurnKey)) {
    return { ok: false, refusal: 'once-per-turn' };
  }
  if (!ctx.yourTurn) {
    if (cost === 'reaction' || (cost === 'attack' && ctx.meleeWeapon)) {
      return spend.reaction ? { ok: false, refusal: 'reaction-spent' } : { ok: true, as: 'reaction' };
    }
    return { ok: false, refusal: 'not-your-turn' };
  }
  switch (cost) {
    case 'action':
      return !spend.action || spend.extraActions > 0
        ? { ok: true, as: 'action' }
        : { ok: false, refusal: 'action-spent' };
    case 'attack':
      return spend.attacksLeft > 0 || !spend.action || spend.extraActions > 0
        ? { ok: true, as: 'attack' }
        : { ok: false, refusal: 'action-spent' };
    case 'bonus':
      return spend.bonus ? { ok: false, refusal: 'bonus-spent' } : { ok: true, as: 'bonus' };
    case 'reaction':
      return spend.reaction ? { ok: false, refusal: 'reaction-spent' } : { ok: true, as: 'reaction' };
    default:
      return { ok: true, as: 'none' };
  }
}

/** Takes the action, or an extra action (Action Surge) when the action is already gone. */
function takeAction(spend: TurnSpend): Pick<TurnSpend, 'action' | 'extraActions'> {
  if (!spend.action) return { action: true, extraActions: spend.extraActions };
  return { action: true, extraActions: Math.max(0, spend.extraActions - 1) };
}

/**
 * `startsAttackAction`: an `action` that is the Attack action itself (a
 * monster's Multiattack), so the attacks it leads to pass as part of it.
 */
export function applySpend(
  spend: TurnSpend,
  as: ActionCost,
  ctx: { attacksPerAction: number; oncePerTurnKey?: string; startsAttackAction?: boolean },
): TurnSpend {
  const next: TurnSpend = { ...spend, oncePerTurn: [...spend.oncePerTurn] };
  if (ctx.oncePerTurnKey && !next.oncePerTurn.includes(ctx.oncePerTurnKey)) {
    next.oncePerTurn.push(ctx.oncePerTurnKey);
  }
  switch (as) {
    case 'action':
      Object.assign(next, takeAction(spend));
      if (ctx.startsAttackAction) {
        next.attacksLeft = Math.max(0, ctx.attacksPerAction - 1);
        next.attackActionTaken = true;
      } else {
        next.attacksLeft = 0;
      }
      break;
    case 'attack':
      if (spend.attackActionTaken && spend.attacksLeft > 0) {
        next.attacksLeft = spend.attacksLeft - 1;
      } else {
        Object.assign(next, takeAction(spend));
        next.attacksLeft = Math.max(0, ctx.attacksPerAction - 1);
        next.attackActionTaken = true;
      }
      break;
    case 'bonus':
      next.bonus = true;
      break;
    case 'reaction':
      next.reaction = true;
      break;
    default:
      break;
  }
  return next;
}

export function movementBudgetFeet(speedFeet: number, spend: Pick<TurnSpend, 'dashes'>): number {
  return speedFeet * (1 + spend.dashes);
}

/** Feet shown in metres (ft x 0.3) with a comma decimal, ",0" dropped: 30 -> "9", 15 -> "4,5". */
export function feetToMetresLabel(feet: number): string {
  const metres = Math.round(feet * 0.3 * 10) / 10;
  return String(metres).replace('.', ',');
}
