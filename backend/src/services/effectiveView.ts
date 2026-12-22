/**
 * What GET /api/characters/:id/effective shows: the effective sheet and its
 * changes, the attack rows with the bonuses their rolls always get.
 */

import { changesAttackRows, shownAttackChanges } from '../rules/effects/shownAttacks';
import type { Token } from '../websocket/shared';
import { catalogueFor } from './actionResolver/catalogueFor';
import type { Sheet } from './actionResolver/common';
import { effectiveFor, factsOf, type EffectChange } from './actionResolver/itemEffects';

export async function effectiveView(campaignId: string, stored: Sheet): Promise<{ sheet: Sheet; changes: EffectChange[] }> {
  const { sheet, active, changes } = await effectiveFor(campaignId, stored);
  if (!changesAttackRows(active)) return { sheet, changes };
  // The bar's own reading of the rows says what each attack is: its weapon, melee or ranged, a spell or not.
  const specs = await catalogueFor(campaignId, {} as Token, sheet, []);
  return { sheet, changes: shownAttackChanges(sheet, specs, active, changes, factsOf(undefined, sheet)) };
}
