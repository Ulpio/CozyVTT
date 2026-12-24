import { RollMode } from './types';
import type { ActiveSpell } from './activeSpells';
import type { Ability } from './monsterActions';
import type { AreaSpec } from '../../utils/areaGeometry';
import type { ItemEffect } from '../../utils/itemEffects';
import type { TellingPart } from '../effects/aboutTarget';
import type { Moment } from '../effects/triggers';
import type { CreatureFacts, EffectSource } from '../effects/types';
import type { Item } from '../../utils/inventory';
import type { ActionCost, TurnSpend } from '../../utils/turnEconomy';

export type MaskedName = 'something' | 'something-invisible';
export type MonsterState = 'unharmed' | 'wounded' | 'badly-wounded' | 'down';

export interface AttackResult {
  d20s: number[];
  natural: number;
  total: number;
  hit: boolean;
  critical: boolean;
  /** The target's item that made a critical hit a plain one; players read it on their own target only. */
  critStoppedBy?: string;
  /** On a target attacked several times whose rolls were not all alike: what this one was made with. */
  numbers?: RollNumbers;
}

/** What one roll was made with. Players read their own `modifiers` only. */
export interface RollNumbers {
  ac: number;
  acModifiers?: CardModifier[];
  hitChance: number;
  modifiers?: CardModifier[];
}

/** An item effect chosen that did nothing: the client describes `effect`. `spent`: the cast took its use, and none of its attacks hit. */
export interface UnusedItemOption {
  key: string;
  itemName: string;
  effect: ItemEffect;
  spent?: true;
  /** Beside `spent`: it did not come to apply, and was spent: a part of an item's use on a masked target, which would have told so, or the spell an item cast on no one it affects. */
  unmet?: true;
  /** Part of an item's use that had no uses left. */
  noUses?: true;
}

export interface DamagePart {
  total: number;
  type?: string;
  breakdown: string;
  /** The feature or the item that added this line to a hit (Sneak Attack, Divine Smite). */
  label?: string;
  /** The label tells something of a target players do not see: only the GM reads it. */
  labelGmOnly?: true;
  /** What the target took of it once the defenses of its items and running states (Rage) counted, named in `label`. Players read it on their own target; on another's, `total` is what was taken. */
  taken?: { total: number; reason: 'resistance' | 'immunity' | 'vulnerability'; label: string };
}

/** A condition an item puts on a target. */
export interface CardCondition {
  /** As the token carries it. */
  name: string;
  /** The item it comes from. */
  label: string;
  /** The effect, or the save that kept it off, tells something of a target players are shown masked: only the GM reads of the condition, and its target's player without the label. */
  labelGmOnly?: true;
  /** For how many rounds, for the table to count. */
  rounds?: number;
  /** `pending`: waiting for the target's save; `saved`: the save kept it off; `other-save`: not put on, since the hit already asked for a different save; `gone`: the save failed with the token no longer on the map. */
  status: 'applied' | 'pending' | 'saved' | 'immune' | 'other-save' | 'gone';
  /** The target's items that keep it off; players see it on their own target only. */
  immuneBy?: string;
}

/** Hit points an item gave its wearer. */
export interface CardHealing {
  label: string;
  gmOnly?: true;
  /** What was rolled, and how much of it changed the hit points: temporary ones never add up, the larger stays. */
  amount: number;
  gained: number;
  temporary?: true;
}

/**
 * What an item brought to a number or a roll, by its name. `gmOnly` marks one
 * that tells something of a creature its reader does not see.
 */
export interface CardModifier {
  label: string;
  value?: number;
  mode?: 'advantage' | 'disadvantage';
  /** The lowest d20 that is a critical hit, when an item lowers it. */
  critMin?: number;
  /** Which number it changed, where a target holds more than one. */
  on?: 'attack' | 'damage' | 'healing' | 'dc';
  gmOnly?: true;
}

export interface TargetSave {
  ability: Ability;
  dc: number;
  bonus: number;
  status: 'pending' | 'rolled';
  mode?: RollMode;
  advantageReason?: 'magic-resistance';
  /** What the target's items brought to the save, `bonus` and `mode` included; players see it on their own target only. */
  modifiers?: CardModifier[];
  d20s?: number[];
  total?: number;
  success?: boolean;
  rolledBy?: 'auto' | 'owner' | 'gm';
  rolledAt?: string;
  /** Only the GM and the target's player read of this save: that it was asked for tells something of a masked target. */
  gmOnly?: true;
  /** GM-only, while pending: who deals the damage and from how far, when the target's defenses may ask. */
  dealtBy?: { target?: CreatureFacts; distanceFeet?: number };
}

