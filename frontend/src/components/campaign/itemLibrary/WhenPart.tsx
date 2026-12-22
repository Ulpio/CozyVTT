/** "Quando": what sets the effect off. */

import { useTranslation } from 'react-i18next';
import type { EffectTrigger } from '@/utils/itemEffects';
import { SCOPES, TRIGGERS, defaultTrigger } from './effectShapes';
import { DAMAGE_TYPES } from '@/constants/damageTypes';
import { NumberField, PartLine, SelectField, TextField } from './effectFields';

interface WhenPartProps {
  value: EffectTrigger;
  onChange: (value: EffectTrigger) => void;
  /** The moments the effect's action is read at. */
  offered: readonly EffectTrigger['on'][];
}

export default function WhenPart({ value, onChange, offered }: WhenPartProps) {
  const { t } = useTranslation();
  return (
    <PartLine>
      <SelectField
        label={t('items.editor.when')}
        value={value.on}
        options={offered}
        known={TRIGGERS}
        labelOf={(on) => t(`items.editor.whenOn.${on}`)}
        onChange={(on) => onChange(defaultTrigger(on))}
      />
      {(value.on === 'attack' || value.on === 'hit' || value.on === 'crit') && (
        <SelectField
          label={t('items.editor.scope')}
          value={value.scope}
          options={SCOPES}
          labelOf={(scope) => t(`items.editor.scopeOption.${scope}`)}
          onChange={(scope) => onChange({ ...value, scope })}
        />
      )}
      {value.on === 'castSpell' && (
        <>
          <TextField
            label={t('items.editor.school')}
            value={value.school ?? ''}
            onChange={(school) => {
              const { school: _drop, ...rest } = value;
              onChange(school.trim() ? { ...rest, school } : rest);
            }}
          />
          <SelectField
            label={t('items.editor.damageType')}
            value={(value.damageType ?? '') as (typeof DAMAGE_TYPES)[number] | ''}
            options={DAMAGE_TYPES}
            labelOf={(type) => t(`items.damageType.${type}`)}
            emptyLabel={t('items.editor.any')}
            onChange={(damageType) => onChange({ ...value, damageType })}
            onEmpty={() => {
              const { damageType: _drop, ...rest } = value;
              onChange(rest);
            }}
          />
          <NumberField
            label={t('items.editor.minLevel')}
            value={value.minLevel}
            min={0}
            max={9}
            optional
            onChange={(minLevel) => {
              const { minLevel: _drop, ...rest } = value;
              onChange(minLevel === undefined ? rest : { ...rest, minLevel });
            }}
          />
        </>
      )}
      {value.on === 'rest' && (
        <SelectField
          label={t('items.editor.rest')}
          value={value.rest}
          options={['short', 'long'] as const}
          labelOf={(rest) => t(`items.editor.restOption.${rest}`)}
          onChange={(rest) => onChange({ on: 'rest', rest })}
        />
      )}
      {value.on === 'use' && (
        <SelectField
          label={t('items.editor.cost')}
          value={value.cost}
          options={['action', 'bonus', 'reaction'] as const}
          labelOf={(cost) => t(`items.editor.costOption.${cost}`)}
          onChange={(cost) => onChange({ on: 'use', cost })}
        />
      )}
    </PartLine>
  );
}
