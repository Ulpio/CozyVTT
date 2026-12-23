/**
 * Item effects written as one Portuguese sentence:
 * `<Quando>[, se <cond> e <cond>]: <Faz>[ (<Limite>)].`
 * Every word comes from the `items.*` i18n keys. The other creature is "o alvo",
 * but on damage taken, when it is who dealt the damage (the rules engine's
 * triggeredBy, backend/src/rules/effects/triggers.ts), and on what protects the
 * wearer, when it is who attacks (armourAgainst, services/actionResolver/attackItems.ts).
 */

import type { TFunction } from 'i18next';
import { DAMAGE_TYPES } from '@/constants/damageTypes';
import { spellSchool } from './spellSchools';
import { sharesCharges, type EffectAction, type EffectCondition, type EffectLimit, type EffectTrigger, type ItemEffect, type LibraryItemKind, type Rarity } from './itemEffects';

/** Looks `value` up under `items.<group>`; free text the GM typed stays as written. */
function word(t: TFunction, group: string, value: string): string {
  return (t as unknown as (key: string, options: { defaultValue: string }) => string)(`items.${group}.${value}`, { defaultValue: value });
}

/** A damage type as it follows "damage" in a sentence. An item may keep the book's own word ("necrótico"). */
function damage(t: TFunction, type: string): string {
  const say = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const known = DAMAGE_TYPES.find((d) => d === type || say(`items.damageType.${d}`) === type.toLowerCase());
  return say(`items.damageOf.${known ?? 'other'}`, { type });
}

const signed = (n: number) => (n < 0 ? `-${-n}` : `+${n}`);

/** Who the other creature is: who dealt the damage, who attacks the wearer, or a target. */
type Other = 'dealer' | 'attacker' | 'target';

/** What protects the wearer is asked of whoever attacks: the armour class, the saves and the defences. */
function otherIs(when: EffectTrigger, action: EffectAction): Other {
  if (when.on === 'takeDamage') return 'dealer';
  const protects = action.do === 'damageDefense' || action.do === 'critImmunity'
    || (action.do === 'bonus' && (action.to === 'ac' || action.to === 'save')) || (action.do === 'rollMode' && action.on === 'save');
  return protects ? 'attacker' : 'target';
}

function when(trigger: EffectTrigger, t: TFunction): string {
  switch (trigger.on) {
    case 'always':
      return t('items.when.always');
    case 'attack':
    case 'hit':
    case 'crit':
      return t(`items.when.${trigger.on}`, { scope: t(`items.scope.${trigger.scope}`) });
    case 'castSpell': {
      let details = '';
      if (trigger.school) details += t('items.when.castSchool', { school: word(t, 'school', spellSchool(trigger.school) ?? trigger.school) });
      if (trigger.damageType) details += t('items.when.castDamage', { type: damage(t, trigger.damageType) });
      if (trigger.minLevel) details += t('items.when.castLevel', { level: trigger.minLevel });
      return t('items.when.castSpell', { details });
    }
    case 'save':
    case 'takeDamage':
    case 'kill':
    case 'turnStart':
      return t(`items.when.${trigger.on}`);
    case 'rest':
      return t(trigger.rest === 'short' ? 'items.when.restShort' : 'items.when.restLong');
    case 'use':
      return t(trigger.cost === 'action' ? 'items.when.useAction' : trigger.cost === 'bonus' ? 'items.when.useBonus' : 'items.when.useReaction');
  }
}