export interface ActionCardTarget {
  tokenId: string;
  name: string;
  maskedName?: MaskedName;
  isCharacter: boolean;
  ownerUserId?: string;
  showHpBar: boolean;
  /** Against the first attack on it, when several differ (`AttackResult.numbers`), like `acModifiers` and `hitChance`. */
  ac: number;
  /** GM-only: the target's items that changed `ac`. */
  acModifiers?: CardModifier[];
  hitChance?: number;
  /** What the actor's items brought to its rolls on this target, for the GM and the actor's player. */
  modifiers?: CardModifier[];
  hpBefore: number;
  hpAfter: number;
  /** 0 when the target has no hit points tracked: the card then shows neither HP nor a state. */
  hpMax: number;
  temp?: number;
  attack?: AttackResult;
  damage?: DamagePart[];
  healing?: number;
  /** Temporary hit points an item's use gave it, as rolled: they never add up, the larger stays (`temp`). */
  temporaryHealing?: number;
  /** A helping spell cast on it: whether its sheet counts what it gives. */
  boon?: BoonStanding;
  concentrationCheckDc?: number;
  /** When the target rolled to keep concentration for this card; one roll per card. */
  concentrationRolledAt?: string;
  /** GM-only: the owner and controlledBy users of the token, set at resolve time. */
  controllerUserIds?: string[];
  /** GM-only: on a masked target, what an item of the actor's that asks about it could change, applied or not; players read no detail of these. */
  keptFromPlayers?: TellingPart[];
  /**
   * GM-only: the lines of a masked target only effects that ask about it bring
   * to an item's use, whether they applied or not. Players other than its own
   * read none of them, nor what they changed: its state, a concentration check.
   */
  linesKept?: KeptLine[];
  /**
   * GM-only: a masked target of a spell from an item that asks about it, which
   * the spell may not have affected. Players other than its own read nothing of
   * what the spell did to it, whether it did or not.
   */
  castKept?: true;
  /** GM-only: true when the token was masked as 'something-invisible' at resolve time. */
  concealed?: boolean;
  /**
   * GM-only: set when some player or spectator was not sent this token at
   * resolve time (out of their sight, or on another plane); then only these
   * user ids see it on the card. Absent: everyone sent the token sees it.
   */
  seenBy?: string[];
  save?: TargetSave;
  conditions?: CardCondition[];
  /** How many rays/darts hit this target, with one attack result per ray. */
  rays?: number;
  attacks?: AttackResult[];
  undoneAt?: string;
  /** GM-only: the undo left this target's hit points, which had changed since. */
  undoSkipped?: boolean;
}

/** A line of an item's use on a target. */
export type KeptLine = 'damage' | 'healing' | 'temporaryHealing';

