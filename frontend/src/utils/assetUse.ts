// ============================================
// Where an asset is used, in words
//
// The server refuses to delete an asset something still names, and lists what
// does (`ASSET_IN_USE`). One line per entry, shown in the confirmation that
// asks whether to delete it anyway.
// ============================================

import i18n from '@/i18n';
import type { AssetUse } from '@/types';

/** One use as a line of text, e.g. `3 tokens on the map "Ambush Road" (The Hollow Crown)`. */
export function describeAssetUse(use: AssetUse): string {
  // An entry the viewer may not see is only counted: "2 maps you cannot see".
  if (use.name === null) return i18n.t(`assetUse.unseen.${use.kind}`, { count: use.count });
  const where = use.campaignName && use.kind !== 'campaignSetting' ? ` (${use.campaignName})` : '';
  return i18n.t(`assetUse.${use.kind}`, { count: use.count, name: use.name, where });
}
