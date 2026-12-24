/**
 * The items on both sides of an attack roll: what the attacker's bring to the
 * roll and to the hit, and what the target's bring to its armour class. Every
 * number an item changes goes on the card with the item's name. With several
 * rays, the first roll or hit a chosen effect applies to takes it (itemUse.ts).
 */

import type { ActionCardTarget, AttackResult, CardModifier, DamagePart, RollNumbers, UndoRecord } from '../../rules/actions/actionCard';
import { attackHits, hitChance, type AttackRoll } from '../../rules/actions/attackRoll';
import type { ActionOption, ItemOption, NumberOrigin, ResolvedActionSpec } from '../../rules/actions/catalogue';
import type { Rng, RollMode } from '../../rules/actions/types';
import { effectKey } from '../../rules/effects/collect';
import { armourModifiers, attackModifiers, attackTriggered, critStopper, hitEffects, optionalEffects } from '../../rules/effects/modifiers';
import { overFaces } from '../../rules/effects/spellBoons';
import type { ActiveEffect, AttackFacts, MomentContext } from '../../rules/effects/types';
import { sharesCharges } from '../../utils/itemEffects';
import { MAX_ITEM_EFFECTS } from '../../validators/actions';
import type { Token } from '../../websocket/shared';
import { CANNOT_RESOLVE, NO_USES, armourClass, combineModes, sameJson, type HeldSheet } from './common';
import { markOncePerTurn, type TurnAt } from './economy';
import { addModifiers, effectiveOf, factsOf, originOf, spellcastingOrigin, type EffectChange } from './itemEffects';
import { itemDamage, type ItemUse } from './itemUse';
import { rollBoonDice, sumOf } from './spellBoons';
import { offeredForSpell, spellOf } from './spellItems';


/** The limited effects that can be chosen for an attack or a spell. */
const offered = (active: ActiveEffect[], spec: ResolvedActionSpec): ActiveEffect[] => [...optionalEffects(active, spec.attack), ...offeredForSpell(active, spec)];

/** Those the bar offers; undefined when there are none. */
export function itemOptionsFor(active: ActiveEffect[], spec: ResolvedActionSpec): ActionOption['itemOptions'] {
  const options = offered(active, spec).map(({ source, effect, usesLeft }): ItemOption => (
    { key: effectKey(source), label: source.itemName, itemName: source.itemName, effect, usesLeft }));
  return options.length > 0 ? options : undefined;
}

/** Whether a request may name these effects at all: on an attack or a spell, each once, not too many. */
export function mayNameItemEffects(keys: string[] | undefined, spec: ResolvedActionSpec): boolean {
  if (!keys || keys.length === 0) return true;
  return (spec.attack !== undefined || spellOf(spec) !== undefined) && keys.length <= MAX_ITEM_EFFECTS && new Set(keys).size === keys.length;
}

/** The effects the request names, as the held sheet and the library have them now, or why they cannot be used. */
export function chosenItemEffects(keys: string[] | undefined, held: HeldSheet | null, spec: ResolvedActionSpec): ActiveEffect[] | string {
  if (!keys || keys.length === 0) return [];
  const options = new Map(offered(held?.active ?? [], spec).map((a) => [effectKey(a.source), a]));
  const chosen = keys.map((key) => options.get(key));
  if (!chosen.every((a): a is ActiveEffect => a !== undefined)) return CANNOT_RESOLVE;
  // Those that spend the charges of one item draw on the same ones, and so does the spell it is casting.
  const wanted = new Map<string, number>();
  const casting = spec.granted?.option;
  if (casting && sharesCharges(casting.effect.effect.limit)) wanted.set(casting.entryId, casting.spends);
  for (const { source, effect, usesLeft } of chosen) {
    const taken = sharesCharges(effect.limit) ? wanted.get(source.itemId) ?? 0 : 0;
    if (usesLeft !== null && usesLeft <= taken) return NO_USES;
    if (sharesCharges(effect.limit)) wanted.set(source.itemId, taken + 1);
  }
  return chosen;
}