export interface UndoRecord {
  /** The map whose tokens the NPC entries in `hp` are on; GM-only, like the rest of the record. */
  mapId?: string;
  hp: {
    tokenId: string;
    characterId?: string;
    before: { current: number; temp: number };
    after: { current: number; temp: number };
    /** A 5e character's death saves as they were, when regaining hit points cleared them. */
    deathSaves?: unknown;
  }[];
  slot?: { characterId: string; level: number };
  concentration?: { characterId: string; before: unknown; after: unknown };
  /**
   * The concentrations the action's damage ended (0 hit points, or the save it
   * asked for failed): whose, what it was on (null for a mark with no spell
   * behind it), the tokens of `mapId` that lost their Concentrating mark, when,
   * and the character's tokens that lost it on the campaign's other maps.
   */
  concentrationEnded?: { tokenId: string; characterId?: string; before: unknown; marked: string[]; at?: string; elsewhere?: { mapId: string; tokenIds: string[] }[] }[];
  /**
   * The states (Rage) that ended because the damage left their character at 0:
   * the tokens of `mapId` that lost the state's condition, when, and the
   * character's tokens that lost it on the campaign's other maps.
   */
  statesEnded?: { tokenId: string; characterId: string; featureId: string; stateName: string; marked: string[]; at: string; elsewhere?: { mapId: string; tokenIds: string[] }[] }[];
  recharge?: { mapId: string; tokenId: string; optionId: string };
  /**
   * What the action itself spent of its actor's turn in a fight. Given back
   * only while that turn is still going (a reaction: that round).
   */
  economy?: {
    campaignId: string;
    tokenId: string;
    round: number;
    spent: EconomySpent;
    /**
     * The once-a-turn features (Sneak Attack) the action's hit marked, and
     * whose turn it was then: the undo takes the marks back while that same
     * turn is still going.
     */
    oncePerTurn?: { keys: string[]; currentTokenId: string | null };
  };
  /** What a class feature spent of its character's pools (`featureUses`), by resource key. */
  uses?: { characterId: string; key: string; amount: number }[];
  /** A state feature (Rage) this card started, or ended (`started: false`), and the condition it put on or took off the token. */
  state?: { characterId: string; featureId: string; tokenId: string; mapId: string; stateName: string; started: boolean; endsAtZeroHp?: true };
  /** The spell the card put in force on its caster, and the one of the same kind it took the place of, or ended. */
  spell?: { characterId: string; added?: ActiveSpell; removed?: ActiveSpell };
  /**
   * The card gave its actor an extra action this turn (Action Surge); the
   * undo takes it back with the rest of `economy`, while that turn is going.
   */
  extraAction?: true;
  /**
   * A rest: each character's sheet parts (`hp`, `spellcasting.slots`,
   * `featureUses`, `hitDice`, `activeStates`) as they were before it, and the
   * state conditions it took off tokens of `mapId`. `hp` is there only when
   * the rest changed it, with what it left in `hpAfter` (absent on cards from
   * before it was kept): hit points changed since are left alone. `after` is
   * the other parts as the rest left them, and `usesMax` how many uses each
   * pool holds, so the undo takes back only what the rest gave; absent on older
   * cards, whose parts go back as they were.
   */
  sheets?: {
    characterId: string;
    before: Record<string, unknown>;
    hpAfter?: { current: number; temp: number };
    after?: Record<string, unknown>;
    usesMax?: Record<string, number>;
  }[];
  conditions?: { tokenId: string; name: string }[];
  /** A shot's ammunition (Faithful): the stack it came off, and the item to recreate if the stack is gone by the undo. */
  ammo?: { characterId: string; itemId: string; slug: string; amount: number; label?: string; compendiumRef?: { bookId: string; slug: string } };
  /** The uses of item effects the action spent: `effectId` is the count in `effectUses` of the inventory entry `itemId`, an effect's or the item's own. */
  effectUses?: { characterId: string; itemId: string; effectId: string; amount: number }[];
  /** The consumables used up, one each: the whole inventory entry as it was with that one still there, to put back when none is left. */
  consumed?: { characterId: string; entryId: string; entry: Item }[];
  /** The conditions the action put on tokens of `mapId`; one that was already there is not here. */
  appliedConditions?: { tokenId: string; name: string }[];
  /** The once-a-turn effects of an item that fired by itself, marked used in that turn: `economy` holds those of an action. */
  onceMarks?: { campaignId: string; tokenId: string; keys: string[]; round: number; currentTokenId: string | null };
  /** A pick-up of shot ammunition: per kind what went back on the stack and what had been counted, so the undo takes back just that. */
  ammoRecovered?: { characterId: string; back: { slug: string; itemId: string; amount: number; shot: number }[] };
  /** The rations a long rest ate: what to give back to each character, without touching the rest of the inventory. */
  rations?: { characterId: string; itemId: string; name: string; compendiumRef?: { bookId: string; type?: string; slug: string }; amount: number }[];
}

/**
 * One card's share of a turn: what it was spent as; whether it took an extra
 * action (Action Surge) rather than the action; the attack fields as they
 * were when it took the action (an `action`, or the attack that started the
 * Attack action), to put back with it; and whether it was a Dash.
 */
export interface EconomySpent {
  as: ActionCost;
  extraAction?: true;
  tookAction?: Pick<TurnSpend, 'attacksLeft' | 'attackActionTaken'>;
  /** Which of the turn's Attack actions (TurnSpend.attackActions) it is part of; absent on cards from before they were counted. */
  attackAction?: string;
  /** How many times the GM had given the action back when it was spent; absent for none. */
  restores?: number;
  dash?: true;
}

/** Why a question closed with nobody's answer: what it would have used, or who it was about, is no longer there. */
export type PromptClosed = 'item' | 'charges' | 'once-per-turn' | 'gone' | 'target' | 'undone';

/** The reason as it is told: `unavailable` for a player who is not to know that the other creature left. */
export type PromptReason = PromptClosed | 'unavailable';

/**
 * A question on a card: whether to use an item's effect that fires at what the
 * card tells, and costs a use. Only the GM and who controls the character are
 * sent it.
 */
