import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import type { WeaponHit } from '../../compendium/schemas';
import type { NpcStatBlockInput } from '../../validators/statBlock';
import { parseDiceExpression } from '../../utils/dice-parser';
import {
  SPELL_SAVE_DC_BASE,
  fifthEditionSpellAttackBonus,
  fifthEditionSpellSaveDC,
  sheetAbilityModifier,
  sheetProficiencyBonus,
  spellcastingAbilityKey,
  spellcastingAbilityModifier,
} from '../../utils/rules/fifthEdition';
import type { AreaSpec } from '../../utils/areaGeometry';
import { parseAreaText } from './areaText';
import { parseMonsterAction, parseMonsterSaveAction, type Ability, type SaveEffect } from './monsterActions';
import { metresToFeet, parseRangeText, selfRangeFeet, targetsWithinFeet, textRangeFeet } from './rangeText';
import { cantripTier } from '../../services/actionResolver/dice';
import type { ItemEffect } from '../../utils/itemEffects';
import type { ActionCost } from '../../utils/turnEconomy';
import { effectKey } from '../effects/collect';
import { isSpellRow, wornSpellBonuses, type EffectChange } from '../effects/effectiveSheet';
import { mayCast, type ItemSpellOption, type ItemUseOption } from '../effects/itemActions';
import type { ActiveEffect, AttackFacts, CreatureFacts } from '../effects/types';
import { spellBoon, type SpellBoon } from '../effects/spellBoons';
import { attackGoesOn, type ActiveSpell } from './activeSpells';
import type { ActorFeature } from './features';

/** The abilities as a pt-BR sheet shortens them, for the GM's line under a save button (its damage types are pt-BR too). */
const ABILITY_SHORT: Record<Ability, string> = { str: 'For', dex: 'Des', con: 'Con', int: 'Int', wis: 'Sab', cha: 'Car' };

export type ActionId = string;

/** Who an action can reach: one target, a number of them, or whatever a shape covers. */
export type ActionTargeting =
  | { kind: 'single' }
  /** `withinFeet`: the most the targets may stand from each other. */
  | { kind: 'multi'; count: number; perSlot?: number; distinct: boolean; withinFeet?: number }
  | { kind: 'area'; area: AreaSpec; origin: 'self' | 'point'; rangeFeet?: number };

/** The most targets a monster save action with no area is given ("each creature"). */
const MANY_TARGETS_CAP = 20;

/** What the client may see of one thing a token can do (no AC, no HP). */
export interface ActionOption {
  id: ActionId;
  name: string;
  group: 'attack' | 'spell' | 'npc' | 'common' | 'feature' | 'items';
  resolution: 'attack' | 'heal' | 'cast' | 'post' | 'save' | 'feature' | 'item';
  /** Absent: the P5a single target (or none). */
  targeting?: ActionTargeting;
  recharge?: { min: number; spent: boolean };
  saveAbility?: Ability;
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
  reach?: { kind: 'self' | 'touch' } | { kind: 'feet'; normal: number; long?: number };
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
  /** Weapon attacks that fire ammunition: the gear slug it fires and its name in lower case; only the list sends it, the spec keeps it too. */
  ammunition?: { slug: string; label: string };
  /** Class features: the uses left in the pool the feature spends. */
  uses?: { left: number; max: number };
  /** Class feature that heals an amount the player chooses (Lay on Hands): the bar asks for it. */
  chosenAmount?: true;
  /** Class feature states: running now. A spell in force: what the option ends. */
  active?: true;
  /** The attack of a spell already cast, made again for no slot at the level it was cast at. */
  again?: { slotLevel: number };
  /** Attacks: the features that can add to the hit (Sneak Attack, Divine Smite), and the marking spell held (Hex). */
  riders?: FeatureRider[];
  /** Attacks: the limited effects of the actor's items that can be chosen for it, spent ones included. */
  itemOptions?: ItemOption[];
  /** Item uses: what the use does, all at once; one with no uses left does not happen. A spell an item grants: the effect that grants it. */
  effects?: { key: string; effect: ItemEffect; usesLeft: number | null }[];
  /** Item uses and the spells items grant: why it cannot be used now. */
  unavailable?: ItemSpellOption['unavailable'];
  /** Spells an item grants: the inventory entry they are cast from. */
  source?: { itemId: string; itemName: string };
  /** Spells an item grants: the charges one cast takes. */
  chargeCost?: number;
}

/** A limited item effect offered for an attack; `usesLeft` is null when it is once a turn, which nothing counts here. */
export interface ItemOption {
  /** What the request names it by. */
  key: string;
  label: string;
  itemName: string;
  effect: ItemEffect;
  usesLeft: number | null;
}

/** A feature or a held spell that adds to an attack's hit; `slot` when it spends a spell slot. */
export interface FeatureRider {
  featureId: string;
  name: string;
  uses?: { left: number; max: number };
  slot?: true;
}

