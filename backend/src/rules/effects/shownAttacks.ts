/**
 * The attack rows as the sheet shows them: with the items' bonuses to the
 * attack roll and to the hit's damage that always apply to the row, so the
 * number shown is the number rolled. They are only for what is displayed: the
 * resolver adds them itself when it rolls, and starts from a sheet without
 * them. A bonus with a limit or a condition is not here.
 */

import type { ResolvedActionSpec } from '../actions/catalogue';
import { readDamage, type effectiveSheet, type EffectiveSheetInput } from './effectiveSheet';
import { attackModifiers, hitEffects } from './modifiers';
import type { ActiveEffect, CreatureFacts, MomentContext, Sourced } from './types';

type Change = ReturnType<typeof effectiveSheet>['changes'][number];

/** The effects that always apply to an attack they cover, whoever it is against. */
const unconditional = (active: ActiveEffect[]): ActiveEffect[] =>
  active.filter(({ effect }) => effect.limit.kind === 'always' && effect.if.length === 0 && effect.do.do === 'bonus');

export const changesAttackRows = (active: ActiveEffect[]): boolean =>
  unconditional(active).some(({ effect }) => effect.do.do === 'bonus' && ['attack', 'damage', 'spellAttack'].includes(effect.do.to));

/** `changes` with what the items bring to each attack of `specs` (made from `sheet`, the effective one) added to its row. */
export function shownAttackChanges(sheet: EffectiveSheetInput, specs: ResolvedActionSpec[], active: ActiveEffect[], changes: Change[], self: CreatureFacts): Change[] {
  const always = unconditional(active);
  const out = changes.map((c) => ({ ...c }));
  const add = (field: string, now: number, brought: Sourced<number>[]) => {
    const amount = brought.reduce((sum, b) => sum + b.value, 0);
    if (amount === 0) return;
    const there = out.find((c) => c.field === field);
    const sources = [...(there?.sources ?? []), ...brought.map((b) => b.source)];
    if (there) Object.assign(there, { to: there.to + amount, sources });
    else out.push({ field, from: now, to: now + amount, sources });
  };

  const seen = new Set<number>();
  for (const { row, attack, versatileLine } of specs) {
    const shown = row === undefined ? undefined : sheet.attacks?.[row];
    // A thrown weapon has two options and one row, shown as it is wielded.
    if (row === undefined || !shown || !attack || seen.has(row)) continue;
    seen.add(row);
    const ctx: MomentContext = { self, attack };
    add(`attacks.${row}.attackBonus`, shown.attackBonus, attackModifiers(always, ctx, []).bonus);
    const { flat } = hitEffects(always, ctx, false, []);
    const damageAt = (field: string, text: string | undefined) => {
      const damage = readDamage(text);
      if (damage) add(`attacks.${row}.${field}`, damage.flat, flat);
    };
    damageAt('damageRoll', shown.damageRoll);
    if (versatileLine !== undefined) damageAt(`additionalDamage.${versatileLine}.damageRoll`, shown.additionalDamage?.[versatileLine]?.damageRoll);
  }
  return out;
}
