// ============================================
// What stands where the action bar would, when it is missing for want of a
// character's token on the map: a player with a character is told why and
// what to ask the GM, and the GM, while no character is on the map, how to
// put one there, or the whole party at once. Closed, it stays closed for that map.
// ============================================

import { useTranslation } from 'react-i18next';
import { Info, X } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useAuth } from '@/contexts/AuthContext';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { useGameStore } from '@/stores/gameStore';
import PlacePartyButton from '@/components/campaign/PlacePartyButton';
import { focusMap } from '@/utils/focusMap';

export default function MissingBarNote() {
  const { t } = useTranslation();
  const { campaign, currentMap, userRole } = useCampaign();
  const { user } = useAuth();
  const compact = useCompactLayout();
  const tokensMapId = useGameStore((s) => s.tokensMapId);
  const characterOnMap = useGameStore((s) => Object.values(s.tokens).some((token) => token.characterId));
  const closedFor = useGameStore((s) => s.missingBarNoteClosedFor);
  const close = useGameStore((s) => s.closeMissingBarNote);

  // Until this map's tokens have arrived, none on it means nothing.
  if (campaign?.gameSystem !== 'FIFTH_EDITION' || !currentMap || tokensMapId !== currentMap.id || closedFor === currentMap.id) return null;

  const characters = campaign.characters ?? [];
  let text: string | null = null;
  if (userRole === 'PLAYER') {
    const mine = characters.filter((c) => c.userId === user?.id);
    if (mine.length === 1) text = t('actionBar.missing.player', { name: mine[0].name });
    else if (mine.length > 1) text = t('actionBar.missing.playerSeveral');
  } else if (userRole === 'GM' && characters.length > 0 && !characterOnMap) {
    text = t(compact ? 'actionBar.missing.gmTouch' : 'actionBar.missing.gm');
  }
  if (!text) return null;

  return (
    <div role="note" className="flex shrink-0 items-center gap-2 border-t border-moss-green/20 bg-parchment px-3 py-2 text-sm text-ink">
      <Info className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
      <p className="min-w-0 flex-1">{text}</p>
      {/* The note goes with the first of them placed, and the button with it. */}
      {userRole === 'GM' && <PlacePartyButton className="shrink-0" onStart={focusMap} />}
      <button
        type="button"
        aria-label={t('actionBar.missing.close')}
        onClick={() => { close(currentMap.id); focusMap(); }}
        className="touch-target inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-brand/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
