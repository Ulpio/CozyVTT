/**
 * FifthEditionStatBlock
 * 5E-styled NPC stat block with the classic parchment/red-accent look,
 * adapted to fit CozyVTT's warm aesthetic.
 */

import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { abilityMark } from '@/utils/rollText';
import type { NpcStatBlock } from '@/types';
import { formatSaveList, formatSkillList } from './statBlockProficiency';
import { abilityModifier, formatModifier } from '@/utils/rules/fifthEdition';

interface Props {
  statBlock: NpcStatBlock;
  tokenName: string;
}

const abilityMod = (score: number) => formatModifier(abilityModifier(score));

export default function FifthEditionStatBlock({ statBlock, tokenName }: Props) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 text-xs text-ink">
      {/* ── Header ── */}
      <div className="border-b-2 border-warning/40 pb-1.5">
        <h3 className="text-sm font-bold text-warning-ink">{tokenName}</h3>
        <div className="italic text-ink-muted">
          {statBlock.creatureType || t('statBlock.creature')}
          {statBlock.alignment && `, ${statBlock.alignment}`}
        </div>
      </div>

      {/* ── Core stats ── */}
      <div className="border-b border-warning/20 pb-1.5 space-y-0.5">
        <div><span className="font-semibold text-warning-ink">{t('statBlock.armorClass')}</span> {statBlock.ac}</div>
        {statBlock.hpMax != null && (
          <div>
            <span className="font-semibold text-warning-ink">{t('statBlock.hitPoints')}</span> {statBlock.hpMax}
            {statBlock.hitDice && ` (${statBlock.hitDice})`}
          </div>
        )}
        <div><span className="font-semibold text-warning-ink">{t('statBlock.speed')}</span> {statBlock.speed}</div>
        {statBlock.challengeRating && (
          <div>
            <span className="font-semibold text-warning-ink">{t('statBlock.challenge')}</span> {statBlock.challengeRating}
            {statBlock.xp != null && t('statBlock.xpSuffix', { xp: statBlock.xp.toLocaleString(i18n.language) })}
          </div>
        )}
      </div>

      {/* ── Ability Scores ── */}
      <div className="grid grid-cols-6 gap-1 text-center bg-warning/10 rounded-sm p-1.5 border border-warning/10">
        {(['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).map((ab) => (
          <div key={ab}>
            <div className="text-[9px] font-bold text-warning-ink uppercase">{abilityMark(ab)}</div>
            <div className="font-semibold">{statBlock.abilities[ab]}</div>
            <div className="text-[10px] text-ink-muted">({abilityMod(statBlock.abilities[ab])})</div>
          </div>
        ))}
      </div>

      {/* ── Detail lines ── */}
      <div className="border-b border-warning/20 pb-1.5 space-y-0.5">
        {statBlock.savingThrows && Object.keys(statBlock.savingThrows).length > 0 && (
          <div>
            <span className="font-semibold text-warning-ink">{t('statBlock.savingThrows')}</span>{' '}
            {formatSaveList(statBlock.savingThrows)}
          </div>
        )}
        {statBlock.skills && Object.keys(statBlock.skills).length > 0 && (
          <div>
            <span className="font-semibold text-warning-ink">{t('statBlock.skills')}</span>{' '}
            {formatSkillList(statBlock.skills)}
          </div>
        )}
        {statBlock.damageVulnerabilities && (
          <div><span className="font-semibold text-warning-ink">{t('statBlock.damageVulnerabilities')}</span> {statBlock.damageVulnerabilities}</div>
        )}
        {statBlock.damageResistances && (
          <div><span className="font-semibold text-warning-ink">{t('statBlock.damageResistances')}</span> {statBlock.damageResistances}</div>
        )}
        {statBlock.damageImmunities && (
          <div><span className="font-semibold text-warning-ink">{t('statBlock.damageImmunities')}</span> {statBlock.damageImmunities}</div>
        )}
        {statBlock.conditionImmunities && (
          <div><span className="font-semibold text-warning-ink">{t('statBlock.conditionImmunities')}</span> {statBlock.conditionImmunities}</div>
        )}
        {statBlock.senses && (
          <div><span className="font-semibold text-warning-ink">{t('statBlock.senses')}</span> {statBlock.senses}</div>
        )}
        {statBlock.languages && (
          <div><span className="font-semibold text-warning-ink">{t('statBlock.languages')}</span> {statBlock.languages}</div>
        )}
      </div>

      {/* ── Traits ── */}
      {statBlock.traits && statBlock.traits.length > 0 && (
        <ActionSection title={t('statBlock.traits')} items={statBlock.traits} />
      )}

      {/* ── Actions ── */}
      {statBlock.actions && statBlock.actions.length > 0 && (
        <ActionSection title={t('statBlock.actions')} items={statBlock.actions} />
      )}

      {/* ── Bonus Actions ── */}
      {statBlock.bonusActions && statBlock.bonusActions.length > 0 && (
        <ActionSection title={t('statBlock.bonusActions')} items={statBlock.bonusActions} />
      )}

      {/* ── Reactions ── */}
      {statBlock.reactions && statBlock.reactions.length > 0 && (
        <ActionSection title={t('statBlock.reactions')} items={statBlock.reactions} />
      )}

      {/* ── Legendary Actions ── */}
      {statBlock.legendaryActions && statBlock.legendaryActions.length > 0 && (
        <ActionSection title={t('statBlock.legendaryActions')} items={statBlock.legendaryActions} />
      )}

      {/* ── Notes ── */}
      {statBlock.notes && (
        <div className="text-[10px] text-ink-muted italic border-t border-warning/20 pt-1.5">
          {statBlock.notes}
        </div>
      )}
    </div>
  );
}

function ActionSection({ title, items }: { title: string; items: Array<{ name: string; description: string }> }) {
  return (
    <div>
      <div className="text-[10px] font-bold text-warning-ink uppercase tracking-wide border-b border-warning/20 pb-0.5 mb-1">
        {title}
      </div>
      <div className="space-y-1.5">
        {items.map((item, i) => (
          <div key={i} className="leading-snug">
            <span className="font-semibold italic text-ink">{item.name}.</span>{' '}
            <span className="text-ink-secondary">{item.description}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
