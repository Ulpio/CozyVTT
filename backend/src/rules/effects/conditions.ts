/**
 * Whether an effect's "if" list and attack scope fit the moment.
 *
 * Effects store English keys (`fire`, `poisoned`, `undead`), while sheets,
 * tokens, stat blocks and the books mostly carry pt-BR words, so words are
 * compared through the tables below. A word in neither language is compared as
 * written, without case or accents.
 */

import type { AttackScope, EffectCondition, EffectTrigger, ItemEffect } from '../../utils/itemEffects';
import type { CreatureFacts, EffectSource, MomentContext } from './types';

const CONDITION_WORDS: Record<string, string[]> = {
  blinded: ['cego'],
  charmed: ['enfeiticado'],
  deafened: ['surdo'],
  exhaustion: ['exhausted', 'exausto', 'exaustao'],
  frightened: ['amedrontado'],
  grappled: ['agarrado'],
  incapacitated: ['incapacitado'],
  invisible: ['invisivel'],
  paralyzed: ['paralisado'],
  petrified: ['petrificado'],
  poisoned: ['envenenado'],
  prone: ['caido'],
  restrained: ['impedido', 'contido'],
  stunned: ['atordoado'],
  unconscious: ['inconsciente'],
};

const DAMAGE_WORDS: Record<string, string[]> = {
  acid: ['acido'],
  bludgeoning: ['concussao', 'contundente'],
  cold: ['frio'],
  fire: ['fogo'],
  force: ['energia'],
  lightning: ['eletrico'],
  necrotic: ['necrotico'],
  piercing: ['perfurante'],
  poison: ['veneno'],
  psychic: ['psiquico'],
  radiant: ['radiante'],
  slashing: ['cortante'],
  thunder: ['trovejante'],
};

const CREATURE_WORDS: Record<string, string[]> = {
  aberration: ['aberracao', 'aberracoes'],
  beast: ['besta', 'fera'],
  celestial: ['celestiais'],
  construct: ['constructo', 'construto'],
  dragon: ['dragao', 'dragoes'],
  elemental: ['elementais'],
  fey: ['fada'],
  fiend: ['corruptor', 'corruptores', 'infero'],
  giant: ['gigante'],
  humanoid: ['humanoide'],
  monstrosity: ['monstruosidade', 'monstrosities'],
  ooze: ['limo', 'gosma'],
  plant: ['planta'],
  undead: ['morto-vivo', 'mortos-vivos'],
};

const SCHOOL_WORDS: Record<string, string[]> = {
  abjuration: ['abjuracao'],
  conjuration: ['conjuracao'],
  divination: ['adivinhacao'],
  enchantment: ['encantamento'],
  evocation: ['evocacao'],
  illusion: ['ilusao'],
  necromancy: ['necromancia'],
  transmutation: ['transmutacao'],
};

/** A word without case, accents or spaces around it, for comparing. */
export function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Every word of a table, and its key, to the key. */
function index(words: Record<string, string[]>): Map<string, string> {
  return new Map(Object.entries(words).flatMap(([key, others]) => [key, ...others].map((word) => [word, key] as const)));
}

const CONDITIONS = index(CONDITION_WORDS);
const DAMAGE_TYPES = index(DAMAGE_WORDS);
const CREATURE_TYPES = index(CREATURE_WORDS);
const SCHOOLS = index(SCHOOL_WORDS);

function conditionKey(name: string): string {
  const word = plain(name);
  // A condition written in the feminine ("envenenada").
  return CONDITIONS.get(word) ?? CONDITIONS.get(word.replace(/a$/, 'o')) ?? word;
}

/** A condition as tokens carry it: in English, by the token editor's list ('Poisoned', 'Exhausted'). One of no known kind stays as written. */
export function conditionLabel(name: string): string {
  const key = conditionKey(name);
  if (!(key in CONDITION_WORDS)) return name;
  return key === 'exhaustion' ? 'Exhausted' : key[0].toUpperCase() + key.slice(1);
}

export function sameCondition(a: string, b: string): boolean {
  return conditionKey(a) === conditionKey(b);
}

export function sameDamageType(a: string, b: string): boolean {
  const key = (type: string) => DAMAGE_TYPES.get(plain(type)) ?? plain(type);
  return key(a) === key(b);
}

/** The damage types as a card writes them: in pt-BR, like the sheets and the books. */
const DAMAGE_LABELS: Record<string, string> = {
  acid: 'ácido', bludgeoning: 'contundente', cold: 'frio', fire: 'fogo', force: 'energia', lightning: 'elétrico', necrotic: 'necrótico',
  piercing: 'perfurante', poison: 'veneno', psychic: 'psíquico', radiant: 'radiante', slashing: 'cortante', thunder: 'trovejante',
};

