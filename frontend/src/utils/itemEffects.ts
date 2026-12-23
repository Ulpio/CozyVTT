/**
 * The vocabulary of item effects: what an item does, when, under which
 * conditions and how often.
 *
 * Identical copy lives in backend/src/utils and frontend/src/utils; a test
 * pins them byte for byte, so edit both together.
 */

export const ITEM_KINDS = ['weapon', 'armor', 'shield', 'ring', 'amulet', 'helmet', 'cloak', 'boots', 'gloves', 'bracers', 'belt', 'staff', 'consumable', 'ammo', 'other'] as const;
export type LibraryItemKind = (typeof ITEM_KINDS)[number];
export const RARITIES = ['common', 'uncommon', 'rare', 'veryRare', 'legendary', 'artifact'] as const;
export type Rarity = (typeof RARITIES)[number];
export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type AbilityKey = (typeof ABILITIES)[number];
/**
 * Which attacks an effect is for. `melee` and `ranged` are the kinds of attack
 * roll, spells included; `rangedWeapon`, `thrown` and `unarmed` never are a spell.
 */
export type AttackScope = 'thisWeapon' | 'anyWeapon' | 'melee' | 'ranged' | 'rangedWeapon' | 'thrown' | 'unarmed' | 'spell' | 'any';

export type EffectTrigger =
  | { on: 'always' }
  | { on: 'attack' | 'hit' | 'crit'; scope: AttackScope }
  | { on: 'castSpell'; school?: string; damageType?: string; minLevel?: number }
  | { on: 'save' | 'takeDamage' | 'kill' | 'turnStart' }
  | { on: 'rest'; rest: 'short' | 'long' }
  | { on: 'use'; cost: 'action' | 'bonus' | 'reaction' };

export type EffectCondition =
  | { is: 'targetConcentrating' | 'selfConcentrating' }
  | { is: 'targetHasCondition' | 'selfHasCondition'; condition: string }
  | { is: 'targetCreatureType'; creatureType: string }
  | { is: 'selfHp'; band: 'full' | 'belowHalf' | 'zero' }
  | { is: 'rollMode'; mode: 'advantage' | 'disadvantage' }
  | { is: 'targetWithin'; feet: number }
  | { is: 'damageType'; damageType: string };

export type BonusTarget = 'attack' | 'damage' | 'ac' | 'save' | 'spellDc' | 'spellAttack' | 'skill' | 'initiative';

export type EffectAction =
  | { do: 'bonus'; to: BonusTarget; amount: number; ability?: AbilityKey; skill?: string }
  | { do: 'extraDamage'; dice: string; damageType: string }
  | { do: 'damageDefense'; defense: 'resistance' | 'immunity' | 'vulnerability'; damageType: string }
  | { do: 'conditionImmunity'; condition: string }
  | { do: 'rollMode'; mode: 'advantage' | 'disadvantage'; on: 'attack' | 'save' | 'skill'; ability?: AbilityKey; skill?: string }
  | { do: 'applyCondition'; condition: string; save?: { ability: AbilityKey; dc: number | 'wearer' }; rounds?: number }
  | { do: 'heal'; amount: string; temporary: boolean }
  | { do: 'ability'; ability: AbilityKey; mode: 'set' | 'add'; value: number }
  | { do: 'grantSpell'; spell: { bookId: string; slug: string; name: string }; dc?: number | 'wearer'; attackBonus?: number | 'wearer'; chargeCost: number }
  | { do: 'speed'; amount: number }
  | { do: 'critRange'; min: 18 | 19 }
  /** A critical hit on the wearer is a plain hit. */
  | { do: 'critImmunity' }
  | { do: 'note'; text: string };

export type EffectLimit =
  | { kind: 'always' }
  /** `shared`: the charges are the item's, one count for every effect that says so, all with the same size and recharge. */
  | { kind: 'charges'; max: number; recharge: 'short' | 'long' | 'none'; shared?: true }
  | { kind: 'oncePerTurn' }
  | { kind: 'oncePerRest'; rest: 'short' | 'long' };

export interface ItemEffect { id: string; when: EffectTrigger; if: EffectCondition[]; do: EffectAction; limit: EffectLimit }

/** The kinds that may be built on a weapon of the books, and attack as it does. */
export const takesBaseWeapon = (kind: LibraryItemKind): boolean => kind === 'weapon' || kind === 'staff';

/** What the item's own charges are counted under in an entry's `effectUses`; no effect may have it as its id. */
export const ITEM_CHARGES = '*';

/** Whether an effect spends the charges of the item, not its own. */
export const sharesCharges = (limit: EffectLimit): boolean => limit.kind === 'charges' && limit.shared === true;

/** What the uses of an effect are counted under in an entry's `effectUses`. */
export const usesKey = ({ id, limit }: Pick<ItemEffect, 'id' | 'limit'>): string => (sharesCharges(limit) ? ITEM_CHARGES : id);

/** The body slots a kind may go in; empty when it is never worn. */
export function slotsForKind(kind: LibraryItemKind): string[] {
  switch (kind) {
    case 'weapon':
    case 'staff':
      return ['main', 'off', 'both'];
    case 'armor':
      return ['armor'];
    case 'shield':
      return ['off'];
    case 'ring':
      return ['ring1', 'ring2'];
    case 'amulet':
      return ['neck'];
    case 'helmet':
      return ['head'];
    case 'cloak':
      return ['cloak'];
    case 'boots':
      return ['feet'];
    case 'gloves':
    case 'bracers':
      return ['hands'];
    case 'belt':
      return ['waist'];
    case 'ammo':
      return ['ammo'];
    case 'consumable':
    case 'other':
      return [];
  }
}
