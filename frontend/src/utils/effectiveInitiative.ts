/**
 * A 5e character's initiative with what its worn items change. The effective
 * sheet does not list initiative: it moves with the Dexterity modifier,
 * whatever else is in the total, a sheet that stores only the total included.
 */

import type { ChangeOf } from '@/hooks/useEffectiveSheet';
import type { EffectiveChange } from '@/types/campaignItems';
import { sheetAbilityModifier } from './rules/fifthEdition';
import { fifthEditionInitiativeModifier, resolveCharacterInitiative, type InitiativeResolution } from './rules/initiative';

export function initiativeChange(data: unknown, changeOf: ChangeOf): EffectiveChange | undefined {
  const dexterity = changeOf('stats.dexterity.modifier', sheetAbilityModifier(data, 'dexterity'));
  if (!dexterity) return undefined;
  const from = fifthEditionInitiativeModifier(data);
  return { ...dexterity, from, to: from + dexterity.to - dexterity.from };
}

/** How the character's initiative is determined, in any system. */
export function effectiveInitiative(gameSystem: string | null | undefined, data: unknown, changeOf: ChangeOf): InitiativeResolution | null {
  const change = gameSystem === 'FIFTH_EDITION' ? initiativeChange(data, changeOf) : undefined;
  // The rule adds Dexterity to the other bonus: what the items brought goes in the latter.
  return resolveCharacterInitiative(gameSystem, change
    ? { ...(data as object), initiativeBonus: change.to - sheetAbilityModifier(data, 'dexterity') }
    : data);
}
