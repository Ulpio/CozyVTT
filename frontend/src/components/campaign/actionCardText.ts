// ============================================
// What an action's card says in words, shared by the card in the chat
// (ActionCardMessage) and the toast that stands in for it while the chat is
// not on screen (actionBar/ActionResultToasts). Both read only the card this
// reader was sent, which the server has already cut to what they may know.
// ============================================

import type { TFunction } from 'i18next';
import { conditionLabel } from '@/utils/conditions';
import { describeEffect } from '@/utils/itemEffectText';
import type { PromptStanding } from '@/stores/effectPromptStore';
import type {
  ActionCardCondition, ActionCardItemHealing, ActionCardModifier, ActionCardTarget, ActionCardView, ActionDamagePart, ActionMaskedName, ActionUnusedItemOption,
  CardSpellEffect, PlayerActionCardTarget,
} from '@/types/actions';

export type CardTarget = ActionCardTarget | PlayerActionCardTarget;

/** A player's card omits the name of a masked token; the GM's carries both, and reads the real one. */
export function cardName(t: TFunction, name: string | undefined, masked: ActionMaskedName | undefined): string {
  if (name !== undefined) return name;
  return masked ? t(masked === 'something-invisible' ? 'actionCard.somethingInvisible' : 'actionCard.something') : '';
}

/** "Actor → Target, Target · Action". */
export function cardHeader(t: TFunction, card: ActionCardView): string {
  const actor = cardName(t, card.actor.name, card.actor.maskedName);
  const targets = (card.targets as CardTarget[]).map((tg) => cardName(t, tg.name, tg.maskedName)).join(', ');
  return targets
    ? t('actionCard.header', { actor, targets, action: card.actionName })
    : t('actionCard.headerNoTarget', { actor, action: card.actionName });
}

/** A label only the GM was sent says so. */
const labelText = (t: TFunction, label: string, gmOnly: true | undefined) => (gmOnly ? t('actionCard.gmOnlyLabel', { label }) : label);

/** One line of damage. Where the target's defenses changed it, the total is what was taken, and what changed it is named. */
function damagePart(t: TFunction, { total: rolled, type = '', breakdown, label, labelGmOnly, taken }: ActionDamagePart): string {
  const total = taken?.total ?? rolled;
  const line = label
    ? t('actionCard.riderPart', { label: labelText(t, label, labelGmOnly), dice: breakdown.split(':')[0].trim(), total, type })
    : t(taken && type ? 'actionCard.damageOfType' : 'actionCard.damagePart', { total, type });
  return taken ? t('actionCard.damageTaken', { damage: line.trim(), how: t(`actionCard.taken.${taken.reason}`), label: taken.label }) : line.trim();
}

/** The damage lines; a rider's (Sneak Attack) is named, with the dice it rolled: the breakdown's "2d6: 3+2". */
export function damageText(t: TFunction, parts: ActionDamagePart[]): string {
  return parts.map((d) => damagePart(t, d)).join(', ');
}

export const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/** What an item brought, "Attack: +2 (Vigil Blade)"; `on` names the number where the modifier does not. */
export function modifierText(t: TFunction, m: ActionCardModifier, on?: 'ac' | 'dc' | 'save'): string {
  return modifierLines(t, [m], on)[0];
}

type ModifierOn = 'ac' | 'dc' | 'save';

function broughtText(t: TFunction, m: ActionCardModifier, on?: ModifierOn): string {
  const brought = [
    ...(m.value !== undefined ? [signed(m.value)] : []),
    ...(m.die !== undefined ? [`+1d${m.die}`] : []),
    ...(m.mode ? [t(`actionCard.${m.mode}`)] : []),
    ...(m.critMin !== undefined ? [t('items.do.critRange', { min: m.critMin })] : []),
  ].join(', ');
  const number = on ?? m.on;
  return number ? t('actionCard.modifier', { number: t(`actionCard.modifierOn.${number}`), modifier: brought }) : brought;
}

/** A line for each item, naming it once: "Attack: +2, Damage: +2 (Vigil Blade)". An armour class is the GM's alone, and marked. */
export function modifierLines(t: TFunction, list: readonly ActionCardModifier[], on?: ModifierOn): string[] {
  const items = new Map<string, { label: string; gmOnly: boolean; brought: string[] }>();
  for (const m of list) {
    const gmOnly = m.gmOnly === true || on === 'ac';
    const key = JSON.stringify([m.label, gmOnly]);
    const item = items.get(key) ?? { label: m.label, gmOnly, brought: [] };
    item.brought.push(broughtText(t, m, on));
    items.set(key, item);
  }
  return [...items.values()].map(({ label, gmOnly, brought }) => {
    const text = `${brought.join(', ')} (${label})`;
    return gmOnly ? t('actionCard.gmOnly', { text }) : text;
  });
}

