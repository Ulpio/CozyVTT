/**
 * The GM's editor for one library item: its fields at the top, then its
 * effects (one EffectRow each), then save and cancel. A new item is created,
 * an existing one replaced whole (PUT), as the server takes it. While Save is
 * off, what is missing is written over it. The item as its player will read it
 * follows every change: after the effects on a narrow screen, and from `lg` up
 * in a column of its own that stays in view, with Save and Cancel under it.
 */

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import Button from '@/components/ui/Button';
import { ITEM_KINDS, RARITIES, sharesCharges, takesBaseWeapon, type ItemEffect, type LibraryItemKind, type Rarity } from '@/utils/itemEffects';
import { poundsToShown, shownToPounds } from '@/utils/weightUnit';
import ItemDetail from '@/components/character-sheets/fifth-edition/components/ItemDetail';
import { kindLabel, rarityLabel } from '@/utils/itemEffectText';
import type { BookRef, CampaignItem, CampaignItemInput } from '@/types/campaignItems';
import EffectRow from './EffectRow';
import IconPicker from './IconPicker';
import CompendiumPicker, { type PickedEntry } from './CompendiumPicker';
import { FieldError, PartLine } from './effectFields';
import { fromItemCharges, itemChargesOf, newEffect } from './effectShapes';
import { ChargesFields } from './LimitPart';
import { effectProblem } from './effectProblem';

const MAX_EFFECTS = 40;

interface ItemEditorProps {
  campaignId: string;
  /** The item being edited, or null for a new one. */
  item: CampaignItem | null;
  /** What a new item starts as: an example to finish. */
  start?: CampaignItemInput;
  /** Whether the campaign's inventories write the weight of an item. */
  showWeight: boolean;
  onSaved: (item: CampaignItem) => void;
  onCancel: () => void;
  /** Told whether there are changes that leaving would lose. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Told while a save is on the way, when leaving would hide how it ends. */
  onSavingChange?: (saving: boolean) => void;
}

