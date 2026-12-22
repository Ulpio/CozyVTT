/**
 * A 5e character's initiative with what its worn items change. The server
 * answers it as one change to the whole modifier, Dexterity's part included,
 * so Dexterity's own change is never added to it here.
 */

import type { ChangeOf } from '@/hooks/useEffectiveSheet';
import type { EffectiveChange } from '@/types/campaignItems';
import { sheetAbilityModifier } from './rules/fifthEdition';
import { fifthEditionInitiativeModifier, resolveCharacterInitiative, type InitiativeResolution } from './rules/initiative';

export function initiativeChange(data: unknown, changeOf: ChangeOf): EffectiveChange | undefined {
  return changeOf('initiative', fifthEditionInitiativeModifier(data));
}

/** How the character's initiative is determined, in any system. */
export function effectiveInitiative(gameSystem: string | null | undefined, data: unknown, changeOf: ChangeOf): InitiativeResolution | null {
  const change = gameSystem === 'FIFTH_EDITION' ? initiativeChange(data, changeOf) : undefined;
  // The rule adds the stored Dexterity to the other bonus: the rest of the total goes in the latter.
  return resolveCharacterInitiative(gameSystem, change
    ? { ...(data as object), initiativeBonus: change.to - sheetAbilityModifier(data, 'dexterity') }
    : data);
}
