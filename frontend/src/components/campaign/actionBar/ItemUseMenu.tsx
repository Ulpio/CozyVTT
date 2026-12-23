// ============================================
// The items the actor can use, and the spells its items let it cast, at the
// top of the "Items" menu: one row each, with what it does in a sentence, what
// is left of it and, when it is off, why. What a use does and whether it can
// be used now come from the server's list.
// ============================================

import { useTranslation } from 'react-i18next';
import type { ActionCombatTurn, ActionOption } from '@/types/actions';
import type { FifthEditionInventoryItem } from '@/types/game-systems';
import type { CampaignItemLookup } from '@/hooks/useCampaignItems';
import ItemIcon from '@/components/character-sheets/fifth-edition/components/ItemIcon';
import { sharesCharges } from '@/utils/itemEffects';
import { describeEffect } from '@/utils/itemEffectText';
import ActionButton from './ActionButton';
import { usedEntryId } from './itemOptions';
import { spellDetail } from './optionDetail';
import { gateFor } from './turnGate';

interface ItemUseMenuProps {
  options: ActionOption[];
  inventory: FifthEditionInventoryItem[];
  library: Record<string, CampaignItemLookup>;
  combat?: ActionCombatTurn;
  onUse: (option: ActionOption) => void;
}

export default function ItemUseMenu({ options, inventory, library, combat, onUse }: ItemUseMenuProps) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-2">
      {options.map((option) => {
        const why = gateFor(option, combat, t);
        const item = inventory.find((i) => i.id === usedEntryId(option));
        const found = item?.campaignItemId ? library[item.campaignItemId] : undefined;
        const known = found && found !== 'removed' ? found : undefined;
        const shared = option.effects?.find(({ effect }) => sharesCharges(effect.limit));
        return (
          <li key={option.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <ActionButton menu disabled={why !== undefined} title={why} detail={spellDetail(option, t)} onClick={() => onUse(option)}>
              <span className="flex min-w-0 items-center gap-1.5">
                {item && <ItemIcon item={item} icon={known?.icon} size={24} />}
                <span className="min-w-0 truncate">{option.source ? t('actionBar.itemSpell', { name: option.name, item: option.source.itemName }) : option.name}</span>
              </span>
            </ActionButton>
            <div className="min-w-48 flex-1 text-sm text-ink-secondary">
              {option.effects?.map(({ key, effect, usesLeft }) => (
                <p key={key} className="wrap-break-word">
                  {describeEffect(effect, t)}
                  {effect.limit.kind === 'charges' && !sharesCharges(effect.limit) && usesLeft !== null && (
                    <span className="ml-2 text-xs font-semibold text-brand-ink">{t('inventoryPanel.charges', { left: usesLeft, max: effect.limit.max })}</span>
                  )}
                </p>
              ))}
              {shared?.effect.limit.kind === 'charges' && shared.usesLeft !== null && (
                <p className="text-xs font-semibold text-brand-ink">{t('inventoryPanel.itemCharges', { left: shared.usesLeft, max: shared.effect.limit.max })}</p>
              )}
              {known?.kind === 'consumable' && <p className="text-xs font-semibold text-brand-ink">{t('actionBar.itemQuantity', { count: item?.quantity ?? 1 })}</p>}
              {why && <p className="text-ink-muted">{why}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
