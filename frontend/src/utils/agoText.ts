/**
 * How long ago something happened, in whole days, weeks, months or years, as
 * the campaign's and the character's cards say it ("Há 1 mês").
 */

import type { TFunction } from 'i18next';

const DAY = 86_400_000;

export function agoText(date: string | null, t: TFunction, now: Date = new Date()): string {
  if (!date) return t('campaignCard.when.never');
  const days = Math.floor((now.getTime() - new Date(date).getTime()) / DAY);
  if (days <= 0) return t('campaignCard.when.today');
  if (days === 1) return t('campaignCard.when.yesterday');
  if (days < 7) return t('campaignCard.when.daysAgo', { count: days });
  if (days < 30) return t('campaignCard.when.weeksAgo', { count: Math.floor(days / 7) });
  if (days < 365) return t('campaignCard.when.monthsAgo', { count: Math.floor(days / 30) });
  return t('campaignCard.when.yearsAgo', { count: Math.floor(days / 365) });
}
