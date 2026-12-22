// ============================================
// Delete Character Modal
// Confirmation dialog, warning when the character is in a campaign
// ============================================

import { Trans, useTranslation } from 'react-i18next';
import { useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { CharacterSummary, Campaign } from '@/types';
import { Button, Modal } from '@/components/ui';
import { apiErrorMessage } from '@/utils/errors';
import { gameSystemName } from '@/constants/game-systems';

interface DeleteCharacterModalProps {
  isOpen: boolean;
  character: CharacterSummary | null;
  campaign?: Campaign | null;
  onClose: () => void;
  onConfirm: (characterId: string) => Promise<void>;
}

export default function DeleteCharacterModal({
  isOpen,
  character,
  campaign,
  onClose,
  onConfirm,
}: DeleteCharacterModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleClose = () => {
    if (!loading) {
      setError('');
      onClose();
    }
  };

  if (!character) return null;

  // Check if character is in an active or paused campaign
  const isInActiveCampaign = campaign && (
    campaign.status === 'ACTIVE' || campaign.status === 'PAUSED'
  );

  // Check if character is in preparation/completed/archived campaign
  const isInInactiveCampaign = campaign && (
    campaign.status === 'PREPARATION' ||
    campaign.status === 'COMPLETED' ||
    campaign.status === 'ARCHIVED'
  );

  // An owner may delete a character in a campaign being played, as the
  // server allows; the dialog warns, naming the campaign.
  const handleConfirm = async () => {
    setError('');
    setLoading(true);

    try {
      await onConfirm(character.id);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err) || t('deleteCharacter.failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={isOpen} onClose={handleClose} title={t('deleteCharacter.title')} icon={Trash2} size="sm" closeDisabled={loading}>
      {/* Error Alert */}
      {error && (
        <div role="alert" className="mb-4 bg-danger/10 border border-danger/30 rounded-lg p-4">
          <p className="text-sm text-danger-ink font-medium">{error}</p>
        </div>
      )}

      {/* Content */}
      <div className="space-y-4">
                {/* Active Campaign Warning */}
                {isInActiveCampaign && (
                  <div className="bg-warm-amber/10 border border-warm-amber/30 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
                      <div>
                        <h3 className="font-semibold text-accent-ink mb-1">
                          {t('deleteCharacter.playedTitle', { name: character.name })}
                        </h3>
                        <p className="text-sm text-stone-gray">
                          <Trans i18nKey="deleteCharacter.playedBody" values={{ campaign: campaign!.name, status: t(`deleteCharacter.status.${campaign!.status}`) }} components={{ b: <strong /> }} />
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Inactive Campaign Warning */}
                {isInInactiveCampaign && (
                  <div className="bg-warm-amber/10 border border-warm-amber/30 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
                      <div>
                        <h3 className="font-semibold text-accent-ink mb-1">
                          {t('deleteCharacter.assignedTitle')}
                        </h3>
                        <p className="text-sm text-stone-gray">
                          <Trans i18nKey="deleteCharacter.assignedBody" values={{ campaign: campaign!.name, status: t(`deleteCharacter.status.${campaign!.status}`) }} components={{ b: <strong /> }} />
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Unassigned Character Confirmation */}
                {!campaign && (
                  <div className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-4">
                    <p className="text-sm text-stone-gray">
                      <Trans i18nKey="deleteCharacter.confirmBody" values={{ name: character.name }} components={{ b: <strong className="text-brand-ink" /> }} />
                    </p>
                  </div>
                )}

                {/* Character Info */}
                <div className="glass-panel p-4">
                  <h3 className="font-semibold text-brand-ink mb-2">{t('deleteCharacter.details')}</h3>
                  <dl className="space-y-1 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-warm-gray">{t('deleteCharacter.name')}</dt>
                      <dd className="text-stone-gray font-medium">{character.name}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-warm-gray">{t('deleteCharacter.gameSystem')}</dt>
                      <dd className="text-stone-gray font-medium">
                        {gameSystemName(character.gameSystem)}
                      </dd>
                    </div>
                    {campaign && (
                      <div className="flex justify-between">
                        <dt className="text-warm-gray">{t('deleteCharacter.campaign')}</dt>
                        <dd className="text-stone-gray font-medium">{campaign.name}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              </div>

      {/* Actions */}
      <div className="flex gap-3 pt-6">
        <Button
          type="button"
          onClick={handleClose}
          disabled={loading}
          variant="secondary"
          className="flex-1"
        >
          {t('common.cancel')}
        </Button>

        <Button
          type="button"
          onClick={handleConfirm}
          loading={loading}
          icon={Trash2}
          variant="danger"
          className="flex-1"
        >
          {loading ? t('deleteCharacter.deleting') : t('deleteCharacter.confirm')}
        </Button>
      </div>
    </Modal>
  );
}
