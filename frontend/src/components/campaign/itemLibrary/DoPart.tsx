/** "Faz": what the effect does. The menus offer what can happen at the chosen moment (neverApplies.ts). */

import { useTranslation } from 'react-i18next';
import { ABILITIES, type AbilityKey, type EffectAction, type EffectTrigger } from '@/utils/itemEffects';
import { actionName } from '@/utils/itemEffectText';
import { ACTIONS, BONUS_TARGETS, CONDITIONS, SKILLS } from './effectShapes';
import { DAMAGE_TYPES } from '@/constants/damageTypes';
import { isDice, isHealAmount } from './effectProblem';
import { ROLL_ON, offeredActions, offeredBonusTargets, offeredRollOn, startingAction } from './neverApplies';
import { DistanceField, NumberField, PartLine, SelectField, TextField } from './effectFields';
import CompendiumPicker from './CompendiumPicker';

interface DoPartProps {
  value: EffectAction;
  when: EffectTrigger;
  onChange: (value: EffectAction) => void;
  campaignId: string;
}

type Of<K extends EffectAction['do']> = Extract<EffectAction, { do: K }>;

export default function DoPart({ value, when, onChange, campaignId }: DoPartProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <PartLine>
        <SelectField
          label={t('items.editor.do')}
          value={value.do}
          options={offeredActions(when)}
          known={ACTIONS}
          labelOf={(kind) => actionName(kind, when, t)}
          onChange={(kind) => onChange(startingAction(kind, when))}
        />
        <ActionFields value={value} when={when} onChange={onChange} />
      </PartLine>
      {value.do === 'grantSpell' && (
        <GrantSpellFields value={value} onChange={onChange} campaignId={campaignId} />
      )}
      {value.do === 'note' && (
        <TextField label={t('items.editor.note')} value={value.text} maxLength={1000} multiline onChange={(text) => onChange({ ...value, text })} />
      )}
    </div>
  );
}

/** Ability (or "all") and skill (or "all"), the optional narrowing of a bonus or a roll mode. */
function useNarrowing() {
  const { t } = useTranslation();
  const ability = (current: AbilityKey | undefined, set: (a: AbilityKey | undefined) => void) => (
    <SelectField
      label={t('items.editor.ability')}
      value={current ?? ''}
      options={ABILITIES}
      labelOf={(a) => t(`items.ability.${a}`)}
      emptyLabel={t('items.editor.allAbilities')}
      onChange={set}
      onEmpty={() => set(undefined)}
    />
  );
  const skill = (current: string | undefined, set: (s: string | undefined) => void) => (
    <SelectField
      label={t('items.editor.skill')}
      value={(current ?? '') as (typeof SKILLS)[number] | ''}
      options={SKILLS}
      labelOf={(s) => t(`items.skill.${s}`)}
      emptyLabel={t('items.editor.allSkills')}
      onChange={set}
      onEmpty={() => set(undefined)}
    />
  );
  return { ability, skill };
}

