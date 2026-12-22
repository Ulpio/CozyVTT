/**
 * AttacksList Component
 *
 * Displays character attacks and weapons with damage, range, and properties.
 */

import React from 'react';
import { Sword, Zap, Dices } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { sheetWord } from '../sheetWords';
import type { FifthEditionAttack } from '@/types/game-systems/fifthEdition';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { attackPurpose, damagePurpose } from '@/utils/rollPurposes';
import { effectiveAttack } from '@/utils/effectiveAttacks';
import type { ChangeOf } from '@/hooks/useEffectiveSheet';
import { ItemEffectMark } from './ItemEffectMark';
import { notARoll, rollTarget, sheetRoll } from '../../useSheetRolls';

/**
 * The attack shape was declared again here, a copy of `FifthEditionAttack` that had to
 * be kept in step by hand. It is imported now, so a field added to the sheet
 * cannot go missing from the list that displays it.
 */
type Attack = FifthEditionAttack;

interface AttacksListProps {
  attacks: Attack[];
  /** What items change of the sheet's numbers: rows are shown and rolled with it. */
  changeOf?: ChangeOf;
  /**
   * Left-click an attack row to roll the attack, a d20 test the sheet's Roll
   * mode applies to. Omit outside campaign context.
   */
  onRollAttack?: (expression: string, purpose: string) => void;
  /** Click a damage roll to roll it as written. */
  onRollDamage?: (expression: string, purpose: string) => void;
}

/**
 * AttackRow - Single attack display
 */