/** Server-only: everything the resolver needs to roll the action. */
export interface ResolvedActionSpec {
  option: ActionOption;
  attackBonus?: number;
  damage: { dice: string; type?: string }[];
  versatileDamage?: { dice: string; type?: string };
  healing?: { dice: string; addModifier: boolean };
  scaling?: { perSlot?: string; perSlotEvery?: number; cantrip?: boolean };
  /** The first damage part adds the actor's spellcasting modifier, once and never doubled. */
  damageAddsModifier?: true;
  extraText?: string;
  description?: string;
  save?: SaveEffect;
  /** A save the hit of an attack forces on its target. */
  onHitSave?: SaveEffect;
  rays?: { count: number; perSlot?: number; cantripLevels?: boolean };
  autoHit?: boolean;
  selfHeal?: 'half-damage';
  /** Spells: what it adds to the caster's weapon hits while the caster concentrates on it (concentrationDamage.ts). */
  weaponHit?: WeaponHit;
  /** It attacks or tests someone else: the actor is no target of it (a spell of range "Pessoal"). */
  othersOnly?: true;
  /** An attack whose source lists no damage: it is rolled to hit and deals none. Absent when a listed damage cannot be read. */
  noDamage?: true;
  /** Where the action comes from: Magic Resistance helps against spells only. */
  source: 'spell' | 'monster' | 'weapon' | 'feature' | 'item';
  /** Weapon attacks: the weapon has finesse, so it may use STR or DEX. */
  finesse?: true;
  /** Weapon attacks from an item in hand: how it is held, which decides a versatile weapon's damage. */
  grip?: 'one' | 'two';
  /** Weapon attacks: what the weapon fires (the gear slug, and its plural name in lower case). */
  ammunition?: { slug: string; label: string };
  /** What the attack roll is to the item effects; absent when there is none (a dart that never misses) or for a monster. */
  attack?: AttackFacts;
  /** The sheet's attack row it takes numbers from, and the place of its two-handed line in `additionalDamage`. */
  row?: number;
  versatileLine?: number;
  /** Class feature options: the feature the button resolves. */
  feature?: ActorFeature;
  /** Item uses: the item and what of it is used. */
  use?: ItemUseOption;
  /** Spells an item grants: what the cast takes of the item, and what its numbers were read from (nothing for a fixed one). */
  granted?: { option: ItemSpellOption; attack: NumberOrigin; dc: NumberOrigin };
  /** A spell that goes on once cast, and for how long (activeSpells.ts). */
  lasts?: ActiveSpell['lasts'];
  /** What the spell gives its targets while it is held (spellBoons.ts). */
  boon?: SpellBoon;
  /** The attack of a spell in force, made again: which cast, and its slot's level. */
  castAgain?: { id: string; slotLevel: number };
  /** The option ends this spell in force, by the id of its cast. */
  endsSpell?: string;
  /** The spell from an item the character concentrates on, here for what it adds to weapon hits: neither listed nor cast. */
  heldOnly?: true;
}

/** The field of the sheet a number was read from, and what items added to it that no field of the sheet has. */
export interface NumberOrigin {
  field?: string;
  worn?: EffectChange;
}

/** The parts of a compendium spell entry the catalogue reads. */
export interface CompendiumSpell {
  slug: string;
  name: string;
  /** The entry's text, posted on the card of a spell with nothing to roll. */
  text?: string;
  data: {
    level: number;
    school?: string;
    range: string;
    castingTime?: string;
    duration?: string;
    concentration: boolean;
    higherLevels?: string;
    mechanics?: {
      attack?: 'melee' | 'ranged';
      damage?: { dice: string; type: string }[];
      damageAddsModifier?: boolean;
      save?: Ability;
      healing?: string;
      healingAddsModifier?: boolean;
      halfOnSave?: boolean;
      fullOnSave?: boolean;
      targets?: number;
      targetsPerSlot?: number;
      targetsWithinFeet?: number;
      rays?: { count: number; perSlot?: number; cantripLevels?: boolean };
      autoHit?: boolean;
      selfHeal?: 'half-damage';
      weaponHit?: WeaponHit;
      area?: { shape: string; size: string; width?: string };
      castOnly?: string;
      icon?: string;
      scaling?: { perSlot?: string; perSlotEvery?: number; cantrip?: boolean };
    };
  };
}

/** The parts of a compendium weapon entry the catalogue reads (ranges in metres). */
export interface CompendiumWeapon {
  slug: string;
  name: string;
  data: {
    range: 'melee' | 'ranged';
    properties?: string[];
    normalRange?: number;
    longRange?: number;
    damage?: { dice: string; type: string };
    /** The gear slug of the ammunition the weapon fires. */
    ammunition?: string;
  };
}

/** "Flechas (20)" -> "flechas"; with no gear entry, the slug's words without a trailing number. */
function ammunitionLabel(name: string | undefined, slug: string): string {
  const source = name ?? slug.replace(/-\d+$/, '').replace(/-/g, ' ');
  return source.replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase();
}

type Reach = NonNullable<ActionOption['reach']>;
type Damage = { dice: string; type?: string };

const VERSATILE_LABEL = 'Duas mãos';

/** The dice with a unicode minus made plain, or null when they would not roll. */
function cleanDice(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const dice = raw.replace(/[\u2212\u2013]/g, '-').trim();
  if (!dice) return null;
  try {
    parseDiceExpression(dice);
  } catch {
    return null;
  }
  return dice;
}

