// ============================================
// The map area with no map on screen: what to do about it. The GM creates
// the campaign's first map from here, or chooses one of those it has, and
// invites the first player; a player waits for the GM.
// ============================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Grid3x3, MapPin, Plus, UserPlus } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { Button } from '@/components/ui';
import InvitePlayerModal from './InvitePlayerModal';

export interface NoMapPanelProps {
  /** Opens the Create Map window, which the page holds. */
  onCreateMap?: () => void;
  /** Opens the Map Library. */
  onOpenMaps?: () => void;
}

export default function NoMapPanel({ onCreateMap, onOpenMaps }: NoMapPanelProps) {
  const { campaign, userRole } = useCampaign();
  const { t } = useTranslation();
  // A new key on each opening, as the window asks for; 0 before the first.
  const [inviteKey, setInviteKey] = useState(0);
  const [inviting, setInviting] = useState(false);

  const isGM = userRole === 'GM';
  const hasMaps = !!campaign?.maps?.length;
  const noPlayers = !campaign?.memberships?.some((m) => m.role === 'PLAYER');

  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="text-center">
        <Grid3x3 className="w-12 h-12 text-brand-ink/30 mx-auto mb-3" aria-hidden="true" />
        <p className="text-sm text-warm-gray mb-2">{t('mapView.noMap')}</p>
        <p className="text-xs text-stone-gray/70">
          {t(!isGM ? 'mapView.waitForMap' : hasMaps ? 'mapView.chooseToStart' : 'mapView.uploadToStart')}
        </p>
        {isGM && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {hasMaps
              ? onOpenMaps && <Button type="button" size="sm" icon={MapPin} onClick={onOpenMaps}>{t('mapView.chooseMap')}</Button>
              : onCreateMap && <Button type="button" size="sm" icon={Plus} onClick={onCreateMap}>{t('mapModal.createMap')}</Button>}
            {campaign && noPlayers && (
              <Button type="button" size="sm" variant="secondary" icon={UserPlus} onClick={() => { setInviteKey((k) => k + 1); setInviting(true); }}>
                {t('campaignInfo.invitePlayer')}
              </Button>
            )}
          </div>
        )}
      </div>
      {campaign && inviteKey > 0 && (
        <InvitePlayerModal
          key={inviteKey}
          open={inviting}
          campaignId={campaign.id}
          onClose={() => setInviting(false)}
          onSuccess={() => setInviting(false)}
        />
      )}
    </div>
  );
}
