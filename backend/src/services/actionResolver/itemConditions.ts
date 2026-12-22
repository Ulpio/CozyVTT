/**
 * Conditions an item puts on a target: under which name, against which DC,
 * and whether they land. They are kept on the target's token, and only one
 * that was not there already is recorded for the undo.
 */

import type { Prisma } from '@prisma/client';
import type { ActionCardTarget, CardCondition, CardModifier, UndoRecord } from '../../rules/actions/actionCard';
import { conditionLabel, sameCondition } from '../../rules/effects/conditions';
import { immuneTo } from '../../rules/effects/modifiers';
import { sheetAbilityModifier, spellcastingAbilityKey, type FifthEditionAbilityName } from '../../utils/rules/fifthEdition';
import type { EffectAction } from '../../utils/itemEffects';
import { readTokens } from '../../utils/prisma-json';
import { setCondition, type HeldSheet, type TokenEdits } from './common';
import { abilityOrigin, effectiveOf, factsOf } from './itemEffects';
import type { ItemUse } from './itemUse';

export type ApplyCondition = Extract<EffectAction, { do: 'applyCondition' }>;

/** The proficiency bonus of a sheet that has none written. */
const DEFAULT_PROFICIENCY = 2;

/** The save DC of an effect, and the items behind it: the wearer's is 8, proficiency and the best of STR, DEX and the casting ability. */
export function conditionDc(use: ItemUse, dc: number | 'wearer'): { dc: number; modifiers: CardModifier[] } {
  if (dc !== 'wearer' || !use.held) return { dc: typeof dc === 'number' ? dc : 8 + DEFAULT_PROFICIENCY, modifiers: [] };
  const { sheet } = effectiveOf(use.held, use.token);
  const casting = spellcastingAbilityKey(sheet.spellcasting?.ability) as FifthEditionAbilityName | null;
  const abilities: FifthEditionAbilityName[] = ['strength', 'dexterity', ...(casting ? [casting] : [])];
  const best = Math.max(...abilities.map((name) => sheetAbilityModifier(sheet, name)));
  return {
    dc: 8 + (typeof sheet.proficiencyBonus === 'number' ? sheet.proficiencyBonus : DEFAULT_PROFICIENCY) + best,
    modifiers: abilityOrigin(use.held, use.token, abilities, undefined).map(({ label, value }) => ({ label, value })),
  };
}

/** The condition as the card tells it, before it is known whether it lands. */
export function cardCondition({ condition, rounds }: ApplyCondition, { label, gmOnly }: Pick<CardModifier, 'label' | 'gmOnly'>): CardCondition {
  return {
    name: conditionLabel(condition),
    label,
    ...(gmOnly ? { labelGmOnly: true as const } : {}),
    ...(rounds !== undefined ? { rounds } : {}),
    status: 'pending',
  };
}

/** Marks a condition kept off by an item of the target, when one does; returns whether it did. */
export function keptOff(condition: CardCondition, entry: ActionCardTarget, sheet: HeldSheet | null, edits: TokenEdits): boolean {
  if (!sheet?.active) return false;
  const token = edits.tokens.find((t) => t?.id === entry.tokenId);
  const by = immuneTo(sheet.active, { self: factsOf(token, sheet.data) }, condition.name);
  if (!by) return false;
  condition.status = 'immune';
  condition.immuneBy = by.itemName;
  return true;
}

/** Puts a condition on the target's token, unless an item keeps it off. */
export function landCondition(condition: CardCondition, entry: ActionCardTarget, sheet: HeldSheet | null, edits: TokenEdits, undo: UndoRecord): void {
  const token = edits.tokens.find((t) => t?.id === entry.tokenId);
  if (!token) {
    condition.status = 'gone';
    return;
  }
  if (keptOff(condition, entry, sheet, edits)) return;
  condition.status = 'applied';
  const there = Array.isArray(token.conditions) ? token.conditions : [];
  if (there.some((c) => sameCondition(c, condition.name))) return;
  setCondition(edits, entry.tokenId, condition.name, true);
  undo.appliedConditions = [...(undo.appliedConditions ?? []), { tokenId: entry.tokenId, name: condition.name }];
}

/**
 * Takes off the conditions an action put on the tokens `include` lets through.
 * One whose token has moved to another map of the campaign is left on `edits`
 * to be taken off there after the commit, as a concentration's marks are.
 * Returns the tokens found on no map.
 */
export async function takeOffConditions(
  tx: Prisma.TransactionClient,
  campaignId: string,
  undo: UndoRecord,
  edits: TokenEdits,
  include: (tokenId: string) => boolean,
): Promise<string[]> {
  const applied = (undo.appliedConditions ?? []).filter((c) => include(c.tokenId));
  const isHere = (tokenId: string) => edits.tokens.some((t) => t?.id === tokenId);
  for (const { tokenId, name } of applied) setCondition(edits, tokenId, name, false);
  const away = applied.filter((c) => !isHere(c.tokenId));
  if (away.length === 0) return [];
  const maps = await tx.map.findMany({ where: { campaignId }, select: { id: true, tokens: true } });
  const gone = new Set<string>();
  for (const { tokenId, name } of away) {
    const map = maps.find((m) => readTokens(m.tokens).some((t) => t?.id === tokenId));
    if (map) (edits.elsewhere ??= []).push({ mapId: map.id, tokenIds: [tokenId], on: false, name });
    else gone.add(tokenId);
  }
  return [...gone];
}
