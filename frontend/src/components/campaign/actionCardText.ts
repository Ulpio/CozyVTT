// ============================================
// What an action's card says in words, shared by the card in the chat
// (ActionCardMessage) and the toast that stands in for it while the chat is
// not on screen (actionBar/ActionResultToasts). Both read only the card this
// reader was sent, which the server has already cut to what they may know.
// ============================================

import type { TFunction } from 'i18next';
import type { ActionCardTarget, ActionCardView, ActionDamagePart, ActionMaskedName, PlayerActionCardTarget } from '@/types/actions';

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

/** The damage lines; a rider's (Sneak Attack) is named, with the dice it rolled: the breakdown's "2d6: 3+2". */
export function damageText(t: TFunction, parts: ActionDamagePart[]): string {
  return parts.map((d) => (d.label
    ? t('actionCard.riderPart', { label: d.label, dice: d.breakdown.split(':')[0].trim(), total: d.total, type: d.type ?? '' })
    : t('actionCard.damagePart', { total: d.total, type: d.type ?? '' })).trim()).join(', ');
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
