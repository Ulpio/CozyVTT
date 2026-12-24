// What the action bar knows of one thing a token can do. Mirrors the server's
// ActionOption (backend/src/rules/actions/catalogue.ts): no AC, no HP.

import type { AreaSpec } from '@/utils/areaGeometry';
import type { Pt } from '@/utils/aoeGeometry';
import type { ItemEffect } from '@/utils/itemEffects';
import type { ActionCost, TurnSpend } from '@/utils/turnEconomy';

export type ActionRollMode = 'normal' | 'advantage' | 'disadvantage';

export type ActionReach = { kind: 'self' | 'touch' } | { kind: 'feet'; normal: number; long?: number };

export type ActionAbility = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

/**
 * Whom the action is aimed at. Absent: one target (or none). `multi` with
 * `distinct` is up to `count` different creatures; without it, one target per
 * ray, exactly `count`, repeats allowed. `count` already counts the caster's
 * level for a cantrip; `perSlot` adds one per slot above the spell's level.
 * `withinFeet`: the most the targets may stand from each other (the server refuses more).
 */
export type ActionTargeting =
  | { kind: 'single' }
  | { kind: 'multi'; count: number; perSlot?: number; distinct: boolean; withinFeet?: number }
  | { kind: 'area'; area: AreaSpec; origin: 'self' | 'point'; rangeFeet?: number };

export interface ActionOption {
  id: string;
  name: string;
  group: 'attack' | 'spell' | 'npc' | 'common' | 'feature' | 'items';
  resolution: 'attack' | 'heal' | 'cast' | 'post' | 'save' | 'feature' | 'item';
  targeting?: ActionTargeting;
  recharge?: { min: number; spent: boolean };
  saveAbility?: ActionAbility;
  /** Character spells only: public to the caster. */
  saveDc?: number;
  spellLevel?: number;
  /** Spells: the first damage type, as the book writes it (fogo, radiante...). */
  damageType?: string;
  /** Spells: the school of magic, as the book writes it (evocação...). */
  school?: string;
  /** Spells: the picture the data chooses when nothing it rolls does, a damage type or "cura". For the picture only. */
  icon?: string;
  concentration?: boolean;
  grips?: ('one' | 'two')[];
  reach?: ActionReach;
  /** NPC options only: the attack bonus and dice, for the GM. */
  summary?: string;
  /** What taking it spends in the turn. */
  cost: ActionCost;
  /** Spells: the book's casting time, as written. */
  castingTime?: string;
  /** Casting time of a minute or more: not something to do in a fight. */
  combatUnavailable?: true;
  /** A melee weapon attack: it can be an opportunity attack off turn. */
  meleeWeapon?: true;
  /** A monster's Multiattack: it takes the Attack action, so its attacks that follow pass as part of it. */
  startsAttackAction?: true;
  /** Class features: the uses left in the pool the feature spends. */
  uses?: { left: number; max: number };
  /** Class feature that heals an amount the player chooses (Lay on Hands): the bar asks for it. */
  chosenAmount?: true;
  /** Class feature states: running now. A spell in force: what the option ends. */
  active?: true;
  /** The attack of a spell already cast, made again for no slot at the level it was cast at. */
  again?: { slotLevel: number };
  /** Weapon attacks that fire ammunition: the gear slug it fires and its name in lower case. */
  ammunition?: { slug: string; label: string };
  /** Weapon attacks: the features that can add to the hit (Sneak Attack, Divine Smite). */
  riders?: ActionFeatureRider[];
  /** Attacks and spells: the limited effects of the actor's items that can be chosen for it, spent ones included. */
  itemOptions?: ActionItemOption[];
  /** Item uses: what the use does, all at once; one with no uses left does not happen. A spell an item grants: the effect that grants it. */
  effects?: { key: string; effect: ItemEffect; usesLeft: number | null }[];
  /** Item uses and the spells items grant: why it cannot be used now. */
  unavailable?: ActionUnavailable;
  /** Spells an item grants: the inventory entry they are cast from. */
  source?: { itemId: string; itemName: string };
  /** Spells an item grants: the charges one cast takes. */
  chargeCost?: number;
}

/** Why an item, or a spell it grants, cannot be used now. */
export type ActionUnavailable = 'charges' | 'equip' | 'attune' | 'quantity' | 'conditions';

/** A limited item effect offered for an action; `usesLeft` is null when it is once a turn, which the turn's spend counts. */
export interface ActionItemOption {
  /** What the request names it by, and the turn's spend marks it with. */
  key: string;
  /** The item's name; `effect` tells two of one item apart. */
  label: string;
  itemName: string;
  effect: ItemEffect;
  usesLeft: number | null;
}