function ActionFields({ value, when, onChange }: { value: EffectAction; when: EffectTrigger; onChange: (value: EffectAction) => void }) {
  const { t } = useTranslation();
  const narrowing = useNarrowing();
  const damageType = (current: string, set: (type: string) => void) => (
    <SelectField
      label={t('items.editor.damageType')}
      value={current as (typeof DAMAGE_TYPES)[number]}
      options={DAMAGE_TYPES}
      labelOf={(type) => t(`items.damageType.${type}`)}
      onChange={set}
    />
  );
  const condition = (current: string, set: (c: string) => void) => (
    <SelectField
      label={t('items.editor.condition')}
      value={current as (typeof CONDITIONS)[number]}
      options={CONDITIONS}
      labelOf={(c) => t(`items.condition.${c}`)}
      onChange={set}
    />
  );

  switch (value.do) {
    case 'bonus': {
      const bonus: Of<'bonus'> = value;
      return (
        <>
          <SelectField
            label={t('items.editor.bonusTo')}
            value={bonus.to}
            options={offeredBonusTargets(when)}
            known={BONUS_TARGETS}
            labelOf={(to) => t(`items.editor.bonusToOption.${to}`)}
            onChange={(to) => onChange({ do: 'bonus', to, amount: bonus.amount })}
          />
          <NumberField label={t('items.editor.amount')} value={bonus.amount} min={-10} max={10} onChange={(amount) => onChange({ ...bonus, amount: amount ?? 0 })} />
          {bonus.to === 'save' &&
            narrowing.ability(bonus.ability, (ability) => onChange(ability ? { ...bonus, ability } : { do: 'bonus', to: 'save', amount: bonus.amount }))}
          {bonus.to === 'skill' &&
            narrowing.skill(bonus.skill, (skill) => onChange(skill ? { ...bonus, skill } : { do: 'bonus', to: 'skill', amount: bonus.amount }))}
        </>
      );
    }
    case 'extraDamage':
      return (
        <>
          <TextField label={t('items.editor.dice')} value={value.dice} maxLength={12} placeholder="1d4" error={isDice(value.dice) ? undefined : t('items.editor.diceError')} onChange={(dice) => onChange({ ...value, dice })} />
          {damageType(value.damageType, (type) => onChange({ ...value, damageType: type }))}
        </>
      );
    case 'damageDefense':
      return (
        <>
          <SelectField
            label={t('items.editor.defense')}
            value={value.defense}
            options={['resistance', 'immunity', 'vulnerability'] as const}
            labelOf={(d) => t(`items.editor.defenseOption.${d}`)}
            onChange={(defense) => onChange({ ...value, defense })}
          />
          {damageType(value.damageType, (type) => onChange({ ...value, damageType: type }))}
        </>
      );
    case 'conditionImmunity':
      return condition(value.condition, (c) => onChange({ ...value, condition: c }));
    case 'rollMode': {
      const roll: Of<'rollMode'> = value;
      return (
        <>
          <SelectField
            label={t('items.editor.mode')}
            value={roll.mode}
            options={['advantage', 'disadvantage'] as const}
            labelOf={(mode) => t(`items.editor.modeOption.${mode}`)}
            onChange={(mode) => onChange({ ...roll, mode })}
          />
          <SelectField
            label={t('items.editor.rollOn')}
            value={roll.on}
            options={offeredRollOn(when)}
            known={ROLL_ON}
            labelOf={(on) => t(`items.editor.rollOnOption.${on}`)}
            onChange={(on) => onChange({ do: 'rollMode', mode: roll.mode, on })}
          />
          {roll.on === 'save' &&
            narrowing.ability(roll.ability, (ability) => onChange(ability ? { ...roll, ability } : { do: 'rollMode', mode: roll.mode, on: 'save' }))}
          {roll.on === 'skill' &&
            narrowing.skill(roll.skill, (skill) => onChange(skill ? { ...roll, skill } : { do: 'rollMode', mode: roll.mode, on: 'skill' }))}
        </>
      );
    }
    case 'applyCondition':
      return <ApplyConditionFields value={value} onChange={onChange} condition={condition} />;
    case 'heal':
      return (
        <>
          <TextField label={t('items.editor.heal')} value={value.amount} maxLength={12} placeholder="1d6+2" error={isHealAmount(value.amount) ? undefined : t('items.editor.healError')} onChange={(amount) => onChange({ ...value, amount })} />
          <label className="flex items-center gap-1 text-[10px] text-stone-gray">
            <input type="checkbox" checked={value.temporary} onChange={(e) => onChange({ ...value, temporary: e.target.checked })} />
            {t('items.editor.temporary')}
          </label>
        </>
      );
    case 'ability':
      return (
        <>
          <SelectField
            label={t('items.editor.ability')}
            value={value.ability}
            options={ABILITIES}
            labelOf={(a) => t(`items.ability.${a}`)}
            onChange={(ability) => onChange({ ...value, ability })}
          />
          <SelectField
            label={t('items.editor.abilityMode')}
            value={value.mode}
            options={['set', 'add'] as const}
            labelOf={(mode) => t(`items.editor.abilityModeOption.${mode}`)}
            onChange={(mode) => onChange({ ...value, mode })}
          />
          <NumberField label={t('items.editor.amount')} value={value.value} min={1} max={30} onChange={(n) => onChange({ ...value, value: n ?? 1 })} />
        </>
      );
    case 'speed':
      return <DistanceField label={t('items.editor.amount')} value={value.amount} min={-60} max={120} onChange={(amount) => onChange({ ...value, amount })} />;
    case 'critRange':
      return (
        <SelectField
          label={t('items.editor.critMin')}
          value={String(value.min) as '18' | '19'}
          options={['19', '18'] as const}
          labelOf={(min) => `${min}–20`}
          onChange={(min) => onChange({ do: 'critRange', min: min === '18' ? 18 : 19 })}
        />
      );
    case 'critImmunity':
    case 'grantSpell':
    case 'note':
      return null;
  }
}