/** One condition clause; after the first target condition the subject is dropped. */
function condition(c: EffectCondition, t: TFunction, followsTarget: boolean, other: Other): { text: string; target: boolean } {
  const next = followsTarget ? 'Next' : '';
  if (other !== 'target' && !followsTarget) {
    switch (c.is) {
      case 'targetConcentrating':
        return { text: t(`items.if.${other}Concentrating`), target: true };
      case 'targetHasCondition':
        return { text: t(`items.if.${other}HasCondition`, { condition: word(t, 'condition', c.condition) }), target: true };
      case 'targetCreatureType':
        return { text: t(`items.if.${other}CreatureType`, { type: word(t, 'creatureType', c.creatureType) }), target: true };
      case 'targetWithin':
        return { text: t(`items.if.${other}Within`, { feet: c.feet }), target: true };
    }
  }
  switch (c.is) {
    case 'targetConcentrating':
      return { text: t(`items.if.targetConcentrating${next}`), target: true };
    case 'selfConcentrating':
      return { text: t('items.if.selfConcentrating'), target: false };
    case 'targetHasCondition':
      return { text: t(`items.if.targetHasCondition${next}`, { condition: word(t, 'condition', c.condition) }), target: true };
    case 'selfHasCondition':
      return { text: t('items.if.selfHasCondition', { condition: word(t, 'condition', c.condition) }), target: false };
    case 'targetCreatureType':
      return { text: t(`items.if.targetCreatureType${next}`, { type: word(t, 'creatureType', c.creatureType) }), target: true };
    case 'selfHp':
      return { text: t(c.band === 'full' ? 'items.if.selfHpFull' : c.band === 'belowHalf' ? 'items.if.selfHpBelowHalf' : 'items.if.selfHpZero'), target: false };
    case 'rollMode':
      return { text: t(c.mode === 'advantage' ? 'items.if.rollAdvantage' : 'items.if.rollDisadvantage'), target: false };
    case 'targetWithin':
      return { text: t(`items.if.targetWithin${next}`, { feet: c.feet }), target: true };
    case 'damageType':
      return { text: t('items.if.damageType', { type: damage(t, c.damageType) }), target: false };
  }
}

function conditions(list: EffectCondition[], t: TFunction, other: Other): string {
  if (list.length === 0) return '';
  const parts: string[] = [];
  let lastWasTarget = false;
  for (const c of list) {
    const part = condition(c, t, lastWasTarget, other);
    parts.push(part.text);
    lastWasTarget = part.target;
  }
  return t('items.if.prefix', { conditions: parts.join(t('items.if.join')) });
}

function bonus(a: Extract<EffectAction, { do: 'bonus' }>, t: TFunction): string {
  const amount = signed(a.amount);
  switch (a.to) {
    case 'save':
      return a.ability ? t('items.bonus.saveOf', { amount, ability: word(t, 'ability', a.ability) }) : t('items.bonus.save', { amount });
    case 'skill':
      return a.skill ? t('items.bonus.skillOf', { amount, skill: word(t, 'skill', a.skill) }) : t('items.bonus.skill', { amount });
    default:
      return t(`items.bonus.${a.to}`, { amount });
  }
}

function rollMode(a: Extract<EffectAction, { do: 'rollMode' }>, t: TFunction): string {
  const adv = a.mode === 'advantage' ? 'advantage' : 'disadvantage';
  if (a.on === 'attack') return t(`items.do.${adv}Attack`);
  if (a.on === 'save') {
    return a.ability ? t(`items.do.${adv}SaveOf`, { ability: word(t, 'ability', a.ability) }) : t(`items.do.${adv}Save`);
  }
  return a.skill ? t(`items.do.${adv}SkillOf`, { skill: word(t, 'skill', a.skill) }) : t(`items.do.${adv}Skill`);
}

