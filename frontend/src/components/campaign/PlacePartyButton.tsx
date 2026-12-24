// ============================================
// "Place the party", for the GM while a player's character is not on the map
// on screen: puts all of those there at once, near the middle, each on a
// square of its own. In the Party panel and in the note that stands where the
// bar would (MissingBarNote).
// ============================================

import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { useCampaign } from '@/contexts/CampaignContext';
import { useToast } from '@/contexts/ToastContext';
import { useGameStore } from '@/stores/gameStore';
import { Button } from '@/components/ui';
import { characterAtCentre } from '@/utils/characterTokenDrag';
import { apiErrorMessage } from '@/utils/errors';
import { placeTokens } from '@/utils/placeTokens';

/** Shared, since both buttons can be on screen and the server takes a character twice. */
const usePlacing = create(() => ({ placing: false }));

interface PlacePartyButtonProps {
  variant?: 'primary' | 'secondary';
  className?: string;
  /** Called as the placing starts: where the button goes away with what holds it, the place to put the focus. */
  onStart?: () => void;
}

export default function PlacePartyButton({ variant, className, onStart }: PlacePartyButtonProps) {
  const { t } = useTranslation();
  const { campaign, viewedMap, userRole } = useCampaign();
  const { showToast } = useToast();
  const placing = usePlacing((s) => s.placing);
  // Until this map's tokens have arrived, nobody on it means nothing.
  const loaded = useGameStore((s) => viewedMap != null && s.tokensMapId === viewedMap.id);
  // As one string, so a token's move draws nothing anew.
  const present = useGameStore((s) => Object.values(s.tokens).flatMap((token) => token.characterId ?? []).join()).split(',');

  const players = new Set(campaign?.memberships?.filter((m) => m.role === 'PLAYER').map((m) => m.userId));
  const missing = (campaign?.characters ?? []).filter((c) => players.has(c.userId) && !present.includes(c.id));
  if (userRole !== 'GM' || !campaign || !viewedMap || !loaded || missing.length === 0) return null;

  const place = async () => {
    if (usePlacing.getState().placing) return;
    usePlacing.setState({ placing: true });
    onStart?.();
    const { placed, error } = await placeTokens(campaign.id, viewedMap, missing.map((c) => characterAtCentre(c, viewedMap)));
    usePlacing.setState({ placing: false });
    if (placed.length === missing.length) showToast(t('roster.partyPlaced'), 'success');
    else showToast(`${t('roster.partyPlacedSome', { placed: placed.length, total: missing.length })} ${apiErrorMessage(error) ?? ''}`.trim(), 'error');
  };

  return (
    <Button type="button" size="sm" variant={variant} className={className} disabled={placing} title={missing.map((c) => c.name).join(', ')} onClick={() => void place()}>
      {t('roster.placeParty')}
    </Button>
  );
}
