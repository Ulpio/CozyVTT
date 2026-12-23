/** "Quando": what sets the effect off. Every moment is offered; the row fits what the effect does to it. */

import { useTranslation } from 'react-i18next';
import type { EffectTrigger } from '@/utils/itemEffects';
import { SCOPES, TRIGGERS, defaultTrigger } from './effectShapes';
import { DAMAGE_TYPES } from '@/constants/damageTypes';
import { SPELL_SCHOOLS, spellSchool, type SpellSchool } from '@/utils/spellSchools';
import { NumberField, PartLine, SelectField } from './effectFields';

interface WhenPartProps {
  value: EffectTrigger;
  onChange: (value: EffectTrigger) => void;
}

export default function WhenPart({ value, onChange }: WhenPartProps) {
  const { t } = useTranslation();
  return (
    <PartLine>
      <SelectField
        label={t('items.editor.when')}
        value={value.on}
        options={TRIGGERS}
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
          <SelectField
            label={t('items.editor.school')}
            value={(value.school === undefined ? '' : spellSchool(value.school) ?? value.school) as SpellSchool | ''}
            options={SPELL_SCHOOLS}
            labelOf={(school) => t(`items.school.${school}`)}
            emptyLabel={t('items.editor.any')}
            onChange={(school) => onChange({ ...value, school })}
            onEmpty={() => {
              const { school: _drop, ...rest } = value;
              onChange(rest);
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