/** What a helping spell gives its targets, and until when. */
export function spellEffectText(t: TFunction, { ac, unarmoured, die, until }: CardSpellEffect): string {
  const gives = [
    ...(ac !== undefined ? [t('actionCard.spellEffect.ac', { amount: ac })] : []),
    ...(unarmoured !== undefined ? [t('actionCard.spellEffect.unarmoured', { base: unarmoured })] : []),
    ...(die !== undefined ? [t('actionCard.spellEffect.die', { die })] : []),
  ].join(', ');
  return t('actionCard.spellEffect.line', { gives, until: t(`actionCard.spellEffect.until.${until}`) });
}

const CONDITION_KEYS = {
  applied: 'applied', pending: 'pending', saved: 'saved', immune: 'immune', 'other-save': 'otherSave', gone: 'gone',
} as const;

/** A condition an item put on the target, or why it did not take. */
export function conditionText(t: TFunction, c: ActionCardCondition): string {
  const condition = `${conditionLabel(c.name)}${c.rounds !== undefined ? t('items.do.applyRounds', { count: c.rounds }) : ''}`;
  const line = c.status === 'immune' && c.immuneBy
    ? t('actionCard.condition.immuneBy', { condition, by: c.immuneBy })
    : t(`actionCard.condition.${CONDITION_KEYS[c.status]}`, { condition });
  return c.label ? `${line} (${labelText(t, c.label, c.labelGmOnly)})` : line;
}

/** What an item healed the actor, and what was rolled when not all of it counted. */
export function itemHealingText(t: TFunction, name: string, h: ActionCardItemHealing): string {
  const line = t(h.temporary ? 'actionCard.itemTemporaryHp' : 'actionCard.itemHealing', { name, amount: h.gained, label: h.label });
  const text = h.gained === h.amount ? line : `${line} · ${t('actionCard.itemHealingRolled', { amount: h.amount })}`;
  return h.gmOnly ? t('actionCard.gmOnly', { text }) : text;
}

export function unusedOptionText(t: TFunction, o: ActionUnusedItemOption): string {
  const key = o.unmet ? 'itemOptionUnmet' : o.spent ? 'itemOptionWasted' : o.noUses ? 'itemOptionNoUses' : 'itemOptionUnused';
  return t(`actionCard.${key}`, { name: o.itemName, effect: describeEffect(o.effect, t) });
}

/** What became of a question: used, declined, or why it closed. Null while it is open. */
export function promptOutcomeText(t: TFunction, item: string, { status, reason }: PromptStanding): string | null {
  if (status === 'open') return null;
  if (status === 'closed') return t('effectPrompt.closed', { item, reason: t(`effectPrompt.reason.${reason ?? 'unavailable'}`) });
  return t(`effectPrompt.${status}`, { item });
}

/** How many saves the card still waits for: the player's count is projected, the GM counts them. */
export function pendingSaves(card: ActionCardView): number {
  if (card.undoneAt) return 0;
  if ('pendingSaves' in card && card.pendingSaves !== undefined) return card.pendingSaves;
  return (card.targets as CardTarget[]).filter((tg) => tg.save?.status === 'pending' && !tg.undoneAt).length;
}

function targetResult(t: TFunction, tg: CardTarget): string {
  const said: string[] = [];
  for (const attack of tg.attacks?.length ? tg.attacks : tg.attack ? [tg.attack] : []) {
    said.push(attack.critical ? t('actionCard.critical') : attack.hit ? t('actionCard.hit') : t('actionCard.miss'));
  }
  if (tg.save?.status === 'rolled' && tg.save.success !== undefined) said.push(tg.save.success ? t('actionCard.saved') : t('actionCard.failed'));
  if (tg.damage?.length) said.push(damageText(t, tg.damage));
  if (tg.healing !== undefined) said.push(t('actionCard.healing', { amount: tg.healing }));
  if (tg.temporaryHealing !== undefined) said.push(t('actionCard.temporaryHealing', { amount: tg.temporaryHealing }));
  return said.join(', ');
}

/** The card in one line: its header, then each target's result, named where there are several. A target undone is left out. */
export function cardSummary(t: TFunction, whole: ActionCardView): string {
  const card = { ...whole, targets: (whole.targets as CardTarget[]).filter((tg) => !tg.undoneAt) } as ActionCardView;
  const waiting = pendingSaves(card);
  const targets = card.targets as CardTarget[];
  const results = waiting > 0
    ? t('actionCard.waitingSaves', { count: waiting })
    : targets.map((tg) => {
      const result = targetResult(t, tg);
      return result && targets.length > 1 ? `${cardName(t, tg.name, tg.maskedName)}: ${result}` : result;
    }).filter(Boolean).join('; ');
  return results ? `${cardHeader(t, card)}: ${results}` : cardHeader(t, card);
}