/** A feature that adds to a weapon attack's hit; `slot` when it spends a spell slot. */
export interface ActionFeatureRider {
  featureId: string;
  name: string;
  uses?: { left: number; max: number };
  slot?: true;
}

/** Where an area is aimed, in map pixels (top-left origin). The server decides who is in it. */
export interface ActionAreaPlacement {
  anchor: Pt;
  aim?: Pt;
}

/** A rider chosen for a weapon attack; a rider that spends a spell slot names its level. */
export interface ActionRiderChoice {
  featureId: string;
  slotLevel?: number;
}

/** What the client may send: never a bonus or dice. */
export interface ActionRequest {
  mapId: string;
  actorTokenId: string;
  actionId: string;
  targetTokenId?: string;
  targetTokenIds?: string[];
  area?: ActionAreaPlacement;
  mode: ActionRollMode;
  slotLevel?: number;
  grip?: 'one' | 'two';
  replaceConcentration?: boolean;
  /** Lay on Hands: how much of the pool to spend. */
  amount?: number;
  /** End a running state (Rage); without it the request starts the state, and is refused while it runs. */
  end?: true;
  riders?: ActionRiderChoice[];
  /** The item effects chosen, by the `key` of the option's `itemOptions`. */
  itemEffects?: string[];
}

/** The actor's turn in a fight, as `action.list` sends it with the options. */
export interface ActionCombatTurn {
  yourTurn: boolean;
  spend: TurnSpend;
  attacksPerAction: number;
  budgetFeet: number;
}

/** What `action.list` answers: the options and, while the actor is in an active fight, its turn. */
export interface ActionList {
  options: ActionOption[];
  combat?: ActionCombatTurn;
}

export interface ActionResolveAck {
  ok: boolean;
  messageId?: string;
  error?: string;
  code?: string;
}

// ---------------------------------------------------------------------------
// The card a bar action leaves in the chat. Mirrors the server's
// (backend/src/rules/actions/actionCard.ts): a player is sent the player
// shape, the GM the full one.
// ---------------------------------------------------------------------------

export type ActionMaskedName = 'something' | 'something-invisible';

/** What an item brought to a number or a roll. A reader is sent only those they may know of. */
export interface ActionCardModifier {
  /** The item's name, or several joined. */
  label: string;
  value?: number;
  /** A die of these sides rolled with it (Bless), on a roll off the sheet. */
  die?: number;
  mode?: 'advantage' | 'disadvantage';
  /** The lowest d20 that is a critical hit, when an item lowers it. */
  critMin?: number;
  /** Which number it changed, where a target holds more than one. */
  on?: 'attack' | 'damage' | 'healing' | 'dc';
  gmOnly?: true;
}

/** What one roll was made with, on a target attacked several times with different numbers. A player has `modifiers` alone. */
export interface ActionRollNumbers {
  ac?: number;
  acModifiers?: ActionCardModifier[];
  hitChance?: number;
  modifiers?: ActionCardModifier[];
}

/** A condition an item puts on a target. */
export interface ActionCardCondition {
  /** As the token carries it, in English. */
  name: string;
  /** The item; absent when this reader may not know it. */
  label?: string;
  /** Only the GM reads the label. */
  labelGmOnly?: true;
  rounds?: number;
  status: 'applied' | 'pending' | 'saved' | 'immune' | 'other-save' | 'gone';
  /** What keeps it off; sent to the GM and the target's own player. */
  immuneBy?: string;
}

/** Hit points an item gave the actor: what was rolled, and how much of it counted. */
export interface ActionCardItemHealing {
  label: string;
  amount: number;
  gained: number;
  temporary?: true;
  gmOnly?: true;
}

/** An item effect chosen that did nothing; `spent` when its use is gone all the same. */
export interface ActionUnusedItemOption {
  key: string;
  itemName: string;
  effect: ItemEffect;
  spent?: true;
  /** Beside `spent`: it was part of an item's use and did not come to apply. */
  unmet?: true;
  /** It had no uses left. */
  noUses?: true;
}

/** Why a question closed with nobody's answer; `unavailable` is all a player is told when the rest is not theirs to know. */
export type ActionPromptReason = 'item' | 'charges' | 'once-per-turn' | 'gone' | 'target' | 'undone' | 'unavailable';