/** The marks of the once-a-turn effects among these. */
export const onceKeysOf = (chosen: ActiveEffect[]): string[] => chosen.filter((a) => a.effect.limit.kind === 'oncePerTurn').map((a) => effectKey(a.source));

/** What the items worn add to a granted spell's number beside the sheet's own. */
export const wornOrigin = (origin: NumberOrigin | undefined): { label: string; value: number }[] => (origin?.worn ? originOf([origin.worn], origin.worn.field) : []);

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
  const attackField = spec.granted ? spec.granted.attack.field : spec.source === 'spell' ? 'spellcasting.spellAttackBonus' : `${row}.attackBonus`;
  return (on) => {
    if (on === 'attack') return [...(attackField === undefined ? [] : originOf(changes, attackField)), ...wornOrigin(spec.granted?.attack)].map((m) => ({ ...m, on }));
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
  /** Keeps the chosen effects for a later roll. */
  withhold?: boolean;
}

/** The numbers to roll with, and what to call once the roll is known. */
export interface Aimed {
  bonus: number;
  mode: RollMode;
  /** What the roll does to the target, with the dice spells add to it: a critical its items stop is a plain hit. */
  land(roll: AttackRoll, rng: Rng): Pick<AttackResult, 'hit' | 'critical' | 'critStoppedBy' | 'total'>;
  /** What the hit adds: a flat bonus for the first damage line (0 when there is none) and lines of its own, rolled by `roll` with what the hit heals. */
  hit(critical: boolean, hasDamage: boolean): { flat: number; roll(rng: Rng): DamagePart[] };
  miss(): void;
  /** Puts on the roll, and on its target, what something else brought to its damage. */
  bring(modifiers: CardModifier[]): void;
}

export class AttackItems {
  /** What each roll on a target was made with, by token id. */
  private readonly rolls = new Map<string, RollNumbers[]>();

  constructor(
    private readonly use: ItemUse,
    private readonly attack: AttackFacts | undefined,
    private readonly origin: (on: 'attack' | 'damage') => CardModifier[],
  ) {}

  /** What the attacker's items know before the roll, and the mode they and the reach make of it. */
  private modeOf({ target, targetSheet, distanceFeet, modes, damageTypes, withhold }: Aim) {
    const { use } = this;
    const chosen = withhold ? [] : use.chosen();
    const self = factsOf(use.token, use.held?.data ?? null);
    const before: MomentContext = { self, target: factsOf(target, targetSheet?.data ?? null), distanceFeet, attack: this.attack, damageTypes };
    const itemModes = attackModifiers(use.active, before, chosen).modes;
    return { chosen, self, before, itemModes, mode: combineModes(...modes, ...itemModes.map((m) => m.value)) };
  }

  /** The mode `aim` would roll with, spending nothing. */
  modeAgainst(at: Aim): RollMode {
    return this.modeOf(at).mode;
  }