/** A damage type for a card; one of no known type stays as written. */
export function damageTypeLabel(type: string): string {
  return DAMAGE_LABELS[DAMAGE_TYPES.get(plain(type)) ?? ''] ?? type;
}

function sameSchool(a: string, b: string): boolean {
  const key = (school: string) => SCHOOLS.get(plain(school)) ?? plain(school);
  return key(a) === key(b);
}

function creatureKey(word: string): string {
  return CREATURE_TYPES.get(word) ?? CREATURE_TYPES.get(word.replace(/s$/, '')) ?? word;
}

/** Whether a stat block's type line ("Enxame Médio de bestas Miúdas", "Humanoide Médio (elfo)") is of a type; the tags in brackets are not types. */
function isCreatureType(line: string, wanted: string): boolean {
  const type = plain(line.replace(/\([^)]*\)/g, ' '));
  const key = creatureKey(plain(wanted));
  return creatureKey(type) === key || type.split(/[\s,]+/).some((word) => creatureKey(word) === key);
}

const has = (creature: CreatureFacts | undefined, condition: string): boolean =>
  creature?.conditions.some((c) => sameCondition(c, condition)) ?? false;

function conditionHolds(condition: EffectCondition, ctx: MomentContext): boolean {
  switch (condition.is) {
    case 'targetConcentrating':
      return ctx.target?.concentrating === true;
    case 'selfConcentrating':
      return ctx.self.concentrating;
    case 'targetHasCondition':
      return has(ctx.target, condition.condition);
    case 'selfHasCondition':
      return has(ctx.self, condition.condition);
    case 'targetCreatureType':
      return ctx.target?.creatureType !== undefined && isCreatureType(ctx.target.creatureType, condition.creatureType);
    case 'selfHp': {
      const hp = ctx.self.hp;
      if (!hp) return false;
      if (condition.band === 'full') return hp.current >= hp.max;
      return condition.band === 'zero' ? hp.current <= 0 : hp.current < hp.max / 2;
    }
    case 'rollMode':
      return ctx.rollMode === condition.mode;
    case 'targetWithin':
      return ctx.distanceFeet !== undefined && ctx.distanceFeet <= condition.feet;
    case 'damageType':
      return [...(ctx.damageTypes ?? []), ...(ctx.spell?.damageTypes ?? [])].some((type) => sameDamageType(type, condition.damageType));
  }
}

/** Every condition of the list has to hold; what the moment does not know is false. */
export function conditionsHold(list: EffectCondition[], ctx: MomentContext): boolean {
  return list.every((condition) => conditionHolds(condition, ctx));
}

/** Whether an attack is one the scope speaks of; "melee" and "ranged" take spell attacks too, as the rules do, and "rangedWeapon", "thrown" and "unarmed" none. */
export function scopeMatches(scope: AttackScope, source: EffectSource, attack: MomentContext['attack']): boolean {
  if (!attack) return false;
  switch (scope) {
    case 'thisWeapon':
      return attack.itemId === source.itemId;
    case 'anyWeapon':
      return !attack.spell;
    case 'melee':
    case 'ranged':
      return attack.kind === scope;
    case 'rangedWeapon':
      return !attack.spell && (attack.form?.includes('ranged') ?? false);
    case 'thrown':
    case 'unarmed':
      return !attack.spell && (attack.form?.includes(scope) ?? false);
    case 'spell':
      return attack.spell;
    case 'any':
      return true;
  }
}

/** Whether the spell being cast passes a `castSpell` trigger's filters; one left out lets every spell through. */
export function spellMatches(when: Extract<EffectTrigger, { on: 'castSpell' }>, spell: MomentContext['spell']): boolean {
  if (!spell) return false;
  const { school, damageType, minLevel } = when;
  if (school !== undefined && (spell.school === undefined || !sameSchool(school, spell.school))) return false;
  if (damageType !== undefined && !spell.damageTypes.some((type) => sameDamageType(type, damageType))) return false;
  return minLevel === undefined || spell.level >= minLevel;
}

/**
 * Whether the effective sheet settles this effect: it always applies, with no
 * limit, and asks at most about the wearer. The functions of a moment leave out
 * the numbers the effective sheet already has, so none is counted twice.
 */
export function inEffectiveSheet(effect: ItemEffect): boolean {
  return (
    effect.when.on === 'always' &&
    effect.limit.kind === 'always' &&
    effect.if.every((c) => c.is === 'selfConcentrating' || c.is === 'selfHasCondition' || c.is === 'selfHp')
  );
}