/** Nothing written as damage, or the "0d0" a weapon that deals none has in the books, with a modifier or not. */
const noDamageWritten = (dice: unknown): boolean => typeof dice !== 'string' || /^\s*($|0+d)/i.test(dice);

function damageOf(dice: unknown, type: unknown): Damage | null {
  const d = noDamageWritten(dice) ? null : cleanDice(dice);
  if (!d) return null;
  return { dice: d, type: typeof type === 'string' && type.trim() ? type.trim() : undefined };
}

export function spellcastingModifier(sheet: FifthEditionCharacterData): number {
  return spellcastingAbilityModifier(sheet);
}

export function characterLevel(sheet: FifthEditionCharacterData): number {
  return typeof sheet?.level === 'number' && sheet.level >= 1 ? sheet.level : 1;
}

/** The constant part of a damage roll beyond its dice ('1d10+3' is 3, '1d10' is 0, unreadable is 0). */
function flatModifier(raw: unknown): number {
  const dice = cleanDice(raw);
  if (!dice) return 0;
  let total = 0;
  for (const m of dice.replace(/\s+/g, '').matchAll(/([+-]?)(\d*d\d+|\d+)/gi)) {
    if (m[2].toLowerCase().includes('d')) continue;
    total += (m[1] === '-' ? -1 : 1) * parseInt(m[2], 10);
  }
  return total;
}

/** Lowercase, accents off, for matching the book's pt-BR words. */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** The cost in the turn of a spell, from its casting time ("1 ação", "1 ação bônus", "1 reação, que…"); a minute or more is no combat action. */
export function costFromCastingTime(text: string): { cost: ActionCost; combatUnavailable?: true } {
  const t = plain(text ?? '');
  if (/^1 acao bonus/.test(t)) return { cost: 'bonus' };
  if (/^1 reacao/.test(t)) return { cost: 'reaction' };
  if (/(^|\s)(minutos?|horas?)(\s|$)/.test(t)) return { cost: 'action', combatUnavailable: true };
  return { cost: 'action' };
}

const COMMON: { id: string; name: string }[] = [
  { id: 'common:dash', name: 'Disparada' },
  { id: 'common:disengage', name: 'Desengajar' },
  { id: 'common:dodge', name: 'Esquivar' },
  { id: 'common:help', name: 'Ajudar' },
  { id: 'common:hide', name: 'Esconder' },
];

/** The actions anyone can take, posted as a card. */
function commonActions(): ResolvedActionSpec[] {
  return COMMON.map(({ id, name }) => ({ option: { id, name, group: 'common', resolution: 'post', cost: 'action' }, damage: [], source: 'weapon' }));
}

/** The common actions a feature lets be taken as a bonus action. */
export type BonusCommon = 'dash' | 'disengage' | 'hide';

/**
 * Common actions taken as a bonus action (Cunning Action): `common:<x>:bonus`,
 * posted like the common action they copy, in the order of the common list.
 */
export function commonBonusActions(kinds: BonusCommon[]): ResolvedActionSpec[] {
  const wanted = new Set(kinds.map((k) => `common:${k}`));
  return COMMON.filter(({ id }) => wanted.has(id)).map(({ id, name }) => ({
    option: { id: `${id}:bonus`, name: `${name} (bônus)`, group: 'common', resolution: 'post', cost: 'bonus' },
    damage: [],
    source: 'weapon',
  }));
}

const key = (ref: { bookId: string; slug: string }) => `${ref.bookId}/${ref.slug}`;

/** What the card of a cast tells the table to do itself: tick the mark on the attack, or roll dice nothing here rolls. */
function tableRolls(name: string, mech: CompendiumSpell['data']['mechanics']): string[] {
  if (mech?.weaponHit?.spellAttacks) {
    return [`Ao atacar a criatura marcada, com arma ou magia, marque ${name} para somar ${mech.weaponHit.dice}. Com raios em mais de um alvo, escolha primeiro a criatura marcada.`];
  }
  if (mech?.weaponHit) return mech.weaponHit.marked ? [`Ao atacar com arma a criatura marcada, marque ${name} para somar ${mech.weaponHit.dice}.`] : [];
  const dice = mech?.castOnly ? [] : (mech?.damage ?? []).map((d) => [d.dice, d.type].filter(Boolean).join(' '));
  return dice.length > 0 ? [`O dano desta magia (${dice.join(', ')}) não entra sozinho: role à parte.`] : [];
}

