// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * OriginalValues Component
 *
 * The values a Horror d100 character held on the sheet used before version
 * 1.7.0, from the record its conversion wrote. Read-only: nothing here is
 * used by the sheet, and nothing here can be changed.
 *
 * The record is sent to everyone who can read the character, as the old
 * sheet's values were. Showing it is a choice of the page, which shows it to
 * the character's owner and the campaign's GM.
 */

import { characteristicMark, horrorD100SkillText } from '@/utils/systemWords';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import React from 'react';
import { Archive, Check } from 'lucide-react';
import { formatDate } from '@/utils/format';
import type { HorrorD100ConversionRecord } from '@/types/game-systems/horrorD100Sheet';
import { HORROR_D100_CHARACTERISTIC_ORDER } from '../sheetForm';

interface OriginalValuesProps {
  /** The record of the sheet's conversion. */
  record: HorrorD100ConversionRecord;
}

/** The day the record gives, or its own text where that is no date. */
function convertedOn(at: string): string {
  return Number.isNaN(new Date(at).getTime()) ? at : formatDate(at);
}

/** "8 of 12", either part left out where the record has none. */
function ofMaximum(pool: { maximum?: number; current?: number } | undefined): string | null {
  if (!pool || (pool.current === undefined && pool.maximum === undefined)) return null;
  if (pool.maximum === undefined) return String(pool.current);
  return pool.current === undefined ? i18n.t('horrorSheet.maximumOnly', { maximum: pool.maximum }) : i18n.t('horrorSheet.currentOf', { current: pool.current, maximum: pool.maximum });
}

/**
 * OriginalValues - what the character held before its sheet was rebuilt
 */
export const OriginalValues: React.FC<OriginalValuesProps> = ({ record }) => {
  const { t } = useTranslation();
  const characteristics = HORROR_D100_CHARACTERISTIC_ORDER.filter((key) => record.characteristics?.[key] !== undefined);
  const sanity = record.sanity;
  const figures: [string, string | number | null | undefined][] = [
    [t('horrorSheet.originalWords.hitPoints'), ofMaximum(record.hitPoints)],
    [t('horrorSheet.originalWords.powerPoints'), ofMaximum(record.powerPoints)],
    [t('horrorSheet.originalWords.sanity'), ofMaximum(sanity)],
    [t('horrorSheet.originalWords.startingSanity'), sanity?.starting],
    [t('horrorSheet.originalWords.luck'), record.luck],
    [t('horrorSheet.originalWords.damageModifier'), record.damageModifier],
    [t('horrorSheet.originalWords.build'), record.build],
    [t('horrorSheet.mov'), record.move],
  ];
  const shown = figures.filter((figure): figure is [string, string | number] => figure[1] !== null && figure[1] !== undefined);
  const skills = Array.isArray(record.skills) ? record.skills : [];
  const kept = Array.isArray(record.kept) ? record.kept : [];

  return (
    <section aria-label={t('horrorSheet.originalValues')} className="bg-ink/5 border border-ink/20 rounded-lg p-4 space-y-4">
      <div>
        <h3 className="text-lg font-bold text-ink flex items-center space-x-2">
          <Archive className="w-5 h-5 text-ink-secondary" />
          <span>{t('horrorSheet.originalValues')}</span>
        </h3>
        <p className="text-sm text-ink-secondary mt-1">
          {t('horrorSheet.rebuilt', { date: convertedOn(record.at) })}
        </p>
      </div>

      {characteristics.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-ink-secondary uppercase mb-2">{t('horrorSheet.characteristics')}</h4>
          <dl className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-8 gap-2 text-center">
            {characteristics.map((key) => (
              <div key={key} className="bg-paper border border-ink/20 rounded-sm p-2">
                <dt className="text-xs font-semibold text-ink-secondary">{characteristicMark(key)}</dt>
                <dd className="text-lg font-bold text-ink">{record.characteristics[key]}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {shown.length > 0 && (
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          {shown.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-ink-secondary uppercase">{label}</dt>
              <dd className="font-semibold text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {skills.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-ink-secondary uppercase mb-2">{t('horrorSheet.tabs.skills')}</h4>
          <ul className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-1 text-sm">
            {skills.map((skill, index) => (
              <li key={index} className="flex items-center justify-between gap-2 border-b border-ink/10 py-0.5">
                <span className="min-w-0 truncate text-ink">{horrorD100SkillText(skill.name)}</span>
                <span className="shrink-0 flex items-center gap-1 font-semibold text-ink">
                  {skill.experienceCheck && (
                    <span role="img" aria-label={t('horrorSheet.checkTicked')} title={t('horrorSheet.checkTicked')}>
                      <Check className="w-3.5 h-3.5 text-ink-secondary" />
                    </span>
                  )}
                  {skill.value}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {kept.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-ink-secondary uppercase mb-1">{t('horrorSheet.keptAsWritten')}</h4>
          <p className="text-sm text-ink-secondary mb-2">{t('horrorSheet.keptHint')}</p>
          <ul className="list-disc pl-5 space-y-1 text-sm text-ink">
            {kept.map((item, index) => (
              <li key={index} className="whitespace-pre-wrap break-words">{item}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

export default OriginalValues;
