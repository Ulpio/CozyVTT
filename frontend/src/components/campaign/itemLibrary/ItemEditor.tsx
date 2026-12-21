/**
 * The GM's editor for one library item: its fields at the top, then its
 * effects (one EffectRow each), then save and cancel. A new item is created,
 * an existing one replaced whole (PUT), as the server takes it.
 */

import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import Button from '@/components/ui/Button';
import { ITEM_KINDS, RARITIES, type ItemEffect, type LibraryItemKind, type Rarity } from '@/utils/itemEffects';
import { kindLabel, rarityLabel } from '@/utils/itemEffectText';
import type { BookRef, CampaignItem, CampaignItemInput } from '@/types/campaignItems';
import EffectRow from './EffectRow';
import IconPicker from './IconPicker';
import CompendiumPicker, { type PickedEntry } from './CompendiumPicker';
import { effectIncomplete, newEffect } from './effectShapes';

const MAX_EFFECTS = 40;

interface ItemEditorProps {
  campaignId: string;
  /** The item being edited, or null for a new one. */
  item: CampaignItem | null;
  onSaved: (item: CampaignItem) => void;
  onCancel: () => void;
}

/** A number box as a value: empty is none; anything else not a number ≥ 0 is invalid (NaN). */
function readAmount(text: string): number | undefined {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

const refOf = (entry: PickedEntry | null): BookRef | undefined => (entry ? { bookId: entry.bookId, slug: entry.slug } : undefined);

export default function ItemEditor({ campaignId, item, onSaved, onCancel }: ItemEditorProps) {
  const { t } = useTranslation();
  const ids = useId();
  const [name, setName] = useState(item?.name ?? '');
  const [kind, setKind] = useState<LibraryItemKind>(item?.kind ?? 'other');
  const [rarity, setRarity] = useState<Rarity>(item?.rarity ?? 'common');
  const [requiresAttunement, setRequiresAttunement] = useState(item?.requiresAttunement ?? false);
  const [baseWeapon, setBaseWeapon] = useState<PickedEntry | null>(item?.baseWeaponRef ?? null);
  const [baseArmor, setBaseArmor] = useState<PickedEntry | null>(item?.baseArmorRef ?? null);
  const [weight, setWeight] = useState(item?.weight != null ? String(item.weight) : '');
  const [value, setValue] = useState(item?.value != null ? String(item.value) : '');
  const [icon, setIcon] = useState(item?.icon ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [effects, setEffects] = useState<ItemEffect[]>(item?.effects ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const weightValue = readAmount(weight);
  const valueValue = readAmount(value);
  const numbersOk = !Number.isNaN(weightValue) && !Number.isNaN(valueValue);
  const incomplete = effects.some(effectIncomplete);
  const ready = name.trim() !== '' && numbersOk && !incomplete;

  const input = (): CampaignItemInput => {
    const baseWeaponRef = kind === 'weapon' ? refOf(baseWeapon) : undefined;
    const baseArmorRef = kind === 'armor' ? refOf(baseArmor) : undefined;
    return {
      name: name.trim(),
      ...(description.trim() ? { description } : {}),
      kind,
      rarity,
      requiresAttunement,
      ...(icon ? { icon } : {}),
      ...(weightValue !== undefined ? { weight: weightValue } : {}),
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
    }
  };

  const label = 'text-[10px] text-stone-gray block mb-0.5';

  return (
    <form onSubmit={(e) => void save(e)} className="flex-1 min-h-0 overflow-y-auto bg-parchment/40 p-4 space-y-3">
      <h3 className="text-xs font-semibold text-brand-ink uppercase tracking-wide">
        {item ? t('items.editor.editTitle') : t('items.editor.newTitle')}
      </h3>

      <div>
        <label htmlFor={`${ids}-name`} className={label}>{t('items.editor.name')}</label>
        <input id={`${ids}-name`} type="text" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className="input-cozy w-full text-sm" />
      </div>

      <div className="grid grid-cols-2 gap-2">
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

      <label className="flex items-center gap-2 text-xs text-ink">
        <input type="checkbox" checked={requiresAttunement} onChange={(e) => setRequiresAttunement(e.target.checked)} className="rounded-sm border-moss-green/30" />
        {t('items.editor.attunement')}
      </label>

      {kind === 'weapon' && (
        <CompendiumPicker label={t('items.editor.baseWeapon')} type="weapon" campaignId={campaignId} value={baseWeapon} onChange={setBaseWeapon} />
      )}
      {kind === 'armor' && (
        <CompendiumPicker label={t('items.editor.baseArmor')} type="armor" campaignId={campaignId} value={baseArmor} onChange={setBaseArmor} />
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor={`${ids}-weight`} className={label}>{t('items.editor.weight')}</label>
          <input id={`${ids}-weight`} type="text" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} className="input-cozy w-full text-xs" />
        </div>
        <div>
          <label htmlFor={`${ids}-value`} className={label}>{t('items.editor.value')}</label>
          <input id={`${ids}-value`} type="text" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="input-cozy w-full text-xs" />
        </div>
      </div>

      <IconPicker value={icon} onChange={setIcon} />

      <div>
        <label htmlFor={`${ids}-description`} className={label}>{t('items.editor.description')}</label>
        <textarea id={`${ids}-description`} value={description} rows={3} maxLength={4000} onChange={(e) => setDescription(e.target.value)} className="input-cozy w-full text-xs resize-y" />
      </div>

      <section className="space-y-2">
        <h4 className="text-[10px] font-semibold text-brand-ink uppercase tracking-wide">{t('items.editor.effects')}</h4>
        {effects.length === 0 && <p className="text-[10px] text-stone-gray/70">{t('items.editor.noEffects')}</p>}
        {effects.map((effect, index) => (
          <EffectRow
            key={effect.id}
            effect={effect}
            number={index + 1}
            campaignId={campaignId}
            onChange={(next) => setEffects((list) => list.map((e) => (e.id === effect.id ? next : e)))}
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
        {incomplete && <p className="text-[10px] text-warning-ink">{t('items.editor.incomplete')}</p>}
      </section>

      {error && <p role="alert" className="text-xs text-danger-ink bg-danger/10 rounded-sm px-2 py-1">{error}</p>}

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={!ready || saving} className="flex-1 text-xs py-2">
          {saving ? <><Loader2 className="w-3 h-3 animate-spin inline mr-1" />{t('items.editor.saving')}</> : t('items.editor.save')}
        </Button>
        <Button type="button" onClick={onCancel} variant="secondary" className="text-xs py-2 px-4">{t('items.editor.cancel')}</Button>
      </div>
    </form>
  );
}