function does(a: EffectAction, t: TFunction, dealer: boolean): string {
  switch (a.do) {
    case 'bonus':
      return bonus(a, t);
    case 'extraDamage':
      return dealer
        ? t('items.do.dealerExtraDamage', { dice: a.dice, type: damage(t, a.damageType) })
        : t('items.do.extraDamage', { dice: `+${a.dice}`, type: damage(t, a.damageType) });
    case 'damageDefense':
      return t(`items.do.${a.defense}`, { type: damage(t, a.damageType) });
    case 'conditionImmunity':
      return t('items.do.conditionImmunity', { condition: word(t, 'condition', a.condition) });
    case 'rollMode':
      return rollMode(a, t);
    case 'applyCondition': {
      const rounds = a.rounds ? t('items.do.applyRounds', { count: a.rounds }) : '';
      const save = a.save
        ? t('items.do.applySave', {
            ability: word(t, 'ability', a.save.ability),
            dc: a.save.dc === 'wearer' ? t('items.do.applySaveWearer') : a.save.dc,
          })
        : '';
      return t(dealer ? 'items.do.dealerApplyCondition' : 'items.do.applyCondition', { condition: word(t, 'condition', a.condition), rounds, save });
    }
    case 'heal':
      return t(a.temporary ? 'items.do.healTemporary' : 'items.do.heal', { amount: a.amount });
    case 'ability':
      return a.mode === 'set'
        ? t('items.do.abilitySet', { ability: word(t, 'ability', a.ability), value: a.value })
        : t('items.do.abilityAdd', { ability: word(t, 'ability', a.ability), value: signed(a.value) });
    case 'grantSpell':
      return t('items.do.grantSpell', { name: a.spell.name, count: a.chargeCost });
    case 'speed':
      return t('items.do.speed', { amount: signed(a.amount) });
    case 'critRange':
      return t('items.do.critRange', { min: a.min });
    case 'critImmunity':
      return t('items.do.critImmunity');
    case 'note':
      return a.text;
  }
}

function limit(l: EffectLimit, t: TFunction, action: EffectAction['do']): string {
  switch (l.kind) {
    case 'always':
      return '';
    case 'charges':
      if (sharesCharges(l)) {
        // A granted spell has already said how many it spends.
        const rest = l.recharge === 'none' ? '' : t('items.limit.sharedRest', { count: l.max, rest: t(l.recharge === 'short' ? 'items.limit.short' : 'items.limit.long') });
        return t(action === 'grantSpell' ? 'items.limit.sharedSpell' : 'items.limit.shared', { count: l.max, rest });
      }
      return l.recharge === 'none'
        ? t('items.limit.chargesNone', { count: l.max })
        : t('items.limit.charges', { count: l.max, rest: t(l.recharge === 'short' ? 'items.limit.short' : 'items.limit.long') });
    case 'oncePerTurn':
      return t('items.limit.oncePerTurn');
    case 'oncePerRest':
      return t('items.limit.oncePerRest', { rest: t(l.rest === 'short' ? 'items.limit.short' : 'items.limit.long') });
  }
}

/** The effect as one sentence; a note is its text alone. */
export function describeEffect(effect: ItemEffect, t: TFunction): string {
  if (effect.do.do === 'note') return effect.do.text;
  const other = otherIs(effect.when, effect.do);
  return `${when(effect.when, t)}${conditions(effect.if, t, other)}: ${does(effect.do, t, other === 'dealer')}${limit(effect.limit, t, effect.do.do)}.`;
}

/** What the "Se" menu calls a condition of an effect that does `action` at this moment. */
export function conditionName(is: EffectCondition['is'], when: EffectTrigger, action: EffectAction, t: TFunction): string {
  const other = otherIs(when, action);
  if (other !== 'target' && (is === 'targetConcentrating' || is === 'targetHasCondition' || is === 'targetCreatureType' || is === 'targetWithin')) {
    return t(`items.editor.${other === 'dealer' ? 'ifIsDealer' : 'ifIsAttacker'}.${is}`);
  }
  return t(`items.editor.ifIs.${is}`);
}

/** What the "Faz" menu calls an action at this moment. */
export function actionName(kind: EffectAction['do'], when: EffectTrigger, t: TFunction): string {
  if (when.on === 'takeDamage' && (kind === 'extraDamage' || kind === 'applyCondition')) return t(`items.editor.doIsDealer.${kind}`);
  return t(`items.editor.doIs.${kind}`);
}

export function kindLabel(kind: LibraryItemKind, t: TFunction): string {
  return t(`items.kind.${kind}`);
}

export function rarityLabel(rarity: Rarity, t: TFunction): string {
  return t(`items.rarity.${rarity}`);
}
