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
  /** The GM's own notes: a player's reading of the item comes without them. */
  description?: string;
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

/** `campaign.item.changed`: an item a character carries was edited, archived or restored. */
export interface CampaignItemChanged {
  campaignItemId: string;
}

/** One number items change on a 5e sheet: `field` is its path there (`stats.strength.score`). */
export interface EffectiveChange {
  field: string;
  from: number;
  to: number;
  sources: { itemId: string; itemName: string; effectId: string }[];
}

/** Advantage or disadvantage items give on a save (`savingThrows.dexterity`) or a skill (`skills.stealth`, `customSkills.0`). */
export interface EffectiveRollMode {
  field: string;
  mode: 'advantage' | 'disadvantage';
  sources: EffectiveChange['sources'];
}

/** GET /api/characters/:id/effective: what the character's items change, beside the numbers they leave. */
export interface EffectiveSheet {
  armorClass: number | null;
  speed: number | null;
  spellSaveDc: number | null;
  spellAttackBonus: number | null;
  changes: EffectiveChange[];
  rollModes?: EffectiveRollMode[];
}
