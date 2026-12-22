// ============================================
// Bring a character: the player's own characters that are in no campaign and
// that this one takes, each with a button to bring it in. The server lets an
// owner move their own character only, of the campaign's system.
// ============================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, UserRoundCheck } from 'lucide-react';
import { useToast } from '@/contexts/ToastContext';
import { useCharactersQuery } from '@/hooks/queries';
import { api } from '@/services/api';
import GameSystemBadge from '@/components/common/GameSystemBadge';
import { Button, Modal } from '@/components/ui';
import { playedGameSystem } from '@/constants/game-systems';
import { apiErrorMessage } from '@/utils/errors';
import { systemsCompatible } from '@/utils/gameSystemCompatibility';
import type { Campaign, Character, CharacterSummary } from '@/types';

interface BringCharacterDialogProps {
  campaign: Campaign;
  onClose: () => void;
  onBrought: (character: Character) => void;
}

export default function BringCharacterDialog({ campaign, onClose, onBrought }: BringCharacterDialogProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const query = useCharactersQuery();
  const [bringing, setBringing] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const free = (query.data ?? []).filter(
    (c) => !c.campaignId && systemsCompatible(c.gameSystem, playedGameSystem(campaign.gameSystem))
  );

  const bring = async (character: CharacterSummary) => {
    setBringing(character.id);
    setFailed(null);
    try {
      const { character: moved } = await api.assignCharacterToCampaign(character.id, campaign.id);
      showToast(t('noCharacter.brought', { name: character.name }), 'success');
      onBrought(moved);
    } catch (err) {
      setFailed(apiErrorMessage(err) || t('noCharacter.bringFailed'));
      setBringing(null);
    }
  };

  let body;
  if (query.isPending) {
    body = <p className="flex items-center gap-2 text-sm text-ink-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t('common.loading')}</p>;
  } else if (query.error) {
    body = (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-danger-ink">{apiErrorMessage(query.error) || t('charactersPage.loadFailed')}</p>
        <Button type="button" size="sm" variant="secondary" onClick={() => void query.refetch()}>{t('common.tryAgain')}</Button>
      </div>
    );
  } else if (free.length === 0) {
    body = <p className="text-sm text-ink">{t('noCharacter.noneFree')}</p>;
  } else {
    body = (
      <ul className="space-y-2">
        {free.map((c) => (
          <li key={c.id} className="flex items-center gap-3 rounded-lg border border-ink/10 p-3">
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold text-ink">{c.name}</p>
              <GameSystemBadge gameSystem={c.gameSystem} size="sm" />
            </div>
            <Button
              type="button"
              size="sm"
              loading={bringing === c.id}
              disabled={bringing !== null}
              aria-label={t('noCharacter.bringNamed', { name: c.name })}
              onClick={() => void bring(c)}
            >
              {t('noCharacter.bringOne')}
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Modal open onClose={onClose} title={t('noCharacter.bringTitle')} icon={UserRoundCheck} closeDisabled={bringing !== null}>
      <div className="space-y-4">
        {failed && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm font-medium text-danger-ink">{failed}</p>}
        {body}
        {!query.isPending && !query.error && free.length > 0 && <p className="text-xs text-ink-muted">{t('noCharacter.bringHint')}</p>}
      </div>
    </Modal>
  );
}
