/**
 * What the item effects in force do at a moment: an attack roll, a hit, a
 * spell cast, a saving throw, damage taken. Every modifier comes with the item it is from.
 *
 * An effect with no limit applies by itself; a limited one only when the
 * player chose it (by `effectKey`) and it has uses left.
 */

import type { AttackScope, EffectAction, EffectTrigger } from '../../utils/itemEffects';
import { effectKey } from './collect';
import { conditionsHold, inEffectiveSheet, sameCondition, sameDamageType, scopeMatches, spellMatches } from './conditions';
import type { ActiveEffect, EffectSource, MomentContext, Sourced } from './types';

type AttackTrigger = Extract<EffectTrigger, { scope: AttackScope }>;
type RollMode = 'advantage' | 'disadvantage';

const isAttackTrigger = (when: EffectTrigger): when is AttackTrigger => when.on === 'attack' || when.on === 'hit' || when.on === 'crit';

function allowed({ source, effect, usesLeft }: ActiveEffect, chosen: string[]): boolean {
  return effect.limit.kind === 'always' || (usesLeft !== 0 && chosen.includes(effectKey(source)));
}

/** The effects of these triggers that apply now, those of an attack trigger within their scope and those of a cast that the spell fits. */
function applying(active: ActiveEffect[], ctx: MomentContext, triggers: EffectTrigger['on'][], chosen: string[] = []): ActiveEffect[] {
  return active.filter((a) => {
    const { when } = a.effect;
    if (!triggers.includes(when.on) || !allowed(a, chosen)) return false;
    if (isAttackTrigger(when) && !scopeMatches(when.scope, a.source, ctx.attack)) return false;
    if (when.on === 'castSpell' && !spellMatches(when, ctx.spell)) return false;
    return conditionsHold(a.effect.if, ctx);
  });
}

/** The attack roll. A spell attack bonus the effective sheet already has is left out. */
export function attackModifiers(
  active: ActiveEffect[],
  ctx: MomentContext,
  chosen: string[],
): { bonus: Sourced<number>[]; modes: Sourced<RollMode>[]; critMin: Sourced<number> | null } {
  const bonus: Sourced<number>[] = [];
  const modes: Sourced<RollMode>[] = [];
  let critMin: Sourced<number> | null = null;
  for (const { source, effect } of applying(active, ctx, ['always', 'attack'], chosen)) {
    const action = effect.do;
    if (action.do === 'bonus') {
      const spellAttack = action.to === 'spellAttack' && ctx.attack?.spell === true && !inEffectiveSheet(effect);
      if (action.to === 'attack' || spellAttack) bonus.push({ value: action.amount, source });
    } else if (action.do === 'rollMode' && action.on === 'attack') {
      modes.push({ value: action.mode, source });
    } else if (action.do === 'critRange' && (critMin === null || action.min < critMin.value)) {
      critMin = { value: action.min, source };
    }
  }
  return { bonus, modes, critMin };
}

/** What both a hit and a spell cast can bring. */
interface Outcomes {
  flat: Sourced<number>[];
  dice: Sourced<{ dice: string; damageType: string }>[];
  heals: Sourced<{ amount: string; temporary: boolean }>[];
  notes: Sourced<string>[];
}

/** Puts the action in its list; one that is none of these is left out. */
function addOutcome(out: Outcomes, action: EffectAction, source: EffectSource): void {
  if (action.do === 'bonus' && action.to === 'damage') out.flat.push({ value: action.amount, source });
  else if (action.do === 'extraDamage') out.dice.push({ value: { dice: action.dice, damageType: action.damageType }, source });
  else if (action.do === 'heal') out.heals.push({ value: { amount: action.amount, temporary: action.temporary }, source });
  else if (action.do === 'note') out.notes.push({ value: action.text, source });
}

/**
 * A hit. An attack trigger counts here too: a charge spent on the attack roll
 * for extra damage deals it when the attack hits. An `always` effect applies on
 * every hit, with any weapon or spell.
 */
