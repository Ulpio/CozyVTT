/**
 * The items on both sides of an attack roll: what the attacker's bring to the
 * roll and to the hit, what the target's bring to its armour class, and the
 * limited effects the attacker chose, with the uses they spend. Every number
 * an item changes goes on the card with the item's name.
 *
 * An effect chosen for one action is used once: with several rays, the first
 * roll or hit it applies to takes it. One that never came to apply spends
 * nothing and is named in `unused`.
 */

import type { ActionCard, ActionCardTarget, CardModifier, DamagePart, UndoRecord } from '../../rules/actions/actionCard';
import { hitChance, rollDamage } from '../../rules/actions/attackRoll';
import type { ActionOption, ItemOption, ResolvedActionSpec } from '../../rules/actions/catalogue';
import type { Rng, RollMode } from '../../rules/actions/types';
import { effectKey } from '../../rules/effects/collect';
import { damageTypeLabel } from '../../rules/effects/conditions';
import { armourModifiers, attackModifiers, attackTriggered, hitEffects, optionalEffects } from '../../rules/effects/modifiers';
import type { ActiveEffect, EffectSource, MomentContext } from '../../rules/effects/types';
import { MAX_ITEM_EFFECTS } from '../../validators/actions';
import type { Token } from '../../websocket/shared';
import { CANNOT_RESOLVE, NO_USES, armourClass, combineModes, maskFor, type HeldSheet } from './common';
import { markOncePerTurn, type TurnAt } from './economy';
import { addModifiers, effectiveOf, factsOf, originOf, spellcastingOrigin, useEffect, type EffectChange } from './itemEffects';

type AttackFacts = MomentContext['attack'];

/** The limited effects a bar offers for an attack; undefined when there are none. */
export function itemOptionsFor(active: ActiveEffect[], attack: AttackFacts): ActionOption['itemOptions'] {
  const options = optionalEffects(active, attack).map(({ source, effect, usesLeft }): ItemOption => (
    { key: effectKey(source), label: source.itemName, itemName: source.itemName, effect, usesLeft }));
  return options.length > 0 ? options : undefined;
}

/** Whether a request may name these effects at all: on an attack, each once, not too many. */
export function mayNameItemEffects(keys: string[] | undefined, attack: AttackFacts): boolean {
  if (!keys || keys.length === 0) return true;
  return attack !== undefined && keys.length <= MAX_ITEM_EFFECTS && new Set(keys).size === keys.length;
}

/** The effects the request names, as the held sheet and the library have them now, or why they cannot be used. */
export function chosenItemEffects(keys: string[] | undefined, held: HeldSheet | null, attack: AttackFacts): ActiveEffect[] | string {
  if (!keys || keys.length === 0) return [];
  const offered = new Map(optionalEffects(held?.active ?? [], attack).map((a) => [effectKey(a.source), a]));
  const chosen = keys.map((key) => offered.get(key));
  if (!chosen.every((a): a is ActiveEffect => a !== undefined)) return CANNOT_RESOLVE;
  return chosen.some((a) => a.usesLeft === 0) ? NO_USES : chosen;
}

/** The marks of the once-a-turn effects among these. */
export const onceKeysOf = (chosen: ActiveEffect[]): string[] => chosen.filter((a) => a.effect.limit.kind === 'oncePerTurn').map((a) => effectKey(a.source));

/** What items had already changed on the option's attack bonus or damage: `changes` are those of the sheet the spec was made from. */
export function specOrigin(
  spec: ResolvedActionSpec,
  changes: EffectChange[],
  grip: 'one' | 'two' | undefined,
  held: HeldSheet | null,
  token: Token,
): (on: 'attack' | 'damage') => CardModifier[] {
  const row = `attacks.${spec.row}`;
  const twoHanded = spec.versatileLine !== undefined && (grip === 'two' || spec.damage.length === 0);
  return (on) => {
    if (on === 'attack') return originOf(changes, spec.source === 'spell' ? 'spellcasting.spellAttackBonus' : `${row}.attackBonus`).map((m) => ({ ...m, on }));
    return [
      ...originOf(changes, twoHanded ? `${row}.additionalDamage.${spec.versatileLine}.damageRoll` : `${row}.damageRoll`).map((m) => ({ ...m, on })),
      ...(spec.damageAddsModifier ? spellcastingOrigin(held, token, on) : []),
    ];
  };
}

