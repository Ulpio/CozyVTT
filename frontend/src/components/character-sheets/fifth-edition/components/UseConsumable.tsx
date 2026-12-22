/**
 * "Use" on a consumable of the backpack, at an open table: it picks the use for
 * the character's token on the map being played, as the action bar does, and
 * the sheet is left for the map, where the target is chosen. What it can do and
 * why it cannot come from the server's list. Outside the campaign's table
 * nothing is drawn.
 */

import { useTranslation } from 'react-i18next';
import { useOptionalCampaign } from '@/contexts/CampaignContext';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { useGameStore } from '@/stores/gameStore';
import { pickAction } from '@/stores/actionStore';
import { chooseBarActor } from '@/components/campaign/actionBar/useBarActor';
import { useActionList, useCombatKey } from '@/components/campaign/actionBar/useActionOptions';
import { usedEntryId } from '@/components/campaign/actionBar/itemOptions';
import { gateFor } from '@/components/campaign/actionBar/turnGate';
import ReasonButton from '@/components/campaign/actionBar/ReasonButton';
import type { Token } from '@/types';
import type { ActionOption } from '@/types/actions';
import type { CharacterHpInfo } from '@/utils/characterHp';
import type { FifthEditionInventoryItem } from '@/types/game-systems';

interface UseConsumableProps {
  characterId: string;
  campaignId?: string | null;
  item: FifthEditionInventoryItem;
  /** The hit points on the sheet, for where the table has none newer. */
  hp?: CharacterHpInfo | null;
  /** The use was picked: the sheet gives way to the map. */
  onUse?: () => void;
}

const BUTTON = 'min-h-9 rounded-cozy border border-brand/40 bg-brand/10 px-3 text-sm font-medium text-brand-ink';

export default function UseConsumable(props: UseConsumableProps) {
  const table = useOptionalCampaign();
  const connected = !!useOptionalWebSocket()?.socket;
  const campaign = table?.campaign;
  if (!connected || !campaign || campaign.id !== props.campaignId || campaign.gameSystem !== 'FIFTH_EDITION') return null;
  if (table.userRole !== 'GM' && table.userRole !== 'PLAYER') return null;
  return <AtTheTable {...props} campaignId={campaign.id} mapId={table.currentMap?.id} isGm={table.userRole === 'GM'} />;
}

function AtTheTable({ characterId, campaignId, item, hp, onUse, mapId, isGm }: UseConsumableProps & { campaignId: string; mapId: string | undefined; isGm: boolean }) {
  const { t } = useTranslation();
  // The character's token on the map; of several, the one selected.
  const token = useGameStore((s): Token | undefined => {
    if (!mapId || s.tokensMapId !== mapId) return undefined;
    const own = s.tokenOrder.map((id) => s.tokens[id]).filter((tk) => tk?.characterId === characterId);
    return own.find((tk) => tk.id === s.selectedTokenId) ?? own[0];
  });
  const tableHp = useGameStore((s): CharacterHpInfo | undefined => s.characterHp[characterId]);
  const { options, combat } = useActionList(mapId, token?.id ?? null, `${item.quantity ?? 1}|${useCombatKey()}`);

  if (!token) return <ReasonButton disabled reason={t('inventoryPanel.notOnMap')} title={t('inventoryPanel.notOnMap')} className={`${BUTTON} cursor-not-allowed opacity-50`}>{t('inventoryPanel.use')}</ReasonButton>;

  const mine = options.filter((option) => usedEntryId(option) === item.id);
  const uses = mine.filter((option) => !option.source);
  const label = (option: ActionOption) => {
    if (option.source) return t('inventoryPanel.castFrom', { name: option.name });
    if (uses.length === 1) return t('inventoryPanel.use');
    return t(option.cost === 'bonus' ? 'inventoryPanel.useBonus' : option.cost === 'reaction' ? 'inventoryPanel.useReaction' : 'inventoryPanel.useAction');
  };
  const use = (option: ActionOption) => {
    // The bar drops an action picked for anyone but its own character.
    if (isGm) useGameStore.getState().selectToken(token.id);
    else chooseBarActor(campaignId, token.id);
    pickAction(token, option, tableHp ?? hp ?? null);
    onUse?.();
  };
  return (
    <>
      {mine.map((option) => {
        const why = gateFor(option, combat, t);
        return (
          <ReasonButton key={option.id} disabled={why !== undefined} reason={why} title={why} onClick={() => use(option)} className={`${BUTTON} ${why === undefined ? 'hover:bg-brand/20' : 'cursor-not-allowed opacity-50'}`}>
            {label(option)}
          </ReasonButton>
        );
      })}
    </>
  );
}