export function hitEffects(
  active: ActiveEffect[],
  ctx: MomentContext,
  critical: boolean,
  chosen: string[],
): Outcomes & { conditions: Sourced<Extract<EffectAction, { do: 'applyCondition' }>>[] } {
  const out: ReturnType<typeof hitEffects> = { flat: [], dice: [], conditions: [], heals: [], notes: [] };
  const triggers: EffectTrigger['on'][] = ['always', 'attack', 'hit', ...(critical ? (['crit'] as const) : [])];
  for (const { source, effect } of applying(active, ctx, triggers, chosen)) {
    const action = effect.do;
    if (action.do === 'applyCondition') out.conditions.push({ value: action, source });
    else addOutcome(out, action, source);
  }
  return out;
}

/**
 * A spell the wearer casts (`ctx.spell`; with none, everything is empty).
 *
 * `dc` has the bonuses of a `castSpell` trigger and those that hang on the
 * target or the moment. The effective sheet already covers a `spellDc` bonus
 * that always applies, has no limit and asks at most about the wearer, so that
 * one is not here. `always` damage, healing and notes belong to a hit and come
 * from `hitEffects`, which a spell attack that hits calls as well.
 */
export function spellEffects(
  active: ActiveEffect[],
  ctx: MomentContext,
  chosen: string[],
): Outcomes & { dc: Sourced<number>[] } {
  const out: ReturnType<typeof spellEffects> = { flat: [], dice: [], dc: [], heals: [], notes: [] };
  if (!ctx.spell) return out;
  for (const { source, effect } of applying(active, ctx, ['always', 'castSpell'], chosen)) {
    const action = effect.do;
    if (action.do === 'bonus' && action.to === 'spellDc') {
      if (!inEffectiveSheet(effect)) out.dc.push({ value: action.amount, source });
      continue;
    }
    if (effect.when.on === 'always') continue;
    addOutcome(out, action, source);
  }
  return out;
}

/** A saving throw the wearer makes; the bonuses the effective sheet already has are left out. */
export function saveModifiers(active: ActiveEffect[], ctx: MomentContext): { bonus: Sourced<number>[]; modes: Sourced<RollMode>[] } {
  const bonus: Sourced<number>[] = [];
  const modes: Sourced<RollMode>[] = [];
  for (const { source, effect } of applying(active, ctx, ['always', 'save'])) {
    const action = effect.do;
    if (action.do !== 'bonus' && action.do !== 'rollMode') continue;
    if (action.ability !== undefined && action.ability !== ctx.saveAbility) continue;
    if (action.do === 'rollMode') {
      if (action.on === 'save') modes.push({ value: action.mode, source });
    } else if (action.to === 'save' && !inEffectiveSheet(effect)) {
      bonus.push({ value: action.amount, source });
    }
  }
  return { bonus, modes };
}

/** What the wearer's armour class gains at this moment, beyond what the effective sheet has. */
export function armourModifiers(active: ActiveEffect[], ctx: MomentContext): Sourced<number>[] {
  const out: Sourced<number>[] = [];
  for (const { source, effect } of applying(active, ctx, ['always'])) {
    if (effect.do.do === 'bonus' && effect.do.to === 'ac' && !inEffectiveSheet(effect)) out.push({ value: effect.do.amount, source });
  }
  return out;
}

export function damageDefenses(
  active: ActiveEffect[],
  ctx: MomentContext,
): { defense: 'resistance' | 'immunity' | 'vulnerability'; damageType: string; source: EffectSource }[] {
  return applying(active, ctx, ['always']).flatMap(({ source, effect }) =>
    effect.do.do === 'damageDefense' ? [{ defense: effect.do.defense, damageType: effect.do.damageType, source }] : [],
  );
}

/**
 * The damage each part does through the defenses. Defenses of one kind count
 * once, a resistance and a vulnerability cancel out, and immunity beats both.
 * `sources` names the items that changed the number, so it is empty when it
 * stayed.
 */