export interface CardPrompt {
  id: string;
  characterId: string;
  itemName: string;
  effect: ItemEffect;
  status: 'open' | 'used' | 'declined' | 'closed';
  /** Beside `closed`. */
  reason?: PromptClosed;
  /** GM-only: what the server needs to act on a yes. */
  asked: {
    source: EffectSource;
    on: Moment['on'];
    /** The character's token, which must still be on the map. */
    tokenId?: string;
    /** The other creature: who dealt the damage, or who was killed. */
    otherTokenId?: string;
    /** The card's target it answers to; undone with it. */
    about?: string;
    /** The players who controlled the character when it was asked. */
    controllerUserIds: string[];
    /** Those of them who were not sent the other creature. */
    otherUnsentTo?: string[];
    /** It would tell its player something of a creature they do not see: the GM alone reads and answers it. */
    gmOnly?: true;
  };
}

/** One character of a rest. `own` is for who controls it and the GM; the others read `told`, and nothing of a masked one. */
export interface RestPart {
  name: string;
  /** The name the others read. */
  label: string;
  maskedName?: MaskedName;
  tokenId?: string;
  controllerUserIds: string[];
  own: string;
  told: string;
}

/** Preserve Life: the hit points to share among creatures near. A spell with nothing to roll: its whole effect. */
export type LeftToTable = { kind: 'preserve-life'; pool: number } | { kind: 'spell' };

/** What a helping spell (Bless, Mage Armor) gives its targets, and until when. */
export interface CardSpellEffect {
  ac?: number;
  unarmoured?: number;
  die?: number;
  until: 'concentration' | 'rest' | 'turn';
}

/** Whether a target's sheet counts what the spell gives, or the table does. */
export type BoonStanding = 'given' | 'table';

export interface ActionCard {
  kind: 'action';
  actor: { tokenId: string; name: string; maskedName?: MaskedName; userId?: string };
  actionName: string;
  /**
   * GM-only, on the card of an obscured actor: what players but its own read
   * in place of `actionName`. Its items would tell who it is, so nothing on
   * the card names what brought a line of damage or a condition to them.
   */
  unnamed?: string;
  /** GM-only, beside `unnamed`: every player who runs the actor, whom its items are named to. Absent on an older card, which names them to `actor.userId` alone. */
  namedToUserIds?: string[];
  mode: RollMode;
  disadvantageReason?: 'long-range';
  slotLevel?: number;
  targets: ActionCardTarget[];
  /**
   * `fullOnSave`: the damage is taken whole either way, the save decides only the rest of the effect.
   * `byItem`: an item's condition asked for it, so it is told only to who reads of a target making it.
   * `modifiers`: the actor's items that changed `dc`, for the GM and the actor's player.
   */
  save?: { ability: Ability; dc: number; halfOnSave: boolean; fullOnSave?: true; byItem?: true; modifiers?: CardModifier[] };
  /** The one damage roll shared by every target of a save effect. */
  damageRoll?: DamagePart[];
  /** What the actor's items brought to `damageRoll`, for the GM and the actor's player. */
  modifiers?: CardModifier[];
  area?: AreaSpec;
  /** GM-only. */
  recharge?: { tokenId: string; optionId: string };
  /** What the actor healed itself by draining its target (Vampiric Touch). */
  selfHealing?: number;
  /** What the actor's items healed it, for the GM and the actor's player. */
  itemHealing?: CardHealing[];
  /** The riders chosen for an attack that missed: not used, nothing of theirs spent. */
  ridersUnused?: string[];
  /** The effects chosen that did not come to apply, nothing of theirs spent; for the GM and the actor's player. */
  itemOptionsUnused?: UnusedItemOption[];
  /** GM-only: those that tell something of a target the actor's player does not see. */
  gmItemOptionsUnused?: UnusedItemOption[];
  /** What the actor's items leave to the GM to decide, each with its item's name; for the GM and the actor's player. */
  notes?: string[];
  /** GM-only: those that tell something of a target the actor's player does not see. */
  gmNotes?: string[];
  /** What the action spends for but leaves to the people at the table, said in the reader's language. */
  byTable?: LeftToTable;
  spellEffect?: CardSpellEffect;
  extraText?: string;
  /** A rest: what it did for each character, `extraText` being all of it. Players are sent the parts they may read, in its place. */
  rest?: RestPart[];
  /** The items' effects waiting on a yes. */
  prompts?: CardPrompt[];
  /** GM-only: the cards of the items that fired at what this one did, in order, each with the target it answers to; undone with it. */
  triggered?: { messageId: string; about?: string }[];
  /** GM-only: the card is of an item that fired by itself, at this moment. Nothing fires at what it does. */
  trigger?: Moment['on'];
  undo: UndoRecord;
  undoneAt?: string;
  undoPartial?: boolean;
  /** GM-only: what the undo left is all of items that fired; players read it on the items' own cards, those they are sent. */
  undoPartialByItems?: true;
}

