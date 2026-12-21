/**
 * The campaign item library, as the server sends and takes it
 * (backend/src/routes/campaignItems.ts).
 */

import type { ItemEffect, LibraryItemKind, Rarity } from '@/utils/itemEffects';

export interface BookRef {
  bookId: string;
  slug: string;
}

/**
 * `icon` is `local:<file>` (a picture from public/icons/local, see
 * utils/localItemIcons.ts) or `lucide:<Name>` (one of the app's generic icons).
 */
export interface CampaignItem {
  id: string;
  campaignId: string;
  name: string;
  description: string;
  kind: LibraryItemKind;
  rarity: Rarity;
  requiresAttunement: boolean;
  icon: string | null;
  weight: number | null;
  value: number | null;
  baseWeaponRef: BookRef | null;
  baseArmorRef: BookRef | null;
  effects: ItemEffect[];
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the editor saves; empty optional fields are left out. */
export interface CampaignItemInput {
  name: string;
  description?: string;
  kind: LibraryItemKind;
  rarity: Rarity;
  requiresAttunement: boolean;
  icon?: string;
  weight?: number;
  value?: number;
  baseWeaponRef?: BookRef;
  baseArmorRef?: BookRef;
  effects: ItemEffect[];
}
