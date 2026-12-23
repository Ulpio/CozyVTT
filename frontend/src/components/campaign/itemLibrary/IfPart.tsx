/** "Se": the conditions that must all hold; the list may be empty. */

import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import type { EffectAction, EffectCondition, EffectTrigger } from '@/utils/itemEffects';
import { conditionName } from '@/utils/itemEffectText';
import { CONDITIONS, CONDITION_KINDS, CREATURE_TYPES, defaultCondition } from './effectShapes';
import { DAMAGE_TYPES } from '@/constants/damageTypes';
import { DistanceField, PartLine, SelectField } from './effectFields';

const MAX_CONDITIONS = 10;

interface IfPartProps {
  value: EffectCondition[];
  /** The moment, which says who the other creature is. */
  when: EffectTrigger;
  /** What the effect does, which says it too. */
  action: EffectAction;
  onChange: (value: EffectCondition[]) => void;
}

export default function IfPart({ value, when, action, onChange }: IfPartProps) {
  const { t } = useTranslation();
  const set = (index: number, next: EffectCondition) => onChange(value.map((c, i) => (i === index ? next : c)));
  return (
    <div className="space-y-1">
      {value.length === 0 && <p className="text-[10px] text-stone-gray/70">{t('items.editor.if')}: {t('items.editor.noConditions')}</p>}
      {value.map((condition, index) => (
        <PartLine key={index}>
          <ConditionFields value={condition} when={when} action={action} onChange={(next) => set(index, next)} />
          <button
            type="button"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
            aria-label={t('items.editor.removeCondition')}
            title={t('items.editor.removeCondition')}
            className="p-1 text-stone-gray hover:text-danger-ink"
          >
            <X className="w-3 h-3" />
          </button>
        </PartLine>
      ))}
      {value.length < MAX_CONDITIONS && (
        <button
          type="button"
          onClick={() => onChange([...value, defaultCondition('targetConcentrating')])}
          className="text-[10px] text-brand-ink hover:text-brand-ink/80"
        >
          {t('items.editor.addCondition')}
        </button>
      )}
    </div>
  );
}

function ConditionFields({ value, when, action, onChange }: { value: EffectCondition; when: EffectTrigger; action: EffectAction; onChange: (value: EffectCondition) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <SelectField
        label={t('items.editor.if')}
        value={value.is}
        options={CONDITION_KINDS}
        labelOf={(is) => conditionName(is, when, action, t)}
        onChange={(is) => onChange(defaultCondition(is))}
      />
      {(value.is === 'targetHasCondition' || value.is === 'selfHasCondition') && (
        <SelectField
          label={t('items.editor.condition')}
          value={value.condition as (typeof CONDITIONS)[number]}
          options={CONDITIONS}
          labelOf={(c) => t(`items.condition.${c}`)}
          onChange={(condition) => onChange({ ...value, condition })}
        />
      )}
      {value.is === 'targetCreatureType' && (
        <SelectField
          label={t('items.editor.creatureType')}
          value={value.creatureType as (typeof CREATURE_TYPES)[number]}
          options={CREATURE_TYPES}
          labelOf={(c) => t(`items.creatureType.${c}`)}
          onChange={(creatureType) => onChange({ ...value, creatureType })}
        />
      )}
      {value.is === 'selfHp' && (
        <SelectField
          label={t('items.editor.band')}
          value={value.band}
          options={['full', 'belowHalf', 'zero'] as const}
          labelOf={(band) => t(`items.editor.bandOption.${band}`)}
          onChange={(band) => onChange({ ...value, band })}
        />
      )}
      {value.is === 'rollMode' && (
        <SelectField
          label={t('items.editor.mode')}
          value={value.mode}
          options={['advantage', 'disadvantage'] as const}
          labelOf={(mode) => t(`items.editor.modeOption.${mode}`)}
          onChange={(mode) => onChange({ ...value, mode })}
        />
      )}
      {value.is === 'targetWithin' && (
        <DistanceField
          label={t('items.editor.distance')}
          value={value.feet}
          min={0}
          max={1000}
          onChange={(feet) => onChange({ ...value, feet })}
        />
      )}
      {value.is === 'damageType' && (
        <SelectField
          label={t('items.editor.damageType')}
          value={value.damageType as (typeof DAMAGE_TYPES)[number]}
          options={DAMAGE_TYPES}
          labelOf={(type) => t(`items.damageType.${type}`)}
          onChange={(damageType) => onChange({ ...value, damageType })}
        />
      )}
    </>
  );
}