export type Viewer = { role: 'GM' | 'PLAYER' | 'SPECTATOR'; userId: string };

/** `d20s` is empty and `natural` absent when they would tell something of a masked target. */
export type PlayerAttackResult = Omit<AttackResult, 'numbers' | 'natural'> & { natural?: number; numbers?: Pick<RollNumbers, 'modifiers'> };

/** What a non-GM reader receives: no AC, hit chance, undo record or hidden HP. */
export interface PlayerActionCardTarget {
  tokenId: string;
  /** Present only when the name is not masked. */
  name?: string;
  maskedName?: MaskedName;
  isCharacter: boolean;
  attack?: PlayerAttackResult;
  damage?: DamagePart[];
  healing?: number;
  temporaryHealing?: number;
  boon?: BoonStanding;
  concentrationCheckDc?: number;
  concentrationRolledAt?: string;
  hp?: { current: number; max: number; temp?: number };
  state?: MonsterState;
  rays?: number;
  attacks?: PlayerAttackResult[];
  undoneAt?: string;
  save?: PlayerTargetSave;
  /** Only for the actor's own player. */
  modifiers?: CardModifier[];
  /** This viewer controls the target and its save is still pending. */
  yourSave?: true;
  conditions?: (Omit<CardCondition, 'label' | 'labelGmOnly'> & { label?: string })[];
}

export interface PlayerTargetSave {
  ability: Ability;
  dc: number;
  status: 'pending' | 'rolled';
  mode?: RollMode;
  success?: boolean;
  rolledAt?: string;
  /** Only for a character or a player-controlled token; a monster's roll stays with the GM. */
  d20s?: number[];
  total?: number;
  /** Only for a target of the viewer's own. */
  modifiers?: CardModifier[];
}

export interface PlayerActionCard {
  kind: 'action';
  actor: { tokenId: string; name?: string; maskedName?: MaskedName };
  actionName: string;
  mode: RollMode;
  disadvantageReason?: 'long-range';
  slotLevel?: number;
  targets: PlayerActionCardTarget[];
  save?: ActionCard['save'];
  damageRoll?: DamagePart[];
  /** Only for the actor's own player. */
  modifiers?: CardModifier[];
  area?: AreaSpec;
  pendingSaves?: number;
  selfHealing?: number;
  /** Only for the actor's own player. */
  itemHealing?: CardHealing[];
  ridersUnused?: string[];
  /** Only for the actor's own player, as `notes`. */
  itemOptionsUnused?: UnusedItemOption[];
  notes?: string[];
  byTable?: LeftToTable;
  spellEffect?: CardSpellEffect;
  extraText?: string;
  /** Only those of the viewer's own characters. */
  prompts?: (Omit<CardPrompt, 'asked' | 'reason'> & { reason?: PromptReason })[];
  undoneAt?: string;
  undoPartial?: boolean;
}

export function monsterState(current: number, max: number): MonsterState {
  if (current <= 0) return 'down';
  if (current >= max) return 'unharmed';
  if (current > max / 2) return 'wounded';
  return 'badly-wounded';
}

/** Why a question closed, as this viewer may be told. */
export function promptReason({ asked, reason }: CardPrompt, viewer: Viewer): PromptReason | undefined {
  return reason === 'target' && viewer.role !== 'GM' && asked.otherUnsentTo?.includes(viewer.userId) ? 'unavailable' : reason;
}

function canSeeHp(t: ActionCardTarget, viewer: Viewer): boolean {
  // A masked target ("something") shows players a state only: exact HP would say which creature it is.
  if (t.maskedName) return false;
  if (t.showHpBar) return true;
  return t.isCharacter && viewer.role === 'PLAYER' && t.ownerUserId !== undefined && t.ownerUserId === viewer.userId;
}

/** The modifiers a player may read, when `userIds` (whose creature it is) names them; else undefined. */
export function ownModifiers(modifiers: CardModifier[] | undefined, userIds: string[] | undefined, viewer: Viewer): CardModifier[] | undefined {
  if (viewer.role !== 'PLAYER' || !userIds?.includes(viewer.userId)) return undefined;
  const shown = (modifiers ?? []).filter((m) => !m.gmOnly).map((m) => ({ ...m }));
  return shown.length > 0 ? shown : undefined;
}

