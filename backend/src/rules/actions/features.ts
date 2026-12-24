/**
 * Class features as data: the features a character has at its level (from its
 * compendium class and subclass entries), the pools their uses come from, and
 * how they show on the action bar. A feature reaches the bar only through its
 * `mechanics.action` (compendium/schemas.ts, FeatureActionSchema); one without
 * it stays text on the sheet.
 *
 * Resolving a feature option (spending its use, starting a state) is not done
 * here (services/actionResolver/features.ts); this only lists what an actor has.
 */

import { FeatureActionSchema, type FeatureAction } from '../../compendium/schemas';
import { sheetAbilityModifier } from '../../utils/rules/fifthEdition';
import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import { ABILITY_NAMES } from './savingThrow';
import { characterLevel, commonBonusActions, type ActionOption, type FeatureRider, type ResolvedActionSpec } from './catalogue';

/** A value by class level: the entry with the highest key at or below the level applies. */
export type ByLevel<T> = Record<string, T>;

export type { FeatureAction };

/** One feature of a compendium class or subclass entry. */
interface CompendiumFeature {
  name: string;
  description: string;
  level: number;
  mechanics?: unknown;
}

/** The parts of a compendium class entry the features read. */
export interface CompendiumClass {
  bookId: string;
  slug: string;
  name: string;
  data: { features?: CompendiumFeature[] };
}

/** The parts of a compendium subclass entry the features read. */
export interface CompendiumSubclass {
  bookId: string;
  slug: string;
  name: string;
  data: { parent?: string; features?: CompendiumFeature[] };
}

/** A feature the actor has, with what it does on the bar. */
export interface ActorFeature {
  /** `feature:<bookId>/<classOrSubclassSlug>/<action.key>`. */
  id: string;
  name: string;
  level: number;
  action: FeatureAction;
}

export interface ResourcePool {
  max: number;
  spent: number;
  recovers: 'short' | 'long';
}

/** The value for `level` of a by-level table, or undefined below its first key. */
export function atLevel<T>(table: ByLevel<T>, level: number): T | undefined {
  let best: number | undefined;
  for (const key of Object.keys(table)) {
    const at = Number(key);
    if (Number.isFinite(at) && at <= level && (best === undefined || at > best)) best = at;
  }
  return best === undefined ? undefined : table[String(best)];
}

/** Lowercase, accents off, spaces trimmed: how a sheet's class name meets an entry's. */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * The compendium class a sheet is of: the one its origin points at, else (a
 * sheet made before guided creation) the one whose name is the sheet's
 * class. None for a homebrew class.
 */
export function classEntryFor<C extends CompendiumClass>(sheet: FifthEditionCharacterData, classes: C[]): C | null {
  const ref = sheet?.origin?.class;
  if (ref) return classes.find((c) => c.bookId === ref.bookId && c.slug === ref.slug) ?? null;
  const name = typeof sheet?.class === 'string' ? plain(sheet.class) : '';
  if (!name) return null;
  return classes.find((c) => plain(c.name) === name) ?? null;
}

/** The features of the class and subclass up to the sheet's level that have an action the schema accepts. */
export function actorFeatures(
  sheet: FifthEditionCharacterData,
  classEntry: CompendiumClass | null,
  subclassEntry: CompendiumSubclass | null,
): ActorFeature[] {
  const level = characterLevel(sheet);
  const out: ActorFeature[] = [];
  for (const entry of [classEntry, subclassEntry]) {
    if (!entry) continue;
    for (const feature of entry.data?.features ?? []) {
      if (typeof feature?.level !== 'number' || feature.level > level) continue;
      const raw = (feature.mechanics as { action?: unknown } | undefined)?.action;
      if (raw === undefined) continue;
      const parsed = FeatureActionSchema.safeParse(raw);
      if (!parsed.success) continue;
      out.push({ id: `feature:${entry.bookId}/${entry.slug}/${parsed.data.key}`, name: feature.name, level: feature.level, action: parsed.data });
    }
  }
  return out;
}

type ResourceDecl = NonNullable<FeatureAction['resources']>[number];

function poolMax(max: ResourceDecl['max'], sheet: FifthEditionCharacterData, level: number): number {
  if (typeof max === 'number') return max;
  if (max === 'classLevel') return level;
  if (max === 'proficiency') return typeof sheet?.proficiencyBonus === 'number' ? sheet.proficiencyBonus : 2;
  if ('ability' in max && typeof max.ability === 'string') return Math.max(max.min ?? 0, sheetAbilityModifier(sheet, ABILITY_NAMES[max.ability]));
  if ('perLevel' in max && typeof max.perLevel === 'number') return max.perLevel * level;
  return atLevel(max as ByLevel<number>, level) ?? 0;
}

/**
 * The pools of uses the actor's features declare, by resource key, with what
 * the sheet has spent of each. A key declared twice takes the later
 * (higher-level) declaration.
 */
