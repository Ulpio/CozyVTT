/**
 * The actor's items over one action: the effects in force, the limited ones it
 * chose with the uses they spend, and what of theirs goes on the card beside
 * the numbers. attackItems.ts asks it about attacks, spellItems.ts about casts,
 * useItem.ts about an item's use.
 *
 * An effect chosen for one action is used once. One that never came to apply
 * spends nothing and is named on the card as unused.
 */

import { sentTo, type ActionCard, type ActionCardTarget, type CardHealing, type CardModifier, type DamagePart, type UndoRecord, type UnusedItemOption } from '../../rules/actions/actionCard';
import { rollDamage } from '../../rules/actions/attackRoll';
import { tellingParts, tellsOfTarget } from '../../rules/effects/aboutTarget';
import { effectKey } from '../../rules/effects/collect';
import { damageTypeLabel } from '../../rules/effects/conditions';
import type { Rng } from '../../rules/actions/types';
import type { ActiveEffect, EffectSource, MomentContext, Sourced } from '../../rules/effects/types';
import { rollDice } from '../../utils/dice-parser';
import { sharesCharges, type ItemEffect } from '../../utils/itemEffects';
import type { Token } from '../../websocket/shared';
import { changeHitPoints, raiseTemporaryHitPoints, type HeldSheet, type TokenEdits } from './common';
import type { ApplyCondition } from './itemConditions';
import { useEffect } from './itemEffects';

/** Whether it hangs on the target at all, where it stands included: a player who is not sent the target may not know. */
const dependsOnTarget = (effect: ItemEffect | undefined): boolean => tellsOfTarget(effect) || (effect?.if.some((c) => c.is === 'targetWithin') ?? false);

/** A line of damage an item adds, by its name; its dice double on a critical. */
export function itemDamage({ value }: Sourced<{ dice: string; damageType: string }>, { label, gmOnly }: Pick<CardModifier, 'label' | 'gmOnly'>, critical: boolean, rng: Rng): DamagePart {
  const r = rollDamage(value.dice, critical, rng);
  return {
    total: Math.max(0, r.total),
    type: damageTypeLabel(value.damageType),
    breakdown: `${r.breakdown.expression}: ${r.breakdown.formula}`,
    label,
    ...(gmOnly ? { labelGmOnly: true as const } : {}),
  };
}

/** What an item heals, fixed or rolled. */
export const rollHealing = (amount: string, rng: Rng): number => (/^\d+$/.test(amount) ? Number(amount) : Math.max(0, rollDice(amount, rng).total));

export class ItemUse {
  /** Every effect in force as the sheet was held, before any use is spent: a charge the roll spends still counts on its hit. */
  readonly active: ActiveEffect[];
  /** Marks to make for the once-a-turn effects used. */
  readonly onceKeys: string[] = [];
  private readonly left: Map<string, ActiveEffect>;
  /**
   * The effects of the item being used, which together are one use and take one
   * of the item's own charges, or the one a question answered yes is about.
   * Those ticked on an attack are not here, and take one each.
   */
  private readonly using: Set<string>;
  /** The items that charge has been taken from. */
  private readonly chargeTaken = new Set<string>();
  /** The chosen effects spent with nothing to show for it. */
  private readonly spentInVain: (ActiveEffect & { unmet?: true })[] = [];
  /** The chosen effects whose being unused tells something players may not know. */
  private readonly unusedInSecret = new Set<string>();
  /** What tells of an effect somewhere other than on its target's entry, with how to keep it from players. */
  private readonly outside: { source: EffectSource; target: ActionCardTarget; hide: () => void }[] = [];
  /** The conditions the hits put on their targets, each once a target; saves.ts settleItems puts them on. */
  readonly conditions: { entry: ActionCardTarget; condition: Sourced<ApplyCondition> }[] = [];
  private readonly heals: { heal: CardHealing; target?: ActionCardTarget }[] = [];
  private readonly notes: { text: string; target?: ActionCardTarget; gmOnly?: true }[] = [];