/** "fixed or the wearer's" for a DC or an attack bonus. */
function WearerOrNumber({ label, value, onChange, min, max, start }: {
  label: string;
  value: number | 'wearer';
  onChange: (value: number | 'wearer') => void;
  min: number;
  max: number;
  /** The fixed value offered when the GM switches from the wearer's. */
  start: number;
}) {
  const { t } = useTranslation();
  return (
    <>
      <SelectField
        label={label}
        value={value === 'wearer' ? 'wearer' : 'fixed'}
        options={['wearer', 'fixed'] as const}
        labelOf={(o) => t(o === 'wearer' ? 'items.editor.dcWearer' : 'items.editor.dcFixed')}
        onChange={(o) => onChange(o === 'wearer' ? 'wearer' : start)}
      />
      {value !== 'wearer' && <NumberField label={t('items.editor.amount')} value={value} min={min} max={max} onChange={(n) => onChange(n ?? min)} />}
    </>
  );
}

function ApplyConditionFields({ value, onChange, condition }: {
  value: Of<'applyCondition'>;
  onChange: (value: EffectAction) => void;
  condition: (current: string, set: (c: string) => void) => React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      {condition(value.condition, (c) => onChange({ ...value, condition: c }))}
      <NumberField
        label={t('items.editor.rounds')}
        value={value.rounds}
        min={1}
        max={100}
        optional
        onChange={(rounds) => {
          const { rounds: _drop, ...rest } = value;
          onChange(rounds === undefined ? rest : { ...rest, rounds });
        }}
      />
      <label className="flex items-center gap-1 text-[10px] text-stone-gray">
        <input
          type="checkbox"
          checked={value.save !== undefined}
          onChange={(e) => {
            const { save: _drop, ...rest } = value;
            onChange(e.target.checked ? { ...rest, save: { ability: 'con', dc: 'wearer' } } : rest);
          }}
        />
        {t('items.editor.withSave')}
      </label>
      {value.save && (
        <>
          <SelectField
            label={t('items.editor.ability')}
            value={value.save.ability}
            options={ABILITIES}
            labelOf={(a) => t(`items.ability.${a}`)}
            onChange={(ability) => onChange({ ...value, save: { ...value.save!, ability } })}
          />
          <WearerOrNumber label={t('items.editor.dc')} value={value.save.dc} min={1} max={40} start={13} onChange={(dc) => onChange({ ...value, save: { ...value.save!, dc } })} />
        </>
      )}
    </>
  );
}

function GrantSpellFields({ value, onChange, campaignId }: { value: Of<'grantSpell'>; onChange: (value: EffectAction) => void; campaignId: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <CompendiumPicker
        label={t('items.editor.spell')}
        type="spell"
        campaignId={campaignId}
        value={value.spell.slug ? value.spell : null}
        onChange={(spell) => onChange({ ...value, spell: spell ?? { bookId: '', slug: '', name: '' } })}
      />
      <PartLine>
        <WearerOrNumber label={t('items.editor.dc')} value={value.dc ?? 'wearer'} min={1} max={40} start={13} onChange={(dc) => onChange({ ...value, dc })} />
        <WearerOrNumber
          label={t('items.editor.attackBonus')}
          value={value.attackBonus ?? 'wearer'}
          min={-10}
          max={30}
          start={5}
          onChange={(attackBonus) => onChange({ ...value, attackBonus })}
        />
        <NumberField label={t('items.editor.chargeCost')} value={value.chargeCost} min={0} max={20} onChange={(n) => onChange({ ...value, chargeCost: n ?? 0 })} />
      </PartLine>
    </div>
  );
}