function spellSpec(
  id: string,
  sheetName: string,
  sheetLevel: number | undefined,
  sheetConcentration: boolean | undefined,
  entry: CompendiumSpell | undefined,
  attackBonus: number,
  sheet: FifthEditionCharacterData,
): ResolvedActionSpec {
  const mech = entry?.data.mechanics;
  const damage = (mech?.damage ?? []).map((d) => damageOf(d.dice, d.type)).filter((d): d is Damage => d !== null);
  let resolution: ActionOption['resolution'] = 'cast';
  if (mech && !mech.castOnly) {
    if (mech.save) resolution = 'save';
    else if (mech.attack || (mech.autoHit && damage.length > 0)) resolution = 'attack';
    else if (mech.healing) resolution = 'heal';
  }
  const option: ActionOption = {
    id,
    name: entry?.name ?? sheetName,
    group: 'spell',
    resolution,
    cost: 'action',
    spellLevel: entry?.data.level ?? sheetLevel ?? 0,
    concentration: entry?.data.concentration ?? sheetConcentration ?? false,
  };
  const damageType = mech?.damage?.[0]?.type;
  if (damageType) option.damageType = damageType;
  if (entry?.data.school) option.school = entry.data.school;
  if (mech?.icon) option.icon = mech.icon;
  if (entry?.data.castingTime) {
    option.castingTime = entry.data.castingTime;
    Object.assign(option, costFromCastingTime(entry.data.castingTime));
  }
  const reach = entry ? parseRangeText(entry.data.range) : null;
  if (reach) option.reach = reach;
  const spec: ResolvedActionSpec = { option, damage, source: 'spell' };
  if (resolution === 'attack' && mech?.attack) {
    spec.attackBonus = attackBonus;
    if (!mech.autoHit) spec.attack = { kind: mech.attack, spell: true };
  }
  if (resolution === 'attack' && (mech?.damage ?? []).length === 0) spec.noDamage = true;
  if (resolution === 'attack' && mech?.autoHit) spec.autoHit = true;
  const heal = cleanDice(mech?.healing);
  if (resolution === 'heal' && heal) spec.healing = { dice: heal, addModifier: mech?.healingAddsModifier === true };
  if (mech?.scaling) spec.scaling = mech.scaling;
  if (mech?.damageAddsModifier) spec.damageAddsModifier = true;
  if (mech?.selfHeal) spec.selfHeal = mech.selfHeal;
  if (resolution === 'save' && mech?.save) {
    const dc = fifthEditionSpellSaveDC(sheet);
    spec.save = { ability: mech.save, dc, damage: damage.map((d) => ({ dice: d.dice, type: d.type ?? '' })), halfOnSave: mech.halfOnSave === true };
    if (mech.fullOnSave) spec.save.fullOnSave = true;
    option.saveAbility = mech.save;
    option.saveDc = dc;
  }
  if (resolution !== 'cast' && mech) {
    const level = characterLevel(sheet);
    const area = mech.area ? parseAreaText(mech.area) : null;
    if (area) {
      const targeting: ActionTargeting = { kind: 'area', area, origin: reach?.kind === 'self' ? 'self' : 'point' };
      if (reach?.kind === 'feet') targeting.rangeFeet = reach.normal;
      // An area cast by touch is placed at a point beside the caster.
      else if (reach?.kind === 'touch') targeting.rangeFeet = 5;
      option.targeting = targeting;
    } else if (mech.rays) {
      spec.rays = mech.rays;
      const count = mech.rays.cantripLevels ? cantripTier(level) : mech.rays.count;
      option.targeting = { kind: 'multi', count, ...(mech.rays.perSlot ? { perSlot: mech.rays.perSlot } : {}), distinct: false };
    } else if ((mech.targets ?? 1) > 1 || mech.targetsPerSlot) {
      const withinFeet = mech.targetsWithinFeet ?? targetsWithinFeet(`${entry!.text ?? ''}\n${entry!.data.higherLevels ?? ''}`);
      option.targeting = {
        kind: 'multi', count: mech.targets ?? 1, ...(mech.targetsPerSlot ? { perSlot: mech.targetsPerSlot } : {}), distinct: true,
        ...(withinFeet !== undefined ? { withinFeet } : {}),
      };
    } else if (resolution === 'save') {
      option.targeting = { kind: 'single' };
    }
    // "Pessoal" on a spell that attacks or tests a creature says where it comes
    // from, not whom it reaches: someone else, within the distance the range
    // line or the text gives, else 5 feet for a melee attack and no limit known for the rest.
    // (A draining touch keeps its reach, which the resolver and the map read as touch.)
    if (reach?.kind === 'self' && !area && (resolution === 'attack' || resolution === 'save')) {
      if (!mech.selfHeal) {
        const feet = selfRangeFeet(entry!.data.range) ?? textRangeFeet(entry!.text ?? '') ?? (mech.attack === 'melee' && resolution === 'attack' ? 5 : undefined);
        if (feet === undefined) delete option.reach;
        else option.reach = { kind: 'feet', normal: feet };
      }
      spec.othersOnly = true;
    }
  }
  if (entry && resolution === 'attack' && !spec.rays && !spec.autoHit && attackGoesOn(entry.data)) spec.lasts = 'fight';
  if (mech?.weaponHit) spec.weaponHit = mech.weaponHit;
  const boon = resolution === 'cast' && option.group === 'spell' ? spellBoon(entry?.slug) : undefined;
  if (boon) {
    spec.boon = boon;
    if (boon.targets) option.targeting = { kind: 'multi', ...boon.targets, distinct: true };
    else if (reach?.kind !== 'self') option.targeting = { kind: 'single' };
  }
  // Nothing to roll: the card posts what the spell does.
  if (resolution === 'cast' && entry?.text) spec.description = [entry.text, ...tableRolls(option.name, mech)].join('\n');
  return spec;
}

