import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useOptionalCampaign } from '@/contexts/CampaignContext';
import { queryKeys } from '@/hooks/queries';
import type { Campaign } from '@/types';

/**
 * Whether the viewer is the GM of a campaign: as its table says when it is the
 * one open, else as the list of campaigns already loaded does (the Characters
 * page loads it with the characters). False while neither knows.
 */
export function useIsCampaignGm(campaignId: string | null | undefined): boolean {
  const table = useOptionalCampaign();
  const client = useContext(QueryClientContext);
  if (!campaignId) return false;
  if (table?.campaign?.id === campaignId) return table.userRole === 'GM';
  return client?.getQueryData<Campaign[]>(queryKeys.campaigns)?.find((c) => c.id === campaignId)?.userRole === 'GM';
}