/** A question on a card: whether to use an item's effect that fired and costs a use. A player is sent only those of their own characters. */
export interface ActionCardPrompt {
  id: string;
  characterId: string;
  itemName: string;
  effect: ItemEffect;
  status: 'open' | 'used' | 'declined' | 'closed';
  /** Beside `closed`. */
  reason?: ActionPromptReason;
  /** GM-only: the players who may answer too. `gmOnly`: none is sent it. */
  asked?: { controllerUserIds: string[]; gmOnly?: true };
}

/** What `effect.answer` says: how the question stands now, or why the answer was refused. */
export type PromptAnswerAck =
  | { ok: true; status: ActionCardPrompt['status']; reason?: ActionPromptReason }
  | { ok: false; error: string };

/** A target's saving throw on a card, as the GM reads it. */
export interface ActionTargetSave {
  ability: ActionAbility;
  dc: number;
  bonus: number;
  status: 'pending' | 'rolled';
  mode?: ActionRollMode;
  advantageReason?: 'magic-resistance';
  d20s?: number[];
  total?: number;
  success?: boolean;
  rolledBy?: 'auto' | 'owner' | 'gm';
  rolledAt?: string;
  /** What the target's items brought to the save. */
  modifiers?: ActionCardModifier[];
}

/** A target's saving throw as a player reads it: a monster's dice, total and mode stay with the GM. */
export interface PlayerActionTargetSave {
  ability: ActionAbility;
  dc: number;
  status: 'pending' | 'rolled';
  mode?: ActionRollMode;
  success?: boolean;
  rolledAt?: string;
  d20s?: number[];
  total?: number;
  /** On the viewer's own target only. */
  modifiers?: ActionCardModifier[];
}

/** The save an action asks of its targets, the same for each. */
export interface ActionCardSave {
  ability: ActionAbility;
  dc: number;
  halfOnSave: boolean;
  /** The damage is taken whole either way: the save decides only the rest of the effect. */
  fullOnSave?: boolean;
  /** The actor's items that changed the DC. */
  modifiers?: ActionCardModifier[];
}

export type ActionMonsterState = 'unharmed' | 'wounded' | 'badly-wounded' | 'down';

export interface ActionAttackResult {
  d20s: number[];
  /** Absent, with no `d20s`, when it would tell something of a masked target. */
  natural?: number;
  total: number;
  hit: boolean;
  critical: boolean;
  /** The target's item that made a critical hit a plain one; sent to the GM and the target's own player. */
  critStoppedBy?: string;
  numbers?: ActionRollNumbers;
}

export interface ActionDamagePart {
  total: number;
  type?: string;
  breakdown: string;
  /** The feature or item that added this line to a hit (Sneak Attack, Divine Smite). */
  label?: string;
  /** Only the GM reads the label. */
  labelGmOnly?: true;
  /** What the target took of it once its defenses counted; `label` is the item, or a state such as Rage. */
  taken?: { total: number; reason: 'resistance' | 'immunity' | 'vulnerability'; label: string };
}

export interface ActionCardTarget {
  tokenId: string;
  name: string;
  maskedName?: ActionMaskedName;
  isCharacter: boolean;
  ownerUserId?: string;
  showHpBar: boolean;
  ac: number;
  /** The target's items that changed `ac`. */
  acModifiers?: ActionCardModifier[];
  hitChance?: number;
  /** What the actor's items brought to its rolls on this target. */
  modifiers?: ActionCardModifier[];
  conditions?: ActionCardCondition[];
  hpBefore: number;
  hpAfter: number;
  /** 0 when no hit points are tracked: the card then shows neither HP nor a state. */
  hpMax: number;
  temp?: number;
  attack?: ActionAttackResult;
  damage?: ActionDamagePart[];
  healing?: number;
  temporaryHealing?: number;
  /** A helping spell cast on it: whether its sheet counts what it gives, or the table does. */
  boon?: 'given' | 'table';
  concentrationCheckDc?: number;
  concentrationRolledAt?: string;
  controllerUserIds?: string[];
  concealed?: boolean;
  seenBy?: string[];
  save?: ActionTargetSave;
  rays?: number;
  attacks?: ActionAttackResult[];
  undoneAt?: string;
  undoSkipped?: boolean;
}

/** What the card leaves to the people at the table. Preserve Life: the hit points to share. A spell with nothing to roll: its whole effect. */
export type LeftToTable = { kind: 'preserve-life'; pool: number } | { kind: 'spell' };

/** What a helping spell (Bless, Mage Armor) gives its targets, and until when. */
export interface CardSpellEffect {
  ac?: number;
  /** The armour class is this plus Dexterity in no armour. */
  unarmoured?: number;
  die?: number;
  until: 'concentration' | 'rest' | 'turn';
}