  constructor(
    readonly held: HeldSheet | null,
    readonly token: Token,
    chosen: ActiveEffect[],
    readonly undo: UndoRecord,
    /** The effects of the item being used: those of one in the backpack are not in force on the sheet. */
    using: ActiveEffect[] = [],
  ) {
    this.using = new Set(using.map((a) => effectKey(a.source)));
    this.active = [...(held?.active ?? []).filter((a) => !this.using.has(effectKey(a.source))), ...using];
    this.left = new Map(chosen.map((a) => [effectKey(a.source), a]));
  }

  /** The effects chosen that are not spent yet. */
  chosen(): string[] {
    return [...this.left.keys()];
  }

  /** Spends the chosen effects among these that are not spent yet. */
  spend(sources: EffectSource[]): void {
    for (const source of sources) {
      const key = effectKey(source);
      const chosen = this.left.get(key);
      if (!chosen || !this.held) continue;
      this.left.delete(key);
      if (chosen.effect.limit.kind === 'oncePerTurn') this.onceKeys.push(key);
      else if (chosen.usesLeft !== null) {
        if (this.using.has(key) && sharesCharges(chosen.effect.limit)) {
          if (this.chargeTaken.has(source.itemId)) continue;
          this.chargeTaken.add(source.itemId);
        }
        useEffect(this.held, chosen, this.undo);
      }
    }
  }

  /** Notes chosen effects whose use was spent and did nothing, for the card to name. */
  wasted(sources: EffectSource[]): void {
    const keys = new Set(sources.map(effectKey));
    this.spentInVain.push(...this.active.filter((a) => keys.has(effectKey(a.source))));
  }

  /**
   * Spends the uses of the chosen effects among these that did not come to
   * apply, for the card to name; one with no uses to spend stays unused.
   */
  spendUnmet(sources: EffectSource[]): void {
    const unmet = [...this.left.entries()].filter(([key, a]) => a.effect.limit.kind !== 'always' && sources.some((s) => effectKey(s) === key)).map(([, a]) => a);
    this.spend(unmet.map((a) => a.source));
    this.spentInVain.push(...unmet.map((a) => ({ ...a, unmet: true as const })));
  }

  /** Notes an effect outside the chosen ones, spent by its own caller, that did not come to apply. */
  unmet(effect: ActiveEffect): void {
    this.spentInVain.push({ ...effect, unmet: true });
  }

  private effectOf(source: EffectSource): ItemEffect | undefined {
    return this.active.find((a) => effectKey(a.source) === effectKey(source))?.effect;
  }

  /** The item's name on the card, the GM's alone when the effect tells something of a target players are shown masked. */
  named(source: EffectSource, target?: ActionCardTarget): Pick<CardModifier, 'label' | 'gmOnly'> {
    return { label: source.itemName, ...(target?.maskedName && tellsOfTarget(this.effectOf(source)) ? { gmOnly: true as const } : {}) };
  }

  /** Notes a name put on the card itself, to be hidden with `hide` when it tells of a target the player is not sent. */
  toldOutside(source: EffectSource, target: ActionCardTarget | undefined, hide: () => void): void {
    if (target) this.outside.push({ source, target, hide });
  }

  keepFromPlayer(source: EffectSource): void {
    this.unusedInSecret.add(effectKey(source));
  }

  note(notes: Sourced<string>[], target?: ActionCardTarget): void {
    for (const { value, source } of notes) {
      const { label, gmOnly } = this.named(source, target);
      this.notes.push({ text: `${label}: ${value}`, target, gmOnly });
    }
  }

  condition(found: Sourced<ApplyCondition>[], entry: ActionCardTarget): void {
    for (const condition of found) {
      const key = effectKey(condition.source);
      // A chosen one is not spent until it is put on, and goes to the first target hit alone.
      if (this.conditions.some((c) => (c.entry === entry || this.left.has(key)) && effectKey(c.condition.source) === key)) continue;
      this.conditions.push({ entry, condition });
    }
  }