export function resourcePools(features: ActorFeature[], sheet: FifthEditionCharacterData): Record<string, ResourcePool> {
  const level = characterLevel(sheet);
  const pools: Record<string, ResourcePool> = {};
  const ordered = [...features].sort((a, b) => a.level - b.level);
  for (const feature of ordered) {
    for (const decl of feature.action.resources ?? []) {
      const max = poolMax(decl.max, sheet, level);
      const recovers = typeof decl.recovers === 'string' ? decl.recovers : (atLevel(decl.recovers, level) ?? 'long');
      const used = sheet?.featureUses?.[decl.key];
      const spent = typeof used === 'number' && used > 0 ? Math.min(used, max) : 0;
      pools[decl.key] = { max, spent, recovers };
    }
  }
  return pools;
}

/** Weapon attacks one Attack action allows: one, plus each passive extra attack. */
export function attacksPerAction(features: ActorFeature[]): number {
  return 1 + features.reduce((n, f) => n + (f.action.kind === 'passive' ? (f.action.passive?.extraAttacks ?? 0) : 0), 0);
}

/**
 * What a passive feature adds to the healing of a spell of 1st level or
 * higher, for each creature healed: 2 + the spell's level (Disciple of Life),
 * a higher slot's when it is cast with one. Known by the feature's key.
 */
export function spellHealingBonus(features: ActorFeature[], spec: ResolvedActionSpec, slotLevel: number | undefined): { label: string; value: number } | undefined {
  const level = slotLevel ?? spec.option.spellLevel ?? 0;
  const feature = features.find((f) => f.action.key === 'disciple-of-life');
  return feature && spec.source === 'spell' && level > 0 ? { label: feature.name, value: 2 + level } : undefined;
}

/** The lowest d20 roll that is a critical hit: 20, unless a passive lowers it. */
export function critMin(features: ActorFeature[]): number {
  return features.reduce((min, f) => (f.action.kind === 'passive' && f.action.passive?.critMin ? Math.min(min, f.action.passive.critMin) : min), 20);
}

/** Uses left of the pool a feature spends, when it spends one the actor has. */
function usesOf(action: FeatureAction, pools: Record<string, ResourcePool>): { left: number; max: number } | undefined {
  const pool = action.spends ? pools[action.spends.key] : undefined;
  return pool ? { left: pool.max - pool.spent, max: pool.max } : undefined;
}

/** Whether a feature's filter lets it add to this weapon attack (an addDamage rider, a state's damage bonus). */
export function riderFits(filter: FeatureAction['filter'], spec: ResolvedActionSpec, sheet: FifthEditionCharacterData): boolean {
  if (!filter) return true;
  const melee = spec.option.meleeWeapon === true;
  const finesse = spec.finesse === true;
  if (filter.melee && !melee) return false;
  if (filter.ranged && melee) return false;
  if (filter.finesseOrRanged && !(finesse || !melee)) return false;
  if (filter.strength) {
    // A ranged attack uses DEX; a finesse one the better of the two; any other STR.
    if (!melee) return false;
    if (finesse && sheetAbilityModifier(sheet, 'strength') < sheetAbilityModifier(sheet, 'dexterity')) return false;
  }
  return true;
}

/** What a state's damage bonus asks of an attack when the feature names no filter: a melee one made with STR (Rage). */
const STATE_BONUS_FILTER: NonNullable<FeatureAction['filter']> = { melee: true, strength: true };

/**
 * The flat damage the actor's states that count now (`HeldSheet.states`) add to
 * this weapon attack: each one's `damageBonus` at the actor's
 * level, when its filter lets the attack through.
 */
export function stateDamageBonus(states: ActorFeature[], spec: ResolvedActionSpec, sheet: FifthEditionCharacterData): number {
  if (spec.source !== 'weapon') return 0;
  const level = characterLevel(sheet);
  let bonus = 0;
  for (const f of states) {
    if (!f.action.damageBonus) continue;
    if (!riderFits(f.action.filter ?? STATE_BONUS_FILTER, spec, sheet)) continue;
    bonus += atLevel(f.action.damageBonus, level) ?? 0;
  }
  return bonus;
}

/** The condition a state feature shows on its token: its state name, else the feature's. */
export function stateNameOf(feature: { name: string; action: Pick<FeatureAction, 'stateName'> }): string {
  return feature.action.stateName ?? feature.name;
}

/** What a state gives whose data does not say: Rage, in books imported before these fields existed. */
const STATE_GIVES: Record<string, Pick<FeatureAction, 'resists' | 'advantageOn' | 'unlessHeavyArmor' | 'endsAtZeroHp'>> = {
  rage: { resists: { damageTypes: ['concussão', 'cortante', 'perfurante'] }, advantageOn: ['str'], unlessHeavyArmor: true, endsAtZeroHp: true },
};

/** A state feature with all its state gives, what its data leaves out included. */
export function withStateGifts(f: ActorFeature): ActorFeature {
  return Object.prototype.hasOwnProperty.call(STATE_GIVES, f.action.key) ? { ...f, action: { ...STATE_GIVES[f.action.key], ...f.action } } : f;
}