/** Damage lines with a flat bonus on the first, where a critical does not double it. */
export function withFlat<L extends { dice: string }>(lines: L[], flat: number): L[] {
  if (flat === 0 || lines.length === 0) return lines;
  return [{ ...lines[0], dice: `${lines[0].dice}${flat > 0 ? '+' : '-'}${Math.abs(flat)}` }, ...lines.slice(1)];
}

/** One roll about to be made against one target. */
interface Aim {
  target: Token;
  targetSheet: HeldSheet | null;
  distanceFeet: number;
  /** The mode asked for and what the reach brings; the items' own are counted with them before any cancel. */
  modes: RollMode[];
  bonus: number;
  critMin?: number;
  damageTypes: string[];
}

/** The numbers to roll with, and what to call once the roll is known. */
export interface Aimed {
  bonus: number;
  mode: RollMode;
  ac: number;
  critMin: number;
  /** What the hit adds: a flat bonus for the first damage line (0 when there is none) and lines of its own, rolled by `roll`. */
  hit(critical: boolean, hasDamage: boolean): { flat: number; roll(rng: Rng): DamagePart[] };
  miss(): void;
}

/** The conditions that tell something of the target. */
const ABOUT_TARGET = ['targetConcentrating', 'targetHasCondition', 'targetCreatureType'];

export class AttackItems {
  /** Marks to make for the once-a-turn effects used. */
  readonly onceKeys: string[] = [];
  private readonly active: ActiveEffect[];
  private readonly left: Map<string, ActiveEffect>;
  private readonly notes = new Set<string>();
  private readonly gmNotes = new Set<string>();

  constructor(
    private readonly held: HeldSheet | null,
    private readonly token: Token,
    private readonly attack: AttackFacts,
    chosen: ActiveEffect[],
    private readonly origin: (on: 'attack' | 'damage') => CardModifier[],
    private readonly undo: UndoRecord,
  ) {
    // As held, before any use is spent: a charge the roll spends still counts on its hit.
    this.active = held?.active ?? [];
    this.left = new Map(chosen.map((a) => [effectKey(a.source), a]));
  }

  /** Puts the target's armour class, the chance to hit and what the items bring to the roll on its entry, and spends what the roll spends. */
  aim(entry: ActionCardTarget, { target, targetSheet, distanceFeet, modes, bonus, critMin = 20, damageTypes }: Aim): Aimed {
    const chosen = [...this.left.keys()];
    const self = factsOf(this.token, this.held?.data ?? null);
    const before: MomentContext = { self, target: factsOf(target, targetSheet?.data ?? null), distanceFeet, attack: this.attack, damageTypes };
    const itemModes = attackModifiers(this.active, before, chosen).modes;
    const mode = combineModes(...modes, ...itemModes.map((m) => m.value));
    // A bonus may hang on the mode, so it is asked for once the mode is known.
    const ctx: MomentContext = { ...before, rollMode: mode };
    const found = attackModifiers(this.active, ctx, chosen);
    const crit = found.critMin && found.critMin.value < critMin ? found.critMin : null;

    const { ac, acModifiers } = armourAgainst(target, targetSheet, { self: before.target!, target: self, distanceFeet, rollMode: mode, damageTypes });
    entry.ac = ac;
    if (acModifiers.length > 0) entry.acModifiers = acModifiers;
    else delete entry.acModifiers;

    const name = (source: EffectSource) => this.named(source, target);
    addModifiers(entry, [
      ...this.origin('attack'),
      ...found.bonus.map((b) => ({ ...name(b.source), value: b.value, on: 'attack' as const })),
      ...itemModes.map((m) => ({ ...name(m.source), mode: m.value, on: 'attack' as const })),
      ...(crit ? [{ ...name(crit.source), critMin: crit.value, on: 'attack' as const }] : []),
    ]);
    const triggered = attackTriggered(this.active, ctx, chosen);
    this.spend([...found.bonus, ...itemModes, ...(crit ? [crit] : []), ...triggered].map((s) => s.source));

    const total = bonus + found.bonus.reduce((sum, b) => sum + b.value, 0);
    const lowest = crit?.value ?? critMin;
    entry.hitChance = hitChance(total, ac, mode, lowest);
    return {
      bonus: total,
      mode,
      ac,
      critMin: lowest,
      hit: (critical, hasDamage) => this.hit(entry, target, ctx, chosen, critical, hasDamage),
      // A note of the attack itself, whose use is spent, is told though it missed.
      miss: () => this.note(hitEffects(triggered, ctx, false, chosen).notes, target),
    };
  }