/** A line of damage as a player reads it: `own` is whether its target is theirs, who alone read what their items' defenses did. */
function projectDamage({ label, labelGmOnly, taken, ...part }: DamagePart, own: boolean): DamagePart {
  const out: DamagePart = { ...part };
  if (label !== undefined && !labelGmOnly) out.label = label;
  if (taken && own) out.taken = { ...taken };
  else if (taken) {
    // The dice alone: what they rolled would tell the difference.
    out.total = taken.total;
    out.breakdown = part.breakdown.split(':')[0];
  }
  return out;
}

/** Damage as its total alone, with no line, type or dice. */
const totalOf = (parts: DamagePart[]): DamagePart[] =>
  (parts.length === 0 ? [] : [{ total: parts.reduce((sum, d) => sum + (d.taken?.total ?? d.total), 0), breakdown: '' }]);

const controls = (t: ActionCardTarget, viewer: Viewer): boolean => viewer.role === 'PLAYER' && (t.controllerUserIds?.includes(viewer.userId) ?? false);

/** What players read no detail of on this target; its own player knows what it is. */
const keptFrom = (t: ActionCardTarget, viewer: Viewer): TellingPart[] =>
  (controls(t, viewer) ? [] : t.castKept ? ['roll', 'damage', 'dc'] : t.keptFromPlayers ?? []);

/** An attack as players read it: of the numbers it was made with, only the actor's own player's modifiers. */
function projectAttack({ numbers, critStoppedBy, ...rolled }: AttackResult, viewer: Viewer, actorUserIds: string[], kept: TellingPart[], own: boolean): PlayerAttackResult {
  const attack = { ...rolled, ...(own && critStoppedBy !== undefined ? { critStoppedBy } : {}) };
  if (kept.includes('roll')) return { d20s: [], total: attack.total, hit: attack.hit, critical: attack.critical };
  // Numbers of its own would tell that the effect applied to one attack and not to another.
  if (kept.length > 0) return { ...attack, d20s: [...attack.d20s] };
  const modifiers = ownModifiers(numbers?.modifiers, actorUserIds, viewer);
  return { ...attack, d20s: [...attack.d20s], ...(modifiers ? { numbers: { modifiers } } : {}) };
}

/** Whether a target is on this viewer's card: one hidden, or out of their sight, is only when they control it. */
export function sentTo(t: ActionCardTarget, viewer: Viewer): boolean {
  if (viewer.role === 'GM') return true;
  if (!t.concealed && (!t.seenBy || t.seenBy.includes(viewer.userId))) return true;
  return viewer.role === 'PLAYER' && (t.controllerUserIds?.includes(viewer.userId) ?? false);
}

/** Whether this viewer reads of the target's save. */
const saveSentTo = (t: ActionCardTarget, viewer: Viewer): boolean =>
  t.save !== undefined && ((!t.save.gmOnly && !t.castKept) || controls(t, viewer));

