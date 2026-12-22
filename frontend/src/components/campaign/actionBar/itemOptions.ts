// ============================================
// The options that come of an inventory entry: using it (`item-use:<entry>:<cost>`)
// and casting a spell it grants (`source`), as the server's catalogue names them.
// ============================================

import type { ActionOption } from '@/types/actions';

const USE = 'item-use:';

/** The inventory entry an option uses; undefined for one that uses none. */
export function usedEntryId(option: ActionOption): string | undefined {
  if (option.source) return option.source.itemId;
  return option.id.startsWith(USE) ? option.id.slice(USE.length, option.id.lastIndexOf(':')) : undefined;
}