  private hit(entry: ActionCardTarget, target: Token, ctx: MomentContext, chosen: string[], critical: boolean, hasDamage: boolean): ReturnType<Aimed['hit']> {
    const found = hitEffects(this.active, ctx, critical, chosen);
    // An attack that deals no damage of its own (a net) has nothing for a flat bonus to join.
    const flat = hasDamage ? found.flat : [];
    const name = (source: EffectSource) => this.named(source, target);
    addModifiers(entry, [...(hasDamage ? this.origin('damage') : []), ...flat.map((f) => ({ ...name(f.source), value: f.value, on: 'damage' as const }))]);
    this.note(found.notes, target);
    this.spend([...flat, ...found.dice, ...found.notes].map((s) => s.source));
    return {
      flat: flat.reduce((sum, f) => sum + f.value, 0),
      roll: (rng) => found.dice.map(({ value, source }) => {
        const r = rollDamage(value.dice, critical, rng);
        const { label, gmOnly } = name(source);
        return {
          total: Math.max(0, r.total),
          type: damageTypeLabel(value.damageType),
          breakdown: `${r.breakdown.expression}: ${r.breakdown.formula}`,
          label,
          ...(gmOnly ? { labelGmOnly: true as const } : {}),
        };
      }),
    };
  }

  /** Puts the notes, and the effects chosen that never applied, on the card. */
  finish(card: ActionCard): void {
    if (this.notes.size > 0) card.notes = [...this.notes];
    if (this.gmNotes.size > 0) card.gmNotes = [...this.gmNotes];
    const unused = new Set([...this.left.values()].map((a) => a.source.itemName));
    if (unused.size > 0) card.itemOptionsUnused = [...unused];
  }

  /** The item's name on the card, the GM's alone when the effect tells something of a target players are not shown. */
  private named(source: EffectSource, target: Token): Pick<CardModifier, 'label' | 'gmOnly'> {
    const effect = this.active.find((a) => effectKey(a.source) === effectKey(source))?.effect;
    const tells = maskFor(target) !== undefined && effect?.if.some((c) => ABOUT_TARGET.includes(c.is));
    return { label: source.itemName, ...(tells ? { gmOnly: true as const } : {}) };
  }

  private note(notes: { value: string; source: EffectSource }[], target: Token): void {
    for (const { value, source } of notes) {
      const { label, gmOnly } = this.named(source, target);
      // A target players are not sent is off their cards, and so is what is said of it.
      const hidden = gmOnly || maskFor(target) === 'something-invisible';
      (hidden ? this.gmNotes : this.notes).add(`${label}: ${value}`);
    }
  }

  /** Spends the chosen effects among these that are not spent yet. */
  private spend(sources: EffectSource[]): void {
    for (const source of sources) {
      const key = effectKey(source);
      const chosen = this.left.get(key);
      if (!chosen || !this.held) continue;
      this.left.delete(key);
      if (chosen.effect.limit.kind === 'oncePerTurn') this.onceKeys.push(key);
      else useEffect(this.held, source, this.undo);
    }
  }
}

/** A target's armour class against one attack, with the items behind it: `ctx.self` is the target, `ctx.target` who attacks it. */
function armourAgainst(token: Token, held: HeldSheet | null, ctx: MomentContext): { ac: number; acModifiers: CardModifier[] } {
  const own = held ? effectiveOf(held, token) : null;
  const now = armourModifiers(held?.active ?? [], ctx);
  return {
    ac: armourClass(token, own?.sheet ?? null) + now.reduce((sum, m) => sum + m.value, 0),
    acModifiers: [...originOf(own?.changes ?? [], 'armorClass'), ...now.map((m) => ({ label: m.source.itemName, value: m.value }))],
  };
}

/** Once-a-turn marks an action made, to take back when storing it fails. */
export interface Marked {
  keys: string[];
  at: TurnAt;
}

/** Marks what the action used of the actor's once-a-turn features and effects, on `undo` too; nothing outside a fight. */
export async function markUsed(campaignId: string, tokenId: string, keys: string[], at: TurnAt | undefined, undo: UndoRecord): Promise<Marked | undefined> {
  if (keys.length === 0 || !at) return undefined;
  await markOncePerTurn(campaignId, tokenId, keys, at);
  if (undo.economy) undo.economy.oncePerTurn = { keys, currentTokenId: at.currentTokenId };
  return { keys, at };
}