/** The actor's running states (`sheet.activeStates`), with all they give. */
export function runningStates(features: ActorFeature[], sheet: FifthEditionCharacterData): ActorFeature[] {
  const running = new Set(sheet?.activeStates ?? []);
  return features.filter((f) => f.action.kind === 'state' && running.has(f.id)).map(withStateGifts);
}

/** The running states that give what they give in the armour worn: some (Rage) give nothing in heavy armour. */
export function statesInArmour(states: ActorFeature[], heavyArmour: boolean): ActorFeature[] {
  return states.filter((s) => !(heavyArmour && s.action.unlessHeavyArmor));
}

/**
 * The dice an addDamage rider adds to a hit, before any critical: its `dice`
 * at the actor's level, or for one that spends a slot `slot.base` plus
 * `slot.perSlot` for each level above the 1st, at most `slot.maxDice` dice.
 * Undefined when it has none to add (no dice at this level, no slot level).
 */
export function riderDice(action: FeatureAction, level: number, slotLevel: number | undefined): string | undefined {
  if (action.slot) {
    if (slotLevel === undefined) return undefined;
    const base = action.slot.base.match(/^(\d+)d(\d+)$/);
    const per = action.slot.perSlot.match(/^(\d+)d(\d+)$/);
    if (!base || !per || base[2] !== per[2]) return undefined;
    const count = Number(base[1]) + Number(per[1]) * (slotLevel - 1);
    return `${Math.min(count, action.slot.maxDice)}d${base[2]}`;
  }
  return action.dice ? atLevel(action.dice, level) : undefined;
}

/** Damage types of riders whose data names none: Divine Smite, in books imported before `damageType` existed. */
const RIDER_DAMAGE_TYPES: Record<string, string> = { 'divine-smite': 'radiante' };

/** The type of the damage an addDamage rider adds: the feature's own, else the weapon's. */
export function riderDamageType(action: FeatureAction, weaponType: string | undefined): string | undefined {
  return action.damageType ?? (Object.prototype.hasOwnProperty.call(RIDER_DAMAGE_TYPES, action.key) ? RIDER_DAMAGE_TYPES[action.key] : weaponType);
}

/**
 * Kinds that are a button of their own; passive and none are not, addDamage
 * rides on weapon attacks, and makeBonus adds bonus-action copies of common actions.
 */
const BUTTON_KINDS = new Set<FeatureAction['kind']>(['state', 'heal', 'extraAction', 'attacks', 'use']);

/**
 * The catalogue with the actor's features added: an option for each feature
 * that is a button of its own (named by its label, else by the feature), each
 * addDamage feature as a rider on the weapon attacks its filter lets through,
 * and the common actions makeBonus features let be taken as a bonus action.
 */
export function withFeatures(specs: ResolvedActionSpec[], features: ActorFeature[], sheet: FifthEditionCharacterData): ResolvedActionSpec[] {
  if (features.length === 0) return specs;
  const pools = resourcePools(features, sheet);
  const active = new Set(sheet?.activeStates ?? []);
  const riders = features.filter((f) => f.action.kind === 'addDamage');

  const withRiders = specs.map((spec) => {
    if (spec.source !== 'weapon' || spec.option.group !== 'attack' || riders.length === 0) return spec;
    const fitting: FeatureRider[] = riders
      .filter((f) => riderFits(f.action.filter, spec, sheet))
      .map((f) => {
        const rider: FeatureRider = { featureId: f.id, name: f.name };
        const uses = usesOf(f.action, pools);
        if (uses) rider.uses = uses;
        if (f.action.slot) rider.slot = true;
        return rider;
      });
    return fitting.length > 0 ? { ...spec, option: { ...spec.option, riders: fitting } } : spec;
  });

  const options: ResolvedActionSpec[] = features
    .filter((f) => BUTTON_KINDS.has(f.action.kind))
    .map((f) => {
      const option: ActionOption = { id: f.id, name: f.action.label ?? f.name, group: 'feature', resolution: 'feature', cost: f.action.cost ?? 'none' };
      const uses = usesOf(f.action, pools);
      if (uses) option.uses = uses;
      if (active.has(f.id)) option.active = true;
      if (f.action.kind === 'attacks' && f.action.attacks) {
        option.reach = { kind: 'touch' };
        option.targeting = { kind: 'multi', count: f.action.attacks.count, distinct: false };
      }
      if (f.action.kind === 'heal' && f.action.spends?.chosen) {
        option.reach = { kind: 'touch' };
        option.chosenAmount = true;
      }
      const spec: ResolvedActionSpec = { option, damage: [], source: 'feature', feature: f };
      return spec;
    });

  const bonusKinds = [...new Set(features.flatMap((f) => (f.action.kind === 'makeBonus' ? f.action.makeBonus ?? [] : [])))];
  const bonusCommons = bonusKinds.length > 0 ? commonBonusActions(bonusKinds) : [];

  return [...withRiders, ...options, ...bonusCommons];
}
