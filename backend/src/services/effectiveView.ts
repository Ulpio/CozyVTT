/**
 * What GET /api/characters/:id/effective shows: the effective sheet and its
 * changes, with the bonuses the rolls of its attack rows, skills and initiative
 * always get, and the effects in force.
 */

import { changesAttackRows, shownAttackChanges } from '../rules/effects/shownAttacks';
import { shownChanges } from '../rules/effects/shownChanges';
import type { ActiveEffect } from '../rules/effects/types';
import type { Token } from '../websocket/shared';
import { catalogueFor } from './actionResolver/catalogueFor';
import type { Sheet } from './actionResolver/common';
import { effectiveFor, factsOf, type EffectChange } from './actionResolver/itemEffects';

export async function effectiveView(campaignId: string, stored: Sheet): Promise<{ sheet: Sheet; skills: Sheet['skills']; changes: EffectChange[]; active: ActiveEffect[] }> {
  const { sheet, active, changes } = await effectiveFor(campaignId, stored);
  return { sheet, active, ...shownChanges(stored, sheet, active, await withAttackRows(campaignId, sheet, active, changes)) };
}

async function withAttackRows(campaignId: string, sheet: Sheet, active: ActiveEffect[], changes: EffectChange[]): Promise<EffectChange[]> {
  if (!changesAttackRows(active)) return changes;
  // The bar's own reading of the rows says what each attack is: its weapon, melee or ranged, a spell or not.
  const specs = await catalogueFor(campaignId, {} as Token, sheet, [], active);
  return shownAttackChanges(sheet, specs, active, changes, factsOf(undefined, sheet));
}