  /** Rolls what the items heal the actor; healWearer gives it. */
  heal(found: Sourced<{ amount: string; temporary: boolean }>[], target: ActionCardTarget | undefined, rng: Rng): void {
    for (const { value, source } of found) {
      this.heals.push({ heal: { ...this.named(source, target), amount: rollHealing(value.amount, rng), gained: 0, ...(value.temporary ? { temporary: true as const } : {}) }, target });
    }
  }

  /** Gives the actor what its items healed, after everything else the action did to hit points. */
  healWearer(card: ActionCard, edits: TokenEdits): void {
    if (!this.held || this.heals.length === 0) return;
    // An actor that is its own target reads the new hit points on its entry.
    const entry = card.targets.find((t) => t.tokenId === this.token.id) ?? ({ hpBefore: 0, hpAfter: 0, hpMax: 0 } as ActionCardTarget);
    const current = () => (this.held!.data.hp as { current?: number } | undefined)?.current ?? 0;
    card.itemHealing = this.heals.map(({ heal }): CardHealing => {
      if (heal.temporary) return { ...heal, gained: raiseTemporaryHitPoints(entry, this.token, this.held, heal.amount, edits, this.undo) };
      const before = current();
      changeHitPoints(entry, this.token, this.held, heal.amount, edits, this.undo);
      return { ...heal, gained: current() - before };
    });
  }

  /**
   * Puts the notes, and the effects chosen that never applied or did nothing, on
   * the card. They and the healing are the GM's alone when they tell of a target
   * off the player's card, or something of a masked one. Run it once the card
   * names its player and who was sent each target. `at` is the attack or the
   * cast the effects could act on.
   */
  finish(card: ActionCard, at: Pick<MomentContext, 'attack' | 'spell'>): void {
    const parts = tellingParts(this.active, at);
    if (parts.length > 0) {
      for (const target of card.targets) if (target.maskedName) target.keptFromPlayers = parts;
    }
    const { userId } = card.actor;
    const offCard = (t: ActionCardTarget | undefined) => t !== undefined && userId !== undefined && (!sentTo(t, { role: 'PLAYER', userId }) || (t.castKept === true && !t.controllerUserIds?.includes(userId)));
    const open = new Set(this.notes.filter((n) => !n.gmOnly && !offCard(n.target)).map((n) => n.text));
    const secret = new Set(this.notes.map((n) => n.text).filter((text) => !open.has(text)));
    if (open.size > 0) card.notes = [...open];
    if (secret.size > 0) card.gmNotes = [...secret];
    card.itemHealing?.forEach((heal, i) => {
      if (offCard(this.heals[i].target)) heal.gmOnly = true;
    });
    for (const { source, target, hide } of this.outside) {
      if (offCard(target) && dependsOnTarget(this.effectOf(source))) hide();
    }

    const option = ({ source, effect, usesLeft }: ActiveEffect): UnusedItemOption => (
      { key: effectKey(source), itemName: source.itemName, effect, ...(usesLeft === 0 ? { noUses: true as const } : {}) });
    const unused = [...[...this.left.values()].map(option), ...this.spentInVain.map((a) => ({ ...option(a), spent: true as const, ...(a.unmet ? { unmet: true as const } : {}) }))];
    const hidden = ({ key, effect }: UnusedItemOption) => this.unusedInSecret.has(key) || card.targets.some((t) => offCard(t) || (t.maskedName !== undefined && tellsOfTarget(effect)));
    const [told, kept] = [unused.filter((o) => !hidden(o)), unused.filter(hidden)];
    if (told.length > 0) card.itemOptionsUnused = told;
    if (kept.length > 0) card.gmItemOptionsUnused = kept;
  }
}