export interface ActionCard {
  kind: 'action';
  actor: { tokenId: string; name: string; maskedName?: ActionMaskedName; userId?: string };
  actionName: string;
  mode: ActionRollMode;
  disadvantageReason?: 'long-range';
  slotLevel?: number;
  targets: ActionCardTarget[];
  save?: ActionCardSave;
  /** The one damage roll shared by every target of a save effect. */
  damageRoll?: ActionDamagePart[];
  area?: AreaSpec;
  recharge?: { tokenId: string; optionId: string };
  /** What the actor's items brought to `damageRoll`. */
  modifiers?: ActionCardModifier[];
  selfHealing?: number;
  itemHealing?: ActionCardItemHealing[];
  /** The riders chosen for an attack that missed: not used. */
  ridersUnused?: string[];
  itemOptionsUnused?: ActionUnusedItemOption[];
  /** Those the actor's player was not told of. */
  gmItemOptionsUnused?: ActionUnusedItemOption[];
  /** What the actor's items leave to the GM to decide, each with its item's name. */
  notes?: string[];
  /** Those the actor's player was not told of. */
  gmNotes?: string[];
  byTable?: LeftToTable;
  spellEffect?: CardSpellEffect;
  extraText?: string;
  prompts?: ActionCardPrompt[];
  undo: unknown;
  undoneAt?: string;
  undoPartial?: boolean;
  /** What the undo left is all of items that fired. */
  undoPartialByItems?: true;
}

export interface PlayerActionCardTarget {
  tokenId: string;
  /** Present only when the name is not masked. */
  name?: string;
  maskedName?: ActionMaskedName;
  isCharacter: boolean;
  attack?: ActionAttackResult;
  damage?: ActionDamagePart[];
  healing?: number;
  temporaryHealing?: number;
  /** A helping spell cast on it: whether its sheet counts what it gives, or the table does. */
  boon?: 'given' | 'table';
  concentrationCheckDc?: number;
  concentrationRolledAt?: string;
  hp?: { current: number; max: number; temp?: number };
  state?: ActionMonsterState;
  rays?: number;
  attacks?: ActionAttackResult[];
  undoneAt?: string;
  save?: PlayerActionTargetSave;
  /** This viewer controls the target and its save is still pending. */
  yourSave?: true;
  /** On the actor's own player's card only. */
  modifiers?: ActionCardModifier[];
  conditions?: ActionCardCondition[];
}

export interface PlayerActionCard {
  kind: 'action';
  actor: { tokenId: string; name?: string; maskedName?: ActionMaskedName };
  actionName: string;
  mode: ActionRollMode;
  disadvantageReason?: 'long-range';
  slotLevel?: number;
  targets: PlayerActionCardTarget[];
  save?: ActionCardSave;
  damageRoll?: ActionDamagePart[];
  area?: AreaSpec;
  /** How many saves this viewer sees still pending. */
  pendingSaves?: number;
  selfHealing?: number;
  ridersUnused?: string[];
  /** These four on the actor's own player's card only. */
  modifiers?: ActionCardModifier[];
  itemHealing?: ActionCardItemHealing[];
  itemOptionsUnused?: ActionUnusedItemOption[];
  notes?: string[];
  byTable?: LeftToTable;
  spellEffect?: CardSpellEffect;
  extraText?: string;
  prompts?: ActionCardPrompt[];
  undoneAt?: string;
  undoPartial?: boolean;
}

export type ActionCardView = ActionCard | PlayerActionCard;

/** The small message a concentration roll posts. */
export interface ConcentrationCard {
  kind: 'concentration';
  actionMessageId: string;
  tokenId: string;
  name?: string;
  maskedName?: ActionMaskedName;
  dc: number;
  d20: number;
  bonus: number;
  total: number;
  kept: boolean;
  mode?: ActionRollMode;
  /** What the character's items brought, for the GM and its player. */
  modifiers?: ActionCardModifier[];
}

/** The small card a recharge roll posts (a whisper to the GM alone for a token players are not sent). */
export interface RechargeCard {
  kind: 'recharge';
  tokenId?: string;
  name?: string;
  maskedName?: ActionMaskedName;
  actionName: string;
  min: number;
  d6: number;
  recharged: boolean;
}

/** One card with a save or a question waiting on the requester, from `action.pendingSaves`. */
export interface PendingSaveCard {
  messageId: string;
  card: ActionCardView;
}