/** A number box as a value: empty is none; anything else not a number ≥ 0 is invalid (NaN). */
function readAmount(text: string): number | undefined {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

const refOf = (entry: PickedEntry | null): BookRef | undefined => (entry ? { bookId: entry.bookId, slug: entry.slug } : undefined);

export default function ItemEditor({ campaignId, item, start, showWeight, onSaved, onCancel, onDirtyChange, onSavingChange }: ItemEditorProps) {
  const { t } = useTranslation();
  const ids = useId();
  const from = item ?? start;
  const [name, setName] = useState(from?.name ?? '');
  const [kind, setKind] = useState<LibraryItemKind>(from?.kind ?? 'other');
  const [rarity, setRarity] = useState<Rarity>(from?.rarity ?? 'common');
  const [requiresAttunement, setRequiresAttunement] = useState(from?.requiresAttunement ?? false);
  const [baseWeapon, setBaseWeapon] = useState<PickedEntry | null>(from?.baseWeaponRef ?? null);
  const [baseArmor, setBaseArmor] = useState<PickedEntry | null>(from?.baseArmorRef ?? null);
  const [weight, setWeight] = useState(from?.weight != null ? poundsToShown(from.weight) : '');
  const [value, setValue] = useState(from?.value != null ? String(from.value) : '');
  const [icon, setIcon] = useState(from?.icon ?? '');
  const [description, setDescription] = useState(from?.description ?? '');
  const [effects, setEffects] = useState<ItemEffect[]>(from?.effects ?? []);
  const [itemCharges, setItemCharges] = useState(() => itemChargesOf(from?.effects ?? []));
  /** An effect that spends the item's charges has them as they are now. */
  const withCharges = (effect: ItemEffect, charges = itemCharges): ItemEffect => (sharesCharges(effect.limit) ? { ...effect, limit: fromItemCharges(charges) } : effect);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const weightValue = readAmount(weight);
  const valueValue = readAmount(value);
  const weightError = Number.isNaN(weightValue) ? t('items.editor.weightError') : null;
  const valueError = Number.isNaN(valueValue) ? t('items.editor.valueError') : null;
  /** Why it cannot be saved, one sentence each. */
  const missing: string[] = [
    ...(name.trim() === '' ? [t('items.editor.nameMissing')] : []),
    ...(weightError ? [weightError] : []),
    ...(valueError ? [valueError] : []),
    ...effects.flatMap((effect, index) => {
      const problem = effectProblem(effect);
      return problem ? [t('items.editor.effectProblem', { n: index + 1, problem: t(`items.editor.problem.${problem}`) })] : [];
    }),
  ];
  const ready = missing.length === 0;

  // Everything the GM can change, as it stands; the first one is what the item came with.
  const now = JSON.stringify([
    name, kind, rarity, requiresAttunement, refOf(baseWeapon), refOf(baseArmor), weight, value, icon, description, effects,
  ]);
  const [atFirst] = useState(now);
  const dirty = now !== atFirst;
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const input = (): CampaignItemInput => {
    const baseWeaponRef = takesBaseWeapon(kind) ? refOf(baseWeapon) : undefined;
    const baseArmorRef = kind === 'armor' ? refOf(baseArmor) : undefined;
    return {
      name: name.trim(),
      ...(description.trim() ? { description } : {}),
      kind,
      rarity,
      requiresAttunement,
      ...(icon ? { icon } : {}),
      ...(weightValue !== undefined ? { weight: shownToPounds(weightValue) } : {}),
      ...(valueValue !== undefined ? { value: valueValue } : {}),
      ...(baseWeaponRef ? { baseWeaponRef } : {}),
      ...(baseArmorRef ? { baseArmorRef } : {}),
      effects,
    };
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    onSavingChange?.(true);
    setError(null);
    try {
      const result = item
        ? await api.updateCampaignItem(campaignId, item.id, input())
        : await api.createCampaignItem(campaignId, input());
      onSaved(result.item);
    } catch (err) {
      setError(apiErrorMessage(err) || t('items.editor.saveFailed'));
    } finally {
      setSaving(false);
      onSavingChange?.(false);
    }
  };

  const label = 'text-[10px] lg:text-xs text-stone-gray block mb-0.5';

  return (
    <form onSubmit={(e) => void save(e)} className="flex-1 min-h-0 overflow-y-auto bg-parchment/40 p-4 space-y-3 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-5 lg:space-y-0">
      <div className="space-y-3 min-w-0">
        <h3 className="text-xs font-semibold text-brand-ink uppercase tracking-wide">
          {item ? t('items.editor.editTitle') : t('items.editor.newTitle')}
        </h3>

        <div className="space-y-3 lg:grid lg:grid-cols-[2fr_1fr_1fr] lg:gap-2 lg:space-y-0">
          <div>
            <label htmlFor={`${ids}-name`} className={label}>{t('items.editor.name')}</label>
            <input id={`${ids}-name`} type="text" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className="input-cozy w-full text-sm" />
          </div>

          <div className="grid grid-cols-2 gap-2 lg:contents">
            <div>
              <label htmlFor={`${ids}-kind`} className={label}>{t('items.editor.kind')}</label>
              <select id={`${ids}-kind`} value={kind} onChange={(e) => setKind(e.target.value as LibraryItemKind)} className="input-cozy w-full text-xs">
                {ITEM_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k, t)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${ids}-rarity`} className={label}>{t('items.editor.rarity')}</label>
              <select id={`${ids}-rarity`} value={rarity} onChange={(e) => setRarity(e.target.value as Rarity)} className="input-cozy w-full text-xs">
                {RARITIES.map((r) => <option key={r} value={r}>{rarityLabel(r, t)}</option>)}
              </select>
            </div>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-ink">
          <input type="checkbox" checked={requiresAttunement} onChange={(e) => setRequiresAttunement(e.target.checked)} className="rounded-sm border-moss-green/30" />
          {t('items.editor.attunement')}
        </label>

        {takesBaseWeapon(kind) && (
          <div>
            <CompendiumPicker label={t('items.editor.baseWeapon')} type="weapon" campaignId={campaignId} value={baseWeapon} onChange={setBaseWeapon} />
            {kind === 'staff' && <p className="text-[10px] lg:text-xs text-stone-gray">{t('items.editor.staffBase')}</p>}
          </div>
        )}
        {kind === 'armor' && (
          <CompendiumPicker label={t('items.editor.baseArmor')} type="armor" campaignId={campaignId} value={baseArmor} onChange={setBaseArmor} />
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={`${ids}-weight`} className={label}>{t('items.editor.weight')}</label>
            <input id={`${ids}-weight`} type="text" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} aria-invalid={weightError ? true : undefined} aria-describedby={weightError ? `${ids}-weight-error` : undefined} className="input-cozy w-full text-xs" />
            {weightError && <FieldError id={`${ids}-weight-error`}>{weightError}</FieldError>}
          </div>
          <div>
            <label htmlFor={`${ids}-value`} className={label}>{t('items.editor.value')}</label>
            <input id={`${ids}-value`} type="text" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={valueError ? true : undefined} aria-describedby={valueError ? `${ids}-value-error` : undefined} className="input-cozy w-full text-xs" />
            {valueError && <FieldError id={`${ids}-value-error`}>{valueError}</FieldError>}
          </div>
        </div>

        <div className="space-y-3 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
          <IconPicker value={icon} onChange={setIcon} />

          <div>
            <label htmlFor={`${ids}-description`} className={label}>{t('items.editor.description')}</label>
            <textarea id={`${ids}-description`} value={description} rows={3} maxLength={4000} onChange={(e) => setDescription(e.target.value)} aria-describedby={`${ids}-description-hint`} className="input-cozy w-full text-xs resize-y lg:min-h-36" />
            <p id={`${ids}-description-hint`} className="text-[10px] lg:text-xs text-stone-gray">{t('items.editor.descriptionHint')}</p>
          </div>
        </div>

        <section className="space-y-2">
          <h4 className="text-[10px] font-semibold text-brand-ink uppercase tracking-wide">{t('items.editor.effects')}</h4>
          {effects.length === 0 && <p className="text-[10px] text-stone-gray/70">{t('items.editor.noEffects')}</p>}
          {effects.some(({ limit }) => sharesCharges(limit)) && (
            <div role="group" aria-label={t('items.editor.itemCharges')} className="rounded-cozy border border-moss-green/20 bg-paper-white/60 p-2 space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-brand-ink">{t('items.editor.itemCharges')}</span>
              <PartLine>
                <ChargesFields
                  value={itemCharges}
                  onChange={(charges) => {
                    setItemCharges(charges);
                    setEffects((list) => list.map((e) => withCharges(e, charges)));
                  }}
                />
              </PartLine>
              <p className="text-xs text-stone-gray">{t('items.editor.itemChargesHint')}</p>
            </div>
          )}
          {effects.map((effect, index) => (
            <EffectRow
              key={effect.id}
              effect={effect}
              number={index + 1}
              campaignId={campaignId}
              kind={kind}
              hasBaseWeapon={baseWeapon !== null}
              itemCharges={itemCharges}
              onChange={(next) => setEffects((list) => list.map((e) => (e.id === effect.id ? withCharges(next) : e)))}
              onRemove={() => setEffects((list) => list.filter((e) => e.id !== effect.id))}
            />
          ))}
          {effects.length < MAX_EFFECTS && (
            <button
              type="button"
              onClick={() => setEffects((list) => [...list, newEffect()])}
              className="text-xs text-brand-ink hover:text-brand-ink/80"
            >
              {t('items.editor.addEffect')}
            </button>
          )}
        </section>
      </div>

      <div className="space-y-3 lg:sticky lg:top-4 lg:flex lg:max-h-[calc(100dvh-6rem)] lg:flex-col">
        <section aria-labelledby={`${ids}-preview`} className="space-y-1 lg:min-h-24 lg:overflow-y-auto">
          <h4 id={`${ids}-preview`} className="text-[10px] font-semibold text-brand-ink uppercase tracking-wide">{t('items.editor.preview')}</h4>
          <ItemDetail
            item={{ name: name.trim() || t('items.editor.previewUnnamed'), quantity: 1, ...(weightValue !== undefined && !weightError ? { weight: shownToPounds(weightValue) } : {}) }}
            library={{ icon: icon || null, rarity, effects }}
            showWeight={showWeight}
            attuneToo={requiresAttunement}
          />
        </section>

        {error && <p role="alert" className="text-xs text-danger-ink bg-danger/10 rounded-sm px-2 py-1">{error}</p>}

        {!ready && (
          <div id={`${ids}-missing`} className="text-xs text-warning-ink lg:max-h-40 lg:shrink-0 lg:overflow-y-auto">
            <p className="font-medium">{t('items.editor.missingTitle')}</p>
            <ul className="list-disc pl-4">
              {missing.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          </div>
        )}

        <div className="flex gap-2 pt-1 lg:shrink-0">
          <Button type="submit" disabled={!ready || saving} aria-describedby={ready ? undefined : `${ids}-missing`} className="flex-1 text-xs py-2">
            {saving ? <><Loader2 className="w-3 h-3 animate-spin inline mr-1" />{t('items.editor.saving')}</> : t('items.editor.save')}
          </Button>
          <Button type="button" onClick={onCancel} disabled={saving} variant="secondary" className="text-xs py-2 px-4">{t('items.editor.cancel')}</Button>
        </div>
      </div>
    </form>
  );
}
