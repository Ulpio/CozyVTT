// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * FantasyD20ProficiencyEditor
 * Saves and skills for a Fantasy d20 creature.
 *
 * Deliberately unlike the 5E editor beside it: nothing here is derived.
 * Fantasy d20 stat blocks print final modifiers because the game's creature
 * guidance builds creatures from benchmarks by level, not from level,
 * proficiency rank and attribute, so the printed number is the rule and the GM
 * enters it directly.
 *
 * What this does provide is the right *shape* — three saves rather than six
 * ability saves, the sixteen core skills with trained-or-better entries only —
 * and a warning when a value looks far outside what a creature of that level
 * would have, to catch typos without overriding the GM.
 */

import { useTranslation } from 'react-i18next';
import { AlertTriangle, X } from 'lucide-react';
import { useState } from 'react';
import type { NpcStatBlock } from '@/types';
import { STAT_BLOCK_LIMITS } from '@/constants/statBlockLimits';
import { formatModifier } from '@/utils/rules/fifthEdition';
import {
  FANTASY_D20_SAVES,
  FANTASY_D20_SKILLS,
  isFantasyD20Implausible,
  setFantasyD20Bonus,
} from './fantasyD20StatBlock';
import { fantasyD20SkillName } from '@/utils/systemWords';

interface FantasyD20ProficiencyEditorProps {
  statBlock: NpcStatBlock;
  onChange: (updated: NpcStatBlock) => void;
}

export default function FantasyD20ProficiencyEditor({
  statBlock,
  onChange,
}: FantasyD20ProficiencyEditorProps) {
  const { t } = useTranslation();
  const [newSkill, setNewSkill] = useState('');

  const saves = statBlock.savingThrows ?? {};
  const skills = statBlock.skills ?? {};
  const level = statBlock.level;

  const listedSkills = Object.keys(skills).sort((a, b) => a.localeCompare(b));
  const availableSkills = FANTASY_D20_SKILLS.filter((s) => !(s in skills));

  const bonusInput = (
    kind: 'savingThrows' | 'skills',
    key: string,
    label: string,
    value: number
  ) => {
    const implausible = isFantasyD20Implausible(value, level);
    return (
      <div key={key} className="flex items-center gap-1.5 py-0.5">
        <span className="flex-1 truncate text-[11px] text-ink">{label}</span>
        <input
          type="number"
          aria-label={t('statBlock.modifierOf', { label })}
          value={value}
          min={STAT_BLOCK_LIMITS.minBonus}
          max={STAT_BLOCK_LIMITS.maxBonus}
          onChange={(e) => {
            const parsed = parseInt(e.target.value, 10);
            onChange(setFantasyD20Bonus(statBlock, kind, key, Number.isFinite(parsed) ? parsed : 0));
          }}
          title={
            implausible
              ? t('statBlock.unusual', { level })
              : undefined
          }
          className={`input-cozy input-cozy-number w-14 text-center text-[11px] ${
            implausible ? 'border-warning text-warning-ink' : ''
          }`}
        />
        {implausible && (
          <AlertTriangle
            className="h-3 w-3 shrink-0 text-warning-ink"
            aria-label={t('statBlock.looksUnusual', { label })}
          />
        )}
        {kind === 'skills' && (
          <button
            type="button"
            onClick={() => onChange(setFantasyD20Bonus(statBlock, 'skills', key, null))}
            title={t('statBlock.removeUntrained')}
            aria-label={t('statBlock.removeNamed', { label })}
            className="rounded-sm p-1 text-ink-muted hover:bg-danger/10 hover:text-danger-ink"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3 pl-1">
      <p className="rounded-cozy border border-moss-green/20 bg-parchment/40 px-2 py-1.5 text-[9px] text-ink-muted">
        {t('statBlock.d20Hint')}
      </p>

      <section>
        <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-stone-gray">
          {t('statBlock.savingThrows')}
        </h4>
        {FANTASY_D20_SAVES.map((save) =>
          bonusInput('savingThrows', save.key, save.label, saves[save.key] ?? 0)
        )}
      </section>

      <section>
        <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-stone-gray">
          {t('statBlock.skills')}
        </h4>
        {listedSkills.length === 0 && (
          <p className="py-1 text-[10px] text-ink-muted">
            {t('statBlock.noTrained')}
          </p>
        )}
        {listedSkills.map((key) =>
          bonusInput('skills', key, fantasyD20SkillName(key.charAt(0).toUpperCase() + key.slice(1)), skills[key])
        )}

        <div className="mt-1 flex items-center gap-1">
          <select
            aria-label={t('statBlock.addTrained')}
            value={newSkill}
            onChange={(e) => {
              const chosen = e.target.value;
              setNewSkill('');
              if (chosen) onChange(setFantasyD20Bonus(statBlock, 'skills', chosen, 0));
            }}
            className="input-cozy flex-1 text-[11px]"
          >
            <option value="">{t('statBlock.addTrainedOption')}</option>
            {availableSkills.map((skill) => (
              <option key={skill} value={skill}>
                {fantasyD20SkillName(skill)}
              </option>
            ))}
          </select>
        </div>
      </section>

      {typeof level !== 'number' && (
        <p className="text-[9px] text-ink-muted">
          {t('statBlock.setLevel')}
        </p>
      )}

      {listedSkills.length > 0 && (
        <p className="text-[9px] text-ink-muted">
          {t('statBlock.printedAs', { list: listedSkills.map((k) => `${fantasyD20SkillName(k)} ${formatModifier(skills[k])}`).join(', ') })}
        </p>
      )}
    </div>
  );
}