function projectTarget(t: ActionCardTarget, viewer: Viewer, cardUndone: boolean, actorUserIds: string[], cardDc: number | undefined): PlayerActionCardTarget {
  const out: PlayerActionCardTarget = { tokenId: t.tokenId, isCharacter: t.isCharacter };
  const own = viewer.role === 'PLAYER' && (t.controllerUserIds?.includes(viewer.userId) ?? false);
  if (t.maskedName) out.maskedName = t.maskedName;
  else out.name = t.name;
  if (t.castKept && !own) {
    if (t.undoneAt !== undefined) out.undoneAt = t.undoneAt;
    return out;
  }
  const kept = keptFrom(t, viewer);
  if (t.attack) out.attack = projectAttack(t.attack, viewer, actorUserIds, kept, own);
  const unsaid = own ? [] : t.linesKept ?? [];
  if (t.damage && !unsaid.includes('damage')) out.damage = kept.length > 0 ? totalOf(t.damage) : t.damage.map((d) => projectDamage(d, own));
  const conditions = (t.conditions ?? []).filter((c) => own || !c.labelGmOnly);
  if (conditions.length > 0) {
    out.conditions = conditions.map(({ label, labelGmOnly, immuneBy, ...c }) => (
      { ...c, ...(labelGmOnly || !label ? {} : { label }), ...(immuneBy !== undefined && own ? { immuneBy } : {}) }));
  }
  if (t.healing !== undefined && !unsaid.includes('healing')) out.healing = t.healing;
  if (t.temporaryHealing !== undefined && !unsaid.includes('temporaryHealing')) out.temporaryHealing = t.temporaryHealing;
  // Whether a masked creature has a sheet is not told.
  if (t.boon && (own || !t.maskedName)) out.boon = t.boon;
  const brought = ownModifiers(t.modifiers, actorUserIds, viewer);
  if (brought) out.modifiers = brought;
  if (t.concentrationCheckDc !== undefined && unsaid.length === 0) out.concentrationCheckDc = t.concentrationCheckDc;
  if (t.concentrationRolledAt !== undefined && unsaid.length === 0) out.concentrationRolledAt = t.concentrationRolledAt;
  if (t.rays !== undefined) out.rays = t.rays;
  if (t.attacks) out.attacks = t.attacks.map((a) => projectAttack(a, viewer, actorUserIds, kept, own));
  if (t.undoneAt !== undefined) out.undoneAt = t.undoneAt;
  if (t.save && saveSentTo(t, viewer)) {
    const s = t.save;
    const save: PlayerTargetSave = { ability: s.ability, dc: kept.includes('dc') ? cardDc ?? s.dc : s.dc, status: s.status };
    // A monster's roll stays with the GM, its mode too: an advantage would tell a Magic Resistance.
    const publicRoll = t.isCharacter || (t.controllerUserIds?.length ?? 0) > 0;
    if (publicRoll && s.mode !== undefined) save.mode = s.mode;
    if (s.success !== undefined) save.success = s.success;
    if (s.rolledAt !== undefined) save.rolledAt = s.rolledAt;
    if (publicRoll && s.d20s) save.d20s = [...s.d20s];
    if (publicRoll && s.total !== undefined) save.total = s.total;
    const modifiers = ownModifiers(s.modifiers, t.controllerUserIds, viewer);
    if (modifiers) save.modifiers = modifiers;
    out.save = save;
    if (
      s.status === 'pending' && viewer.role === 'PLAYER' && !t.undoneAt && !cardUndone &&
      t.controllerUserIds?.includes(viewer.userId)
    ) out.yourSave = true;
  }
  // No hit points tracked (a statue, a hand-made token): neither HP nor a state, not "down".
  if (t.hpMax <= 0) return out;
  if (canSeeHp(t, viewer)) {
    out.hp = { current: t.hpAfter, max: t.hpMax };
    if (t.temp !== undefined) out.hp.temp = t.temp;
  } else if (unsaid.length === 0) {
    out.state = monsterState(t.hpAfter, t.hpMax);
  }
  return out;
}

/** Who rested and what it did, as this viewer may read it. */
function projectRest(parts: RestPart[], viewer: Viewer): Pick<PlayerActionCard, 'actor' | 'extraText'> {
  const mine = (p: RestPart) => viewer.role === 'PLAYER' && p.controllerUserIds.includes(viewer.userId);
  const known = parts.filter((p) => mine(p) || !p.maskedName);
  const text = known.map((p) => (mine(p) ? p.own : p.told)).join('\n');
  const tokenId = known.find((p) => p.tokenId)?.tokenId ?? '';
  const mask = parts[0]?.maskedName;
  const actor = known.length === 0 && mask && parts.every((p) => p.maskedName === mask)
    ? { tokenId, maskedName: mask }
    : { tokenId, name: parts.map((p) => (mine(p) ? p.name : p.label)).join(', ') };
  return { actor, ...(text ? { extraText: text } : {}) };
}

/** The card with nothing that names the actor's items. */
function withoutItemNames(card: ActionCard, actionName: string): ActionCard {
  const bare = (parts: DamagePart[]) => parts.map(({ label: _label, labelGmOnly: _gmOnly, ...part }) => part);
  return {
    ...card,
    actionName,
    ...(card.damageRoll ? { damageRoll: bare(card.damageRoll) } : {}),
    targets: card.targets.map((t) => ({
      ...t,
      ...(t.damage ? { damage: bare(t.damage) } : {}),
      // Still named to nobody where the condition itself is kept from players.
      ...(t.conditions ? { conditions: t.conditions.map((c) => (c.labelGmOnly ? c : { ...c, label: '' })) } : {}),
    })),
  };
}