/** The name of an unarmed strike's row, which no item or book entry marks: "Ataque Desarmado", "Unarmed Strikes", "Golpe Desarmado (monge)". The item editor tells it to the GM. */
const UNARMED = /^(((ataque|golpe)s? )?desarmados?|unarmed( (attack|strike)s?)?)(\s*(\([^()]*\)|\[[^[\]]*\]))?$/;

/**
 * What a character's sheet says it can do: each attack (index order kept, so
 * `attack:<i>` is `sheet.attacks[i]`), and each cantrip and spell it lists.
 * `spells` and `weapons` are keyed `bookId/slug`.
 */
export function characterActions(
  sheet: FifthEditionCharacterData,
  spells: Map<string, CompendiumSpell>,
  weapons: Map<string, CompendiumWeapon>,
  /** Gear names keyed `bookId/slug`, for the ammunition weapons fire. */
  gear: Map<string, string> = new Map(),
  /** The book weapon each library item in the inventory is built on, by inventory id. */
  bases: Map<string, { bookId: string; slug: string }> = new Map(),
): ResolvedActionSpec[] {
  const out: ResolvedActionSpec[] = [];
  const itemSlots = new Map((sheet?.inventory ?? []).map((i) => [i.id, i.slot] as const));
  const spellAttackBonus = fifthEditionSpellAttackBonus(sheet);

  // Spells first, so an attack cantrip that is also in attacks[] is listed once.
  const spellSpecs: ResolvedActionSpec[] = [];
  const seen = new Set<string>();
  const attackNames = new Set((sheet?.attacks ?? []).map((a) => a.name.trim().toLowerCase()));
  const addSpell = (name: string, level: number | undefined, conc: boolean | undefined, ref: { bookId: string; slug: string } | undefined, sheetId: string) => {
    if (!ref) {
      // No book entry: a cast that spends the slot and takes up concentration.
      // One the sheet also lists as an attack row is that row.
      if (attackNames.has(name.trim().toLowerCase())) return;
      spellSpecs.push(spellSpec(`spell:${sheetId}`, name, level, conc, undefined, spellAttackBonus, sheet));
      return;
    }
    const k = key(ref);
    if (seen.has(k)) return;
    seen.add(k);
    spellSpecs.push(spellSpec(`spell:${k}`, name, level, conc, spells.get(k), spellAttackBonus, sheet));
  };
  const sc = sheet?.spellcasting;
  for (const c of sc?.cantripRefs ?? []) addSpell(c.name, 0, false, c.compendiumRef, '');
  // Cantrips are names; those with a book entry are in cantripRefs.
  const cantripsWithRef = new Set((sc?.cantripRefs ?? []).map((c) => c.name));
  (sc?.cantrips ?? []).forEach((name, i) => {
    if (typeof name === 'string' && name.trim() && !cantripsWithRef.has(name)) addSpell(name, 0, false, undefined, `sheet-cantrip:${i}`);
  });
  (sc?.spells ?? []).forEach((s, i) => addSpell(s.name, s.level, s.concentration, s.compendiumRef, `sheet:${i}`));
  const attackSpellRefs = new Set(spellSpecs.filter((s) => s.option.resolution === 'attack').map((s) => s.option.id.slice('spell:'.length)));

  (sheet?.attacks ?? []).forEach((atk, i) => {
    // A row linked to an item is listed while the item is in a hand; a row with no item stays.
    let grip: 'one' | 'two' | undefined;
    if (atk.itemId) {
      const slot = itemSlots.get(atk.itemId);
      if (slot !== 'main' && slot !== 'off' && slot !== 'both') return;
      grip = slot === 'both' ? 'two' : 'one';
    }
    if (atk.compendiumRef && attackSpellRefs.has(key(atk.compendiumRef))) {
      // The spell keeps the book's dice; the sheet row's flat modifier (an invocation, say) is added.
      const flat = flatModifier(atk.damageRoll);
      const spell = spellSpecs.find((s) => s.option.id === `spell:${key(atk.compendiumRef!)}`);
      if (spell) spell.row = i;
      if (flat !== 0 && spell?.damage[0]) spell.damage[0] = { ...spell.damage[0], dice: `${spell.damage[0].dice}${flat > 0 ? '+' : '-'}${Math.abs(flat)}` };
      return;
    }
    const wpn = atk.compendiumRef ? weapons.get(key(atk.compendiumRef)) : undefined;
    const props = new Set([...(atk.properties ?? []), ...(wpn?.data.properties ?? [])].map((p) => p.trim().toLowerCase()));
    // A library weapon's row points at no book: its ammunition is its base's,
    // and so are its ranges while the row still has the range it was given.
    const bookRef = atk.compendiumRef ?? (atk.itemId ? bases.get(atk.itemId) : undefined);
    const built = !atk.compendiumRef && bookRef ? weapons.get(key(bookRef)) : undefined;
    const ranges = wpn ?? (typeof built?.data.normalRange === 'number' && atk.range === metresToFeet(built.data.normalRange) ? built : undefined);
    const thrownWeapon = props.has('arremesso') || props.has('thrown');
    const reachWeapon = props.has('alcance') || props.has('reach');
    const finesse = props.has('acuidade') || props.has('finesse');
    // The sheet's own range (feet), for a weapon the book gives none.
    const sheetRange = typeof atk.range === 'number' && atk.range > 5 && typeof ranges?.data.normalRange !== 'number' ? atk.range : undefined;

    const damage: Damage[] = [];
    const base = damageOf(atk.damageRoll, atk.damageType);
    if (base) damage.push(base);
    let versatile: Damage | undefined;
    let versatileLine: number | undefined;
    for (const [n, extra] of (atk.additionalDamage ?? []).entries()) {
      const d = damageOf(extra.damageRoll, extra.damageType);
      if (!d) continue;
      if ((extra.label ?? '').trim() === VERSATILE_LABEL) [versatile, versatileLine] = [d, n];
      else damage.push(d);
    }

    let reach: Reach;
    if (ranges?.data.range === 'ranged' && typeof ranges.data.normalRange === 'number') {
      reach = { kind: 'feet', normal: metresToFeet(ranges.data.normalRange) };
      if (typeof ranges.data.longRange === 'number') reach.long = metresToFeet(ranges.data.longRange);
    } else if (sheetRange !== undefined && !thrownWeapon) {
      reach = { kind: 'feet', normal: sheetRange };
    } else {
      reach = { kind: 'feet', normal: reachWeapon ? 10 : 5 };
    }

    const option: ActionOption = { id: `attack:${i}`, name: atk.name, group: 'attack', resolution: 'attack', reach, cost: 'attack' };
    if (ranges ? ranges.data.range !== 'ranged' : sheetRange === undefined || thrownWeapon) option.meleeWeapon = true;
    // An item in hand is held one way or the other: no grip to choose.
    if (versatile && !grip) option.grips = ['one', 'two'];
    const spec: ResolvedActionSpec = { option, attackBonus: atk.attackBonus, damage, source: 'weapon', row: i };
    // A spell written down as an attack is a spell to the item effects, as it is to the effective sheet.
    const isSpell = isSpellRow(atk, sc);
    const facts = (kind: AttackFacts['kind'], form: NonNullable<AttackFacts['form']>): AttackFacts =>
      ({ ...(atk.itemId ? { itemId: atk.itemId } : {}), kind, spell: isSpell, ...(form.length > 0 && !isSpell ? { form } : {}) });
    if (option.meleeWeapon) spec.attack = facts('melee', !atk.itemId && UNARMED.test(plain(atk.name)) ? ['unarmed'] : []);
    else spec.attack = facts('ranged', ['ranged', ...(thrownWeapon ? (['thrown'] as const) : [])]);
    if (versatile) Object.assign(spec, { versatileDamage: versatile, versatileLine });
    // A net: nothing written as damage, on the row or beside it.
    const written = [atk.damageRoll, ...(atk.additionalDamage ?? []).map((d) => d.damageRoll)];
    if (written.every(noDamageWritten)) spec.noDamage = true;
    if (grip) spec.grip = grip;
    const fires = (wpn ?? built)?.data.ammunition;
    if (bookRef && typeof fires === 'string' && fires) {
      spec.ammunition = { slug: fires, label: ammunitionLabel(gear.get(`${bookRef.bookId}/${fires}`), fires) };
    }
    if (finesse) spec.finesse = true;
    out.push(spec);

    let thrown: Reach | undefined;
    if (thrownWeapon && typeof ranges?.data.normalRange === 'number' && ranges.data.range === 'melee') {
      thrown = { kind: 'feet', normal: metresToFeet(ranges.data.normalRange) };
      if (typeof ranges.data.longRange === 'number') thrown.long = metresToFeet(ranges.data.longRange);
    } else if (thrownWeapon && sheetRange !== undefined && ranges?.data.range !== 'ranged') {
      thrown = { kind: 'feet', normal: sheetRange };
    }
    if (thrown) {
      out.push({
        option: { id: `attack:${i}:thrown`, name: `${atk.name} (arremesso)`, group: 'attack', resolution: 'attack', reach: thrown, cost: 'attack' },
        attackBonus: atk.attackBonus,
        damage,
        source: 'weapon',
        row: i,
        attack: facts('ranged', ['thrown']),
        ...(finesse ? { finesse: true as const } : {}),
        ...(spec.noDamage ? { noDamage: true as const } : {}),
      });
    }
  });

  return [...out, ...spellSpecs, ...commonActions()];
}

