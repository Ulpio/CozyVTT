/**
 * What a player reads of one item: its icon, name and weight, and, for an item
 * of the campaign library, its rarity, its effects in sentences and the charges
 * left. The inventory shows it for the item opened, and the GM's item editor as
 * the preview of the item being written.
 */

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { describeEffect, rarityLabel } from '@/utils/itemEffectText';
import { ITEM_CHARGES, sharesCharges } from '@/utils/itemEffects';
import { kilograms } from '@/utils/weightUnit';
import type { CampaignItem } from '@/types/campaignItems';
import type { FifthEditionInventoryItem as InventoryItem } from '@/types/game-systems';
import ItemIcon from './ItemIcon';

interface ItemDetailProps {
  item: InventoryItem;
  /** What the library has of it; `'removed'` when it no longer does, undefined for an item of no library. */
  library?: Pick<CampaignItem, 'icon' | 'rarity' | 'effects'> | 'removed';
  showWeight: boolean;
  /** It is in no slot and lacks the attunement it asks for. */
  attuneToo: boolean;
  onClose?: () => void;
  /** Under the text: where it is used, what was answered, the actions. */
  children?: ReactNode;
}

export function ItemDetail({ item, library, showWeight, attuneToo, onClose, children }: ItemDetailProps) {
  const { t, i18n } = useTranslation();
  const number = (n: number) => n.toLocaleString(i18n.language, { maximumFractionDigits: 2 });
  const found = library && library !== 'removed' ? library : undefined;
  const shared = found?.effects.find(({ limit }) => sharesCharges(limit));
  return (
    <div className="space-y-2 rounded-lg border border-ink/20 bg-paper p-3">
      <div className="flex items-center gap-2">
        <ItemIcon item={item} icon={found?.icon} size={40} />
        <span className="min-w-0 font-semibold text-ink wrap-break-word">{t('inventoryPanel.quantity', { count: item.quantity ?? 1, name: item.name })}</span>
        {onClose && <button type="button" onClick={onClose} className="ml-auto text-sm text-ink-muted hover:text-ink">{t('inventoryPanel.close')}</button>}
      </div>
      {showWeight && item.weight != null && <p className="text-sm text-ink-secondary">{t('inventoryPanel.weight', { kg: number(kilograms(item.weight * (item.quantity ?? 1))) })}</p>}
      {library === 'removed' && <p className="text-sm italic text-ink-muted">{t('inventoryPanel.libraryRemoved')}</p>}
      {found && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-spirit-ink">{rarityLabel(found.rarity, t)}</p>
          {found.effects.length > 0 && (
            <ul className="space-y-1 text-sm text-ink">
              {found.effects.map((effect) => (
                <li key={effect.id}>
                  <span>{describeEffect(effect, t)}</span>
                  {effect.limit.kind === 'charges' && !sharesCharges(effect.limit) && (
                    <span className="ml-2 text-xs font-semibold text-brand-ink">
                      {t('inventoryPanel.charges', {
                        left: Math.max(0, effect.limit.max - (item.effectUses?.[effect.id] ?? 0)),
                        max: effect.limit.max,
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {shared?.limit.kind === 'charges' && (
            <p className="text-xs font-semibold text-brand-ink">
              {t('inventoryPanel.itemCharges', { left: Math.max(0, shared.limit.max - (item.effectUses?.[ITEM_CHARGES] ?? 0)), max: shared.limit.max })}
            </p>
          )}
        </div>
      )}
      {item.notes && <p className="text-sm text-ink-muted">{item.notes}</p>}
      {attuneToo && <p className="text-sm text-ink-secondary">{t('inventoryPanel.attuneToo')}</p>}
      {children}
    </div>
  );
}

export default ItemDetail;