export function applyDefenses(
  parts: { total: number; type?: string }[],
  defenses: ReturnType<typeof damageDefenses>,
): { total: number; from: number; sources: EffectSource[] }[] {
  return parts.map(({ total: from, type }) => {
    const against = type === undefined ? [] : defenses.filter((d) => sameDamageType(d.damageType, type));
    const of = (kind: (typeof against)[number]['defense']) => against.filter((d) => d.defense === kind).map((d) => d.source);
    const [immune, resistant, vulnerable] = [of('immunity'), of('resistance'), of('vulnerability')];

    let total = from;
    let sources: EffectSource[] = [];
    if (from <= 0) return { total, from, sources };
    if (immune.length > 0) [total, sources] = [0, immune];
    else if (resistant.length > 0 && vulnerable.length === 0) [total, sources] = [Math.floor(from / 2), resistant];
    else if (vulnerable.length > 0 && resistant.length === 0) [total, sources] = [from * 2, vulnerable];
    return { total, from, sources };
  });
}

/** The item that keeps a condition off the wearer, or null. */
export function immuneTo(active: ActiveEffect[], ctx: MomentContext, condition: string): EffectSource | null {
  const found = applying(active, ctx, ['always']).find(
    ({ effect }) => effect.do.do === 'conditionImmunity' && sameCondition(effect.do.condition, condition),
  );
  return found?.source ?? null;
}

/** The item that makes a critical hit on the wearer a plain one, or null. */
export function critStopper(active: ActiveEffect[], ctx: MomentContext): EffectSource | null {
  return applying(active, ctx, ['always']).find(({ effect }) => effect.do.do === 'critImmunity')?.source ?? null;
}

/** The effects of the attack itself, the limited ones when chosen: the roll spends their use whether it hits or not. */
export function attackTriggered(active: ActiveEffect[], ctx: MomentContext, chosen: string[]): ActiveEffect[] {
  return applying(active, ctx, ['attack'], chosen);
}

/** Whether an action changes the attack roll. */
function actsOnRoll(action: EffectAction, attack: NonNullable<MomentContext['attack']>): boolean {
  if (action.do === 'bonus') return action.to === 'attack' || (action.to === 'spellAttack' && attack.spell);
  return action.do === 'critRange' || (action.do === 'rollMode' && action.on === 'attack');
}

/** Whether an action does something once the attack has hit. */
function actsOnHit(action: EffectAction): boolean {
  if (action.do === 'bonus') return action.to === 'damage';
  return action.do === 'extraDamage' || action.do === 'applyCondition' || action.do === 'heal' || action.do === 'note';
}

/**
 * The limited effects the player may choose for an attack, those with no uses
 * left included: of an attack trigger in scope or of `always`, when they do
 * something to the roll or the hit. A hit or crit trigger comes after the roll.
 */
export function optionalEffects(active: ActiveEffect[], attack: MomentContext['attack']): ActiveEffect[] {
  if (!attack) return [];
  return active.filter(({ source, effect: { when, limit, do: action } }) => {
    if (limit.kind === 'always') return false;
    if (isAttackTrigger(when) ? !scopeMatches(when.scope, source, attack) : when.on !== 'always') return false;
    return actsOnHit(action) || (when.on !== 'hit' && when.on !== 'crit' && actsOnRoll(action, attack));
  });
}

/**
 * The limited effects the player may choose for a spell besides those of its
 * attack: of a cast the spell fits, and a DC bonus of `always`, when the spell
 * has the damage or the save they act on.
 */
export function optionalSpellEffects(active: ActiveEffect[], spell: MomentContext['spell'], has: { damage: boolean; save: boolean }): ActiveEffect[] {
  return active.filter(({ effect: { when, limit, do: action } }) => {
    if (limit.kind === 'always') return false;
    const dc = has.save && action.do === 'bonus' && action.to === 'spellDc';
    if (when.on === 'always') return spell !== undefined && dc;
    if (when.on !== 'castSpell' || !spellMatches(when, spell)) return false;
    const damage = has.damage && (action.do === 'extraDamage' || (action.do === 'bonus' && action.to === 'damage'));
    return dc || damage || action.do === 'heal' || action.do === 'note';
  });
}