/**
 * The number a granted spell uses: the item's own, or the wearer's. One with no
 * casting ability uses Charisma, and `worn` is what its items add to it.
 */
function grantedNumber(
  fixed: number | 'wearer' | undefined,
  sheet: FifthEditionCharacterData,
  own: { value: number; field: string },
  base: number,
  worn: { amount: number; sources: EffectChange['sources'] },
): { value: number; origin: NumberOrigin } {
  if (typeof fixed === 'number') return { value: fixed, origin: {} };
  if (spellcastingAbilityKey(sheet.spellcasting?.ability)) return { value: own.value, origin: { field: own.field } };
  const from = base + sheetProficiencyBonus(sheet) + sheetAbilityModifier(sheet, 'charisma');
  const value = from + worn.amount;
  return { value, origin: { field: 'stats.charisma.modifier', ...(worn.amount !== 0 ? { worn: { field: own.field, from, to: value, sources: worn.sources } } : {}) } };
}

/**
 * The option of casting a spell an item grants, at the spell's own level and
 * with no slot; its id is made of the inventory entry and the effect. An effect
 * of use gives what it costs in the turn, any other the spell's casting time.
 * `self` is the wearer, for the conditions of the effect, and `active` the
 * effects in force on `sheet`, which already has what they change.
 */
