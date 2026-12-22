/** "Limite": how often the effect may happen. */

import { useTranslation } from 'react-i18next';
import type { EffectLimit } from '@/utils/itemEffects';
import { LIMITS, defaultLimit } from './effectShapes';
import { NumberField, PartLine, SelectField } from './effectFields';

interface LimitPartProps {
  value: EffectLimit;
  onChange: (value: EffectLimit) => void;
  /** The limits the effect's action can have. */
  offered: readonly EffectLimit['kind'][];
}

export default function LimitPart({ value, onChange, offered }: LimitPartProps) {
  const { t } = useTranslation();
  return (
    <PartLine>
      <SelectField
        label={t('items.editor.limit')}
        value={value.kind}
        options={offered}
        known={LIMITS}
        labelOf={(kind) => t(`items.editor.limitKind.${kind}`)}
        onChange={(kind) => onChange(defaultLimit(kind))}
      />
      {value.kind === 'charges' && (
        <>
          <NumberField label={t('items.editor.max')} value={value.max} min={1} max={20} onChange={(max) => onChange({ ...value, max: max ?? 1 })} />
          <SelectField
            label={t('items.editor.recharge')}
            value={value.recharge}
            options={['short', 'long', 'none'] as const}
            labelOf={(r) => t(`items.editor.rechargeOption.${r}`)}
            onChange={(recharge) => onChange({ ...value, recharge })}
          />
        </>
      )}
      {value.kind === 'oncePerRest' && (
        <SelectField
          label={t('items.editor.rest')}
          value={value.rest}
          options={['short', 'long'] as const}
          labelOf={(rest) => t(`items.editor.restOption.${rest}`)}
          onChange={(rest) => onChange({ kind: 'oncePerRest', rest })}
        />
      )}
    </PartLine>
  );
}
