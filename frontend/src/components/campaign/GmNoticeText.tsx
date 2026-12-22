/**
 * What a GM's notice says. One about an item given names the character that
 * got it, whom the server sends by id: a player may have several.
 */

import { useTranslation } from 'react-i18next';
import { useOptionalCampaign } from '@/contexts/CampaignContext';
import type { GmNotice } from '@/stores/gmNoticeStore';

export default function GmNoticeText({ notice }: { notice: Pick<GmNotice, 'text' | 'characterId' | 'item'> }) {
  const { t } = useTranslation();
  const characters = useOptionalCampaign()?.campaign?.characters;
  const { item, characterId, text } = notice;
  const name = item && characterId ? characters?.find((c) => c.id === characterId)?.name : undefined;
  if (!item || name === undefined) return <>{text}</>;
  return <>{t('gmNotice.received', { name, item: item.quantity === 1 ? item.name : `${item.name} ×${item.quantity}` })}</>;
}