export function itemSpellAction(from: ItemSpellOption, entry: CompendiumSpell, sheet: FifthEditionCharacterData, self: CreatureFacts, active: ActiveEffect[]): ResolvedActionSpec {
  const { entryId, itemName, grant } = from;
  const { source, effect, usesLeft } = from.effect;
  const worn = wornSpellBonuses(active, self);
  const attack = grantedNumber(grant.attackBonus, sheet, { value: fifthEditionSpellAttackBonus(sheet), field: 'spellcasting.spellAttackBonus' }, 0, worn.attack);
  const dc = grantedNumber(grant.dc, sheet, { value: fifthEditionSpellSaveDC(sheet), field: 'spellcasting.spellSaveDC' }, SPELL_SAVE_DC_BASE, worn.dc);
  const spec = spellSpec(`item-spell:${entryId}:${effect.id}`, grant.spell.name, undefined, undefined, entry, attack.value, sheet);
  const { option } = spec;
  // Cast from an item it is left to the table: who holds it then, and until when, is the item's to say.
  if (spec.boon) {
    delete spec.boon;
    delete option.targeting;
  }
  Object.assign(option, {
    group: 'items',
    source: { itemId: entryId, itemName },
    chargeCost: effect.limit.kind === 'charges' ? from.spends : 0,
    effects: [{ key: effectKey(source), effect, usesLeft }],
  } satisfies Partial<ActionOption>);
  if (spec.save) option.saveDc = spec.save.dc = dc.value;
  if (effect.when.on === 'use') {
    option.cost = effect.when.cost;
    delete option.castingTime;
    delete option.combatUnavailable;
  }
  const within = Math.min(...effect.if.flatMap((c) => (c.is === 'targetWithin' ? [c.feet] : [])));
  if (Number.isFinite(within)) reachWithin(option, within);
  const damageTypes = spec.damage.flatMap((d) => (d.type ? [d.type] : []));
  const unavailable = from.unavailable ?? (mayCast(from.effect, self, damageTypes) ? undefined : 'conditions');
  if (unavailable) option.unavailable = unavailable;
  spec.granted = { option: from, attack: attack.origin, dc: dc.origin };
  return spec;
}

/** Brings an option's reach down to `feet`. */
function reachWithin(option: ActionOption, feet: number): void {
  const { targeting, reach, resolution } = option;
  if (targeting?.kind === 'area') {
    if (targeting.origin === 'point') targeting.rangeFeet = Math.min(targeting.rangeFeet ?? feet, feet);
  } else if (resolution !== 'cast' && (!reach || reach.kind === 'feet')) {
    option.reach = { kind: 'feet', normal: Math.min(reach?.normal ?? feet, feet) };
  }
}

/** The spell held from an item that is not on the sheet, for concentrationDamage.ts; its id is that of a spell of the sheet. */
export function heldSpellAction(ref: { bookId: string; slug: string }, entry: CompendiumSpell, sheet: FifthEditionCharacterData): ResolvedActionSpec {
  return { ...spellSpec(`spell:${key(ref)}`, entry.name, undefined, undefined, entry, 0, sheet), heldOnly: true };
}

/** What the action is called on a card: a spell an item grants says which item. */
export const cardName = ({ option }: ResolvedActionSpec): string => (option.source ? `${option.name} (${option.source.itemName})` : option.name);

/** The option of using an item; its id is made of the inventory entry and the cost. */
export function itemUseAction(use: ItemUseOption): ResolvedActionSpec {
  const option: ActionOption = {
    id: `item-use:${use.entryId}:${use.cost}`,
    name: use.itemName,
    group: 'items',
    resolution: 'item',
    cost: use.cost,
    effects: use.effects.map(({ source, effect, usesLeft }) => ({ key: effectKey(source), effect, usesLeft })),
  };
  if (use.targeting === 'creature') option.reach = { kind: 'feet', normal: use.rangeFeet as number };
  else if (use.targeting !== 'none') option.reach = { kind: use.targeting };
  if (use.unavailable) option.unavailable = use.unavailable;
  return { option, damage: [], source: 'item', use };
}

const NPC_LISTS = ['actions', 'bonusActions', 'reactions'] as const;

/** A stat block action named as the monster's Multiattack. */
const MULTIATTACK = /multiata|ataques\s+m[uú]ltiplos|multiattack/i;