export function projectActionCard(stored: ActionCard, viewer: Viewer): PlayerActionCard | ActionCard {
  if (viewer.role === 'GM') return stored;
  const named = viewer.role === 'PLAYER' && (stored.namedToUserIds?.includes(viewer.userId) ?? stored.actor.userId === viewer.userId);
  const card = stored.unnamed === undefined || named ? stored : withoutItemNames(stored, stored.unnamed);

  const actor: PlayerActionCard['actor'] = { tokenId: card.actor.tokenId };
  if (card.actor.maskedName) actor.maskedName = card.actor.maskedName;
  else actor.name = card.actor.name;

  // A concealed target, or one this viewer was not sent, never appears, unless
  // this viewer controls it (they know it exists).
  const visible = card.targets.filter((t) => sentTo(t, viewer));

  // Whose items the actor's modifiers tell of.
  const actorUserIds = card.actor.userId ? [card.actor.userId] : [];
  // Aimed at one creature, the whole card is about it.
  const only = card.targets.length === 1 ? keptFrom(card.targets[0], viewer) : [];
  const cardDc = card.save && !card.save.byItem ? card.save.dc : undefined;
  const out: PlayerActionCard = {
    kind: 'action',
    actor,
    actionName: card.actionName,
    mode: only.includes('roll') ? 'normal' : card.mode,
    targets: visible.map((t) => projectTarget(t, viewer, card.undoneAt !== undefined, actorUserIds, cardDc)),
  };
  // A save an item's condition asked for is told only beside a target that makes it.
  if (card.save && (!card.save.byItem || visible.some((t) => saveSentTo(t, viewer)))) {
    const { modifiers: all, byItem: _byItem, ...save } = card.save;
    // Items may ask each target for a save of its own: the one told is of a target this viewer reads.
    const told = card.save.byItem ? visible.filter((t) => saveSentTo(t, viewer)).map((t) => t.save!) : [];
    const same = told.length === 0 || told.some((s) => s.ability === save.ability && s.dc === save.dc);
    if (!same) Object.assign(save, { ability: told[0].ability, dc: told[0].dc });
    const modifiers = same ? ownModifiers(all, actorUserIds, viewer) : undefined;
    out.save = modifiers ? { ...save, modifiers } : save;
    out.pendingSaves = card.undoneAt ? 0 : visible.filter((t) => saveSentTo(t, viewer) && t.save?.status === 'pending' && !t.undoneAt).length;
  }
  if (card.damageRoll) out.damageRoll = only.length > 0 ? totalOf(card.damageRoll) : card.damageRoll.map((d) => projectDamage(d, false));
  const brought = ownModifiers(card.modifiers, actorUserIds, viewer);
  if (brought) out.modifiers = brought;
  if (card.area) out.area = JSON.parse(JSON.stringify(card.area));
  if (card.disadvantageReason && !only.includes('roll')) out.disadvantageReason = card.disadvantageReason;
  if (card.slotLevel !== undefined) out.slotLevel = card.slotLevel;
  if (card.spellEffect) out.spellEffect = { ...card.spellEffect };
  if (card.byTable) out.byTable = { ...card.byTable };
  // A GM NPC's extra text is GM-only; a player character's is public.
  if (card.rest) Object.assign(out, projectRest(card.rest, viewer));
  else if (card.extraText !== undefined && card.actor.userId !== undefined) out.extraText = card.extraText;
  if (card.undoneAt !== undefined) out.undoneAt = card.undoneAt;
  // Neither tells what became of a target the cast is kept from this viewer on.
  const castKept = card.targets.some((t) => t.castKept && !controls(t, viewer));
  if (card.selfHealing !== undefined && !castKept) out.selfHealing = card.selfHealing;
  // Nor does a rider left unused go to who is not sent some target: it may be the one missed.
  if (card.ridersUnused && !castKept && visible.length === card.targets.length) out.ridersUnused = [...card.ridersUnused];
  if (viewer.role === 'PLAYER' && actorUserIds.includes(viewer.userId)) {
    if (card.itemOptionsUnused) out.itemOptionsUnused = card.itemOptionsUnused.map((o) => ({ ...o }));
    if (card.notes) out.notes = [...card.notes];
    const healing = (card.itemHealing ?? []).filter((h) => !h.gmOnly);
    if (healing.length > 0) out.itemHealing = healing.map((h) => ({ ...h }));
  }
  const prompts = (card.prompts ?? []).filter(({ asked }) => viewer.role === 'PLAYER' && !asked.gmOnly && asked.controllerUserIds.includes(viewer.userId));
  if (prompts.length > 0) {
    out.prompts = prompts.map((prompt) => {
      const { asked: _asked, reason: _reason, ...told } = prompt;
      const reason = promptReason(prompt, viewer);
      return { ...told, ...(reason ? { reason } : {}) };
    });
  }
  // "Partial" names a target whose hit points the undo left: only one this
  // viewer sees, or a hidden one would show through. A card from before
  // targets were marked one by one keeps its own flag.
  // Nor does it tell that hit points this viewer reads nothing of had changed.
  const marked = card.targets.some((t) => t.undoSkipped !== undefined);
  const unsaid = (t: ActionCardTarget) => (t.linesKept !== undefined || t.castKept === true) && !controls(t, viewer);
  if (card.undoPartial && !card.undoPartialByItems && (!marked || visible.some((t) => t.undoSkipped && !unsaid(t)))) out.undoPartial = true;
  return out;
}
