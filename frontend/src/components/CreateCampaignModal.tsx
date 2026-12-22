// ============================================
// Create Campaign Modal
// Modal dialog for creating a new campaign
// ============================================

import { useState, useCallback, useEffect, useId, FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Plus } from 'lucide-react';
import campaignService from '@/services/campaign.service';
import { GameSystem, type Campaign, type CompendiumBook } from '@/types';
import api from '@/services/api';
import CampaignBooksPicker from '@/components/campaign/CampaignBooksPicker';
import { GAME_SYSTEM_OPTIONS } from '@/constants/game-systems';
import { Button, Modal, Field, Input, Textarea, Select } from '@/components/ui';
import { apiErrorMessage } from '@/utils/errors';
import { CAMPAIGN_LIMITS } from '@/constants/campaignLimits';

/** The system a new campaign starts on: the one the compendium and the guided creation are for. */
const FIRST_SYSTEM = GameSystem.FIFTH_EDITION;

/** The books a new campaign starts with: its system's, but the English SRD. */
const firstBooks = (books: CompendiumBook[] | null, system: GameSystem | null): string[] =>
  (books ?? []).filter((b) => system && b.gameSystem === system && b.id !== 'srd').map((b) => b.id);

interface CreateCampaignModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (campaign: Campaign) => void;
}

export default function CreateCampaignModal({
  isOpen,
  onClose,
  onSuccess,
}: CreateCampaignModalProps) {
  const { t } = useTranslation();
  const systemFixedId = useId();
  const [name, setName] = useState('');
  const [gameSystem, setGameSystem] = useState<GameSystem | null>(FIRST_SYSTEM);
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Every compendium book, once loaded; null until then, or if it failed,
  // in which case the server picks the books.
  const [allBooks, setAllBooks] = useState<CompendiumBook[] | null>(null);
  const [bookIds, setBookIds] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen || allBooks) return;
    let live = true;
    api.getCompendiumBooks().then(
      (books) => live && setAllBooks(books),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [isOpen, allBooks]);

  const systemBooks = allBooks?.filter((b) => gameSystem && b.gameSystem === gameSystem) ?? [];

  useEffect(() => {
    setBookIds(firstBooks(allBooks, gameSystem));
  }, [allBooks, gameSystem]);

  // The books are set here too: the system may be the first one already, and
  // then the effect above has nothing to follow.
  const reset = useCallback(() => {
    setName('');
    setGameSystem(FIRST_SYSTEM);
    setBookIds(firstBooks(allBooks, FIRST_SYSTEM));
    setDescription('');
    setError('');
  }, [allBooks]);

  const handleClose = useCallback(() => {
    if (loading) return;
    reset();
    onClose();
  }, [loading, onClose, reset]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');

    // The box stops at the server's longest name; an empty one is refused here.
    if (!name.trim()) {
      setError(t('createCampaign.nameRequired'));
      return;
    }

    setLoading(true);

    try {
      const campaign = await campaignService.createCampaign({
        name: name.trim(),
        gameSystem: gameSystem || undefined,
        description: description.trim() || undefined,
        ...(allBooks && gameSystem ? { bookIds } : {}),
      });

      reset();

      // Notify parent
      onSuccess(campaign);

      // Close modal
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err) || t('createCampaign.failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={isOpen} onClose={handleClose} title={t('createCampaign.title')} icon={Plus} closeDisabled={loading}>
      {/* Error Alert */}
      {error && (
        <div
          role="alert"
          className="mb-4 bg-danger/10 border border-danger/30 rounded-lg p-4"
        >
          <p className="text-sm text-danger-ink font-medium">{error}</p>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label={t('createCampaign.name')} required hint={t('createCampaign.nameHint', { max: CAMPAIGN_LIMITS.maxNameLength })}>
          {(field) => (
            <Input
              {...field}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('createCampaign.namePlaceholder')}
              maxLength={CAMPAIGN_LIMITS.maxNameLength}
              disabled={loading}
              data-autofocus
              required
            />
          )}
        </Field>

        <Field label={t('createCampaign.gameSystem')} hint={t('createCampaign.gameSystemHint')}>
          {(field) => (
            <Select
              {...field}
              aria-describedby={`${field['aria-describedby']} ${systemFixedId}`}
              value={gameSystem || ''}
              onChange={(e) => setGameSystem((e.target.value as GameSystem) || null)}
              disabled={loading}
            >
              <option value="">{t('createCampaign.flexible')}</option>
              {GAME_SYSTEM_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {/* The campaign's settings have no field for the system. */}
        <p id={systemFixedId} className="-mt-2 flex items-start gap-1.5 text-xs font-medium text-accent-ink">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t('createCampaign.systemFixed')}
        </p>

        {gameSystem && allBooks && (
          <CampaignBooksPicker
            books={systemBooks.map((b) => ({ id: b.id, name: b.name, enabled: bookIds.includes(b.id) }))}
            onChange={setBookIds}
            disabled={loading}
          />
        )}

        <Field label={t('createCampaign.description')} hint={t('createCampaign.descriptionHint')}>
          {(field) => (
            <Textarea
              {...field}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('createCampaign.descriptionPlaceholder')}
              maxLength={CAMPAIGN_LIMITS.maxDescriptionLength}
              rows={4}
              disabled={loading}
            />
          )}
        </Field>

        {/* Info Box */}
        <div className="rounded-lg p-4 bg-brand/10 border border-brand/30">
          <p className="text-sm text-ink">
            <strong className="text-brand-ink">{t('createCampaign.noteLabel')}</strong> {t('createCampaign.note')}
          </p>
        </div>

        {/* Actions */}
        <div className="flex gap-3 pt-2">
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
            type="submit"
            disabled={!name.trim()}
            loading={loading}
            icon={Plus}
            className="flex-1"
          >
            {t(loading ? 'createCampaign.creating' : 'createCampaign.create')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