const AttackRow: React.FC<{
  /** The row as the sheet stores it, and its place there. */
  stored: Attack;
  index: number;
  changeOf?: ChangeOf;
  onRollAttack?: (expression: string, purpose: string) => void;
  onRollDamage?: (expression: string, purpose: string) => void;
}> = ({ stored, index, changeOf, onRollAttack, onRollDamage }) => {
  const { t, i18n } = useTranslation();
  const effective = effectiveAttack(stored, index, changeOf);
  const { attack } = effective;
  const formatBonus = (bonus: number): string => {
    return bonus >= 0 ? `+${bonus}` : `${bonus}`;
  };

  // Determine if this is a spell attack (cantrip/spell) or weapon attack
  const isSpell = attack.name.toLowerCase().includes('cantrip') ||
                  attack.name.toLowerCase().includes('spell');

  const attackExpr = `1d20${formatBonus(attack.attackBonus)}`;
  const attackRollPurpose = attackPurpose(attack.name);
  const isClickable = !!onRollAttack;

  const handleAttackClick = () => {
    if (onRollAttack) onRollAttack(attackExpr, attackRollPurpose);
  };

  // Damage the dice cannot roll ("1d8 slashing") is shown and not offered as
  // a roll: its title gives the parser's reason, and a click on it never
  // falls through to the attack. The click is handed to the table, which
  // says why it cannot roll it and sends nothing (useTableRoll).
  const damageProblem = onRollDamage && attack.damageRoll ? diceExpressionProblem(attack.damageRoll) : null;
  const rollsDamage = !!onRollDamage && !!attack.damageRoll && damageProblem === null;

  const handleDamageClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onRollDamage && attack.damageRoll) onRollDamage(attack.damageRoll, damagePurpose(attack.name));
  };

  return (
    <div
      className={`p-3 bg-ink/5 border border-ink/10 rounded-lg transition-colors group ${
        isClickable ? 'cursor-pointer hover:not-has-[[data-not-a-roll]:hover]:bg-accent/10 hover:not-has-[[data-not-a-roll]:hover]:border-accent/30 select-none [-webkit-touch-callout:none]' : 'hover:bg-ink/10'
      }`}
      onClick={isClickable ? handleAttackClick : undefined}
      {...(isClickable ? rollTarget(attackExpr, attackRollPurpose, 'FIFTH_EDITION') : undefined)}
    >
      {/* Attack Name & Icon */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center space-x-2">
          {isSpell ? (
            <Zap className="w-5 h-5 text-accent-ink" />
          ) : (
            <Sword className="w-5 h-5 text-ink-secondary" />
          )}
          <span className="font-semibold text-ink">{attack.name}</span>
        </div>
        {isClickable && (
          <Dices className="w-4 h-4 text-accent-ink opacity-0 group-hover:not-group-has-[[data-not-a-roll]:hover]:opacity-60 [@media(hover:none)]:opacity-60 transition-opacity" />
        )}
      </div>

      {/* Attack Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
        {/* Attack Bonus */}
        <div>
          <span className="text-xs text-ink-muted">{t('sheet5e.attack')}</span>
          <div className="font-semibold text-accent-ink">
            {formatBonus(attack.attackBonus)}
          </div>
          <ItemEffectMark name={`${attack.name}, ${t('sheet5e.attack')}`} change={effective.attackBonus} format={formatBonus} />
        </div>

        {/* Damage — click separately to roll damage only */}
        <div
          className={rollsDamage ? 'cursor-pointer hover:text-danger-ink' : damageProblem ? 'cursor-default' : ''}
          onClick={onRollDamage && attack.damageRoll ? handleDamageClick : undefined}
          title={rollsDamage ? t('sheet5e.rollDamage', { roll: attack.damageRoll }) : undefined}
          {...(rollsDamage ? sheetRoll : undefined)}
          {...(damageProblem ? notARoll(damageProblem) : undefined)}
        >
          <span className="text-xs text-ink-muted">{t('sheet5e.damage')}</span>
          <div className="font-semibold text-ink-secondary">
            {attack.damageRoll}
          </div>
          <ItemEffectMark name={`${attack.name}, ${t('sheet5e.damage')}`} change={effective.damageRoll?.change} format={effective.damageRoll?.format} />
        </div>

        {/* Damage Type */}
        <div>
          <span className="text-xs text-ink-muted">{t('sheet5e.damageType')}</span>
          <div className="font-semibold text-ink-secondary capitalize">
            {sheetWord(i18n, 'damageTypes', attack.damageType ?? '')}
          </div>
        </div>

        {/* Range */}
        <div>
          <span className="text-xs text-ink-muted">{t('sheet5e.range')}</span>
          <div className="font-semibold text-ink-secondary">
            {attack.range != null ? t('sheet5e.feet', { feet: attack.range }) : '—'}
          </div>
        </div>
      </div>

      {/* Further damage lines — a versatile weapon's two-handed die, a spell's
          higher-level damage. Each rolls on its own, like the primary one. */}
      {(attack.additionalDamage ?? []).some((entry) => entry.damageRoll?.trim()) && (
        <div className="mt-2 space-y-1">
          {(attack.additionalDamage ?? [])
            .map((entry, place) => ({ entry, moved: effective.additionalDamage[place] }))
            .filter(({ entry }) => entry.damageRoll?.trim())
            .map(({ entry, moved }, idx) => {
              const roll = (entry.damageRoll ?? '').trim();
              const rollLabel = entry.label?.trim() || t('sheet5e.alternate');
              const label = entry.label?.trim() || t('sheet5e.alternate');
              const problem = onRollDamage ? diceExpressionProblem(roll) : null;
              const rollable = !!onRollDamage && problem === null;
              return (
                <div
                  key={idx}
                  className={`flex items-baseline gap-2 text-sm ${
                    rollable ? 'cursor-pointer hover:text-danger-ink' : problem ? 'cursor-default' : ''
                  }`}
                  onClick={
                    onRollDamage
                      ? (e) => {
                          e.stopPropagation();
                          onRollDamage(roll, damagePurpose(attack.name, rollLabel));
                        }
                      : undefined
                  }
                  title={rollable ? t('sheet5e.rollLabelled', { label, roll }) : undefined}
                  {...(problem ? notARoll(problem) : undefined)}
                  {...(rollable ? sheetRoll : undefined)}
                >
                  <span className="text-xs text-ink-muted">{label}</span>
                  <span className="font-semibold text-ink-secondary">{roll}</span>
                  <ItemEffectMark name={`${attack.name}, ${label}`} change={moved?.change} format={moved?.format} />
                  {entry.damageType && (
                    <span className="text-xs text-ink-muted capitalize">{sheetWord(i18n, 'damageTypes', entry.damageType)}</span>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* Properties */}
      {attack.properties && attack.properties.length > 0 && (
        <div className="mt-2">
          <div className="flex flex-wrap gap-1">
            {attack.properties.map((prop, idx) => (
              <span
                key={idx}
                className="px-2 py-0.5 text-xs bg-ink/15 text-ink-secondary rounded-full capitalize"
              >
                {sheetWord(i18n, 'weaponProperties', prop)}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Notes */}
      {attack.notes && (
        <div className="mt-2 text-xs text-ink-secondary italic">
          {attack.notes}
        </div>
      )}
    </div>
  );
};

/**
 * AttacksList - Displays all attacks
 */
export const AttacksList: React.FC<AttacksListProps> = ({ attacks, changeOf, onRollAttack, onRollDamage }) => {
  const { t } = useTranslation();
  if (!attacks || attacks.length === 0) {
    return (
      <div className="text-center py-8 text-ink-muted">
        {t('sheet5e.noAttacks')}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {attacks.map((attack, index) => (
        <AttackRow key={index} stored={attack} index={index} changeOf={changeOf} onRollAttack={onRollAttack} onRollDamage={onRollDamage} />
      ))}
    </div>
  );
};