  /** Puts the target's armour class, the chance to hit and what the items bring to the roll on its entry, and spends what the roll spends. */
  aim(entry: ActionCardTarget, at: Aim): Aimed {
    const { use } = this;
    const { target, targetSheet, distanceFeet, bonus, critMin = 20, damageTypes } = at;
    const { chosen, self, before, itemModes, mode } = this.modeOf(at);
    // A bonus may hang on the mode, so it is asked for once the mode is known.
    const ctx: MomentContext = { ...before, rollMode: mode };
    const found = attackModifiers(use.active, ctx, chosen);
    const crit = found.critMin && found.critMin.value < critMin ? found.critMin : null;
    const total = bonus + found.bonus.reduce((sum, b) => sum + b.value, 0);
    const lowest = crit?.value ?? critMin;

    const against: MomentContext = { self: before.target!, target: self, distanceFeet, rollMode: mode, damageTypes };
    const armour = armourAgainst(target, targetSheet, against);
    const stopper = critStopper(targetSheet?.active ?? [], against);
    const numbers: RollNumbers = { ...armour, hitChance: overFaces(use.held?.boonDice ?? [], (added) => hitChance(total + added, armour.ac, mode, lowest)) };
    const earlier = this.rolls.get(entry.tokenId);
    if (earlier) earlier.push(numbers);
    else {
      this.rolls.set(entry.tokenId, [numbers]);
      delete entry.acModifiers;
      Object.assign(entry, numbers);
    }

    const bring = (modifiers: CardModifier[]) => {
      if (modifiers.length === 0) return;
      addModifiers(entry, modifiers);
      numbers.modifiers = [...(numbers.modifiers ?? []), ...modifiers];
    };
    bring([
      ...this.origin('attack'),
      ...found.bonus.map((b) => ({ ...use.named(b.source, entry), value: b.value, on: 'attack' as const })),
      ...itemModes.map((m) => ({ ...use.named(m.source, entry), mode: m.value, on: 'attack' as const })),
      ...(crit ? [{ ...use.named(crit.source, entry), critMin: crit.value, on: 'attack' as const }] : []),
    ]);
    const triggered = attackTriggered(use.active, ctx, chosen);
    use.spend([...found.bonus, ...itemModes, ...(crit ? [crit] : []), ...triggered].map((s) => s.source));
    return {
      bonus: total,
      mode,
      land: (roll, rng) => {
        const added = rollBoonDice(use.held, rng).map((m) => ({ ...m, on: 'attack' as const }));
        bring(added);
        const sum = roll.total + sumOf(added);
        const result = attackHits({ ...roll, total: sum }, armour.ac, lowest);
        return { total: sum, ...(result.critical && stopper ? { hit: true, critical: false, critStoppedBy: stopper.itemName } : result) };
      },
      bring,
      hit: (critical, hasDamage) => this.hit(entry, ctx, chosen, critical, hasDamage, bring),
      // A note of the attack itself is told though it missed.
      miss: () => use.note(hitEffects(triggered, ctx, false, chosen).notes, entry),
    };
  }

  private hit(entry: ActionCardTarget, ctx: MomentContext, chosen: string[], critical: boolean, hasDamage: boolean, bring: (modifiers: CardModifier[]) => void): ReturnType<Aimed['hit']> {
    const { use } = this;
    const found = hitEffects(use.active, ctx, critical, chosen);
    // An attack that deals no damage of its own (a net) has nothing for a flat bonus to join.
    const flat = hasDamage ? found.flat : [];
    bring([...(hasDamage ? this.origin('damage') : []), ...flat.map((f) => ({ ...use.named(f.source, entry), value: f.value, on: 'damage' as const }))]);
    use.note(found.notes, entry);
    use.condition(found.conditions, entry);
    // A condition's use is spent when it is known whether it is put on (saves.ts settleItems).
    use.spend([...flat, ...found.dice, ...found.notes, ...found.heals].map((s) => s.source));
    return {
      flat: flat.reduce((sum, f) => sum + f.value, 0),
      roll: (rng) => {
        const lines = found.dice.map((d) => itemDamage(d, use.named(d.source, entry), critical, rng));
        use.heal(found.heals, entry, rng);
        return lines;
      },
    };
  }

  /** Puts on each attack of a target its own numbers, when they were not all alike. Run it once every roll is made. */
  tellApart(entries: Iterable<ActionCardTarget>): void {
    for (const entry of entries) {
      const rolls = this.rolls.get(entry.tokenId) ?? [];
      if (!entry.attacks || rolls.every((r) => sameJson(r, rolls[0]))) continue;
      entry.attacks = entry.attacks.map((attack, i) => ({ ...attack, numbers: rolls[i] }));
    }
  }
}

/** A target's armour class against one attack, with the items behind it: `ctx.self` is the target, `ctx.target` who attacks it. */
function armourAgainst(token: Token, held: HeldSheet | null, ctx: MomentContext): { ac: number; acModifiers?: CardModifier[] } {
  const own = held ? effectiveOf(held, token) : null;
  const now = armourModifiers(held?.active ?? [], ctx);
  const acModifiers = [...originOf(own?.changes ?? [], 'armorClass'), ...now.map((m) => ({ label: m.source.itemName, value: m.value }))];
  return {
    ac: armourClass(token, own?.sheet ?? null) + now.reduce((sum, m) => sum + m.value, 0),
    ...(acModifiers.length > 0 ? { acModifiers } : {}),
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
