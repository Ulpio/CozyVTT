/** "Limite": how often the effect may happen. */

import { useTranslation } from 'react-i18next';
import type { EffectLimit } from '@/utils/itemEffects';
import { LIMIT_CHOICES, defaultLimit, fromItemCharges, limitChoice, type ItemCharges } from './effectShapes';
import { NumberField, PartLine, SelectField } from './effectFields';

interface LimitPartProps {
  value: EffectLimit;
  onChange: (value: EffectLimit) => void;
  /** The limits the effect's action can have. */
  offered: readonly EffectLimit['kind'][];
  /** The charges of the item, for an effect that spends them. */
  itemCharges: ItemCharges;
}

export default function LimitPart({ value, onChange, offered, itemCharges }: LimitPartProps) {
  const { t } = useTranslation();
  const choice = limitChoice(value);
  return (
    <PartLine>
      <SelectField
        label={t('items.editor.limit')}
        value={choice}
        options={LIMIT_CHOICES.filter((c) => offered.includes(c === 'itemCharges' ? 'charges' : c))}
        known={LIMIT_CHOICES}
        labelOf={(c) => t(`items.editor.limitKind.${c}`)}
        onChange={(c) => onChange(c === 'itemCharges' ? fromItemCharges(itemCharges) : defaultLimit(c))}
      />
      {value.kind === 'charges' && choice === 'charges' && (
        <ChargesFields value={value} onChange={(charges) => onChange({ kind: 'charges', ...charges })} />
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

/** How many charges, and when they come back. */
export function ChargesFields({ value: { max, recharge }, onChange }: { value: ItemCharges; onChange: (value: ItemCharges) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <NumberField label={t('items.editor.max')} value={max} min={1} max={20} onChange={(n) => onChange({ max: n ?? 1, recharge })} />
      <SelectField
        label={t('items.editor.recharge')}
        value={recharge}
        options={['short', 'long', 'none'] as const}
        labelOf={(r) => t(`items.editor.rechargeOption.${r}`)}
        onChange={(r) => onChange({ max, recharge: r })}
      />
    </>
  );
}