/** A weapon that shoots: never made at reach, though one of the book's bows lists a reach beside its range. */
const SHOOTS = /(^|\s)(arco|besta)(\s|$)/i;

/**
 * What an NPC's stat block says it can do: its actions, bonus actions and
 * reactions. `rechargeSpent` lists the option ids whose recharge is spent on
 * the token (ids are by position in the list, so they stay put for a given
 * stat block).
 */
export function npcActions(statBlock: NpcStatBlockInput, rechargeSpent: readonly string[] = []): ResolvedActionSpec[] {
  const out: ResolvedActionSpec[] = [];
  const post = (id: string, name: string, description: string | undefined, cost: ActionCost): void => {
    const option: ActionOption = { id, name, group: 'npc', resolution: 'post', cost };
    if (cost === 'action' && MULTIATTACK.test(name)) option.startsAttackAction = true;
    out.push({ option, damage: [], description, source: 'monster' });
  };
  for (const list of NPC_LISTS) {
    const listCost: ActionCost = list === 'actions' ? 'action' : list === 'bonusActions' ? 'bonus' : 'reaction';
    (statBlock?.[list] ?? []).forEach((entry, i) => {
      const id = `npc:${list}:${i}`;
      const parsed = parseMonsterAction(entry.description ?? '');
      if (!parsed) {
        const saveAction = parseMonsterSaveAction(entry.name, entry.description ?? '');
        if (!saveAction) {
          post(id, entry.name, entry.description, listCost);
          return;
        }
        const damage = saveAction.save.damage.map((d) => damageOf(d.dice, d.type)).filter((d): d is Damage => d !== null);
        let targeting: ActionTargeting;
        if (saveAction.area) {
          // A sphere, cylinder or cube "a até N metros" is placed at a point in
          // range; a cone or line, and a shape with no range, leave the monster.
          const atPoint = saveAction.rangeFeet !== undefined && saveAction.area.shape !== 'cone' && saveAction.area.shape !== 'line';
          targeting = { kind: 'area', area: saveAction.area, origin: atPoint ? 'point' : 'self' };
          if (saveAction.rangeFeet !== undefined) targeting.rangeFeet = saveAction.rangeFeet;
        } else if (saveAction.targets === 'many') {
          targeting = { kind: 'multi', count: MANY_TARGETS_CAP, distinct: true };
        } else {
          targeting = { kind: 'single' };
        }
        const summary = [`CD ${saveAction.save.dc} ${ABILITY_SHORT[saveAction.save.ability]}`, ...damage.map((d) => (d.type ? `${d.dice} ${d.type}` : d.dice))].join(', ');
        const option: ActionOption = { id, name: entry.name, group: 'npc', resolution: 'save', saveAbility: saveAction.save.ability, targeting, summary, cost: listCost };
        if (saveAction.recharge) option.recharge = { min: saveAction.recharge.min, spent: rechargeSpent.includes(id) };
        const spec: ResolvedActionSpec = { option, damage, save: saveAction.save, description: entry.description, source: 'monster' };
        if (saveAction.save.extraText) spec.extraText = saveAction.save.extraText;
        out.push(spec);
        return;
      }
      const damage = parsed.damage.map((d) => damageOf(d.dice, d.type)).filter((d): d is Damage => d !== null);
      if (damage.length === 0) {
        // An attack with no damage to roll (a net): its text is posted.
        post(id, entry.name, entry.description, listCost);
        return;
      }
      const bothWays = parsed.reachFeet !== undefined && parsed.normalFeet !== undefined && !SHOOTS.test(entry.name);
      const melee = parsed.kind === 'melee' || bothWays;
      const ranged: Reach = { kind: 'feet', normal: parsed.normalFeet ?? parsed.reachFeet ?? 5 };
      if (parsed.longFeet !== undefined) ranged.long = parsed.longFeet;
      const reach: Reach = melee ? { kind: 'feet', normal: parsed.reachFeet ?? parsed.normalFeet ?? 5 } : ranged;
      const bonus = parsed.bonus >= 0 ? `+${parsed.bonus}` : `${parsed.bonus}`;
      const summary = [bonus, ...damage.map((d) => (d.type ? `${d.dice} ${d.type}` : d.dice))].join(', ');
      const spec: ResolvedActionSpec = {
        option: { id, name: entry.name, group: 'npc', resolution: 'attack', reach, summary, cost: list === 'actions' ? 'attack' : listCost },
        attackBonus: parsed.bonus,
        damage,
        description: entry.description,
        source: 'monster',
      };
      // A melee attack can be the monster's opportunity attack off turn.
      if (melee) spec.option.meleeWeapon = true;
      if (parsed.extraText) spec.extraText = parsed.extraText;
      if (parsed.onHitSave) spec.onHitSave = parsed.onHitSave;
      out.push(spec);
      // A javelin is thrown too, as a character's is.
      if (bothWays) {
        const { meleeWeapon: _melee, ...option } = spec.option;
        out.push({ ...spec, option: { ...option, id: `${id}:thrown`, name: `${entry.name} (arremesso)`, reach: ranged } });
      }
    });
  }
  return [...out, ...commonActions()];
}
