// ============================================
// Why an item stands under "No action" in the bar's items menu, where there is
// something to say: it is worn or wielded and is in the backpack. One with a
// use of its own is not there: the bar offers it, on or off (ItemUseMenu).
// ============================================

import type { TFunction } from 'i18next';
import { itemCategory } from '@/utils/itemIcons';
import { slotsForKind } from '@/utils/itemEffects';
import type { CampaignItemLookup } from '@/hooks/useCampaignItems';
import type { FifthEditionInventoryItem } from '@/types/game-systems';

const WORN = new Set(['meleeWeapon', 'rangedWeapon', 'armor', 'shield']);

export function idleItemReason(item: FifthEditionInventoryItem, library: CampaignItemLookup | undefined, t: TFunction): string | undefined {
  const known = library === 'removed' ? undefined : library;
  if (item.slot !== undefined || item.equipped) return undefined;
  const isWorn = known && known.kind !== 'ammo' ? slotsForKind(known.kind).length > 0 : WORN.has(itemCategory(item));
  return isWorn ? t('actionBar.idleItem.equip') : undefined;
}
