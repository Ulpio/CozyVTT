// ============================================
// Characters Page
// Character library management for players
// ============================================

import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { Plus, LogOut, Loader2, Upload } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import characterService from '@/services/character.service';
import { useCampaignsQuery, useCharactersQuery, queryKeys, toCharacterSummary } from '@/hooks/queries';
import CharacterCard from '@/components/character/CharacterCard';
import NewCharacterModal, { type TemplatePublishFailure } from '@/components/character/NewCharacterModal';
import CharacterCreatedDialog from '@/components/character/CharacterCreatedDialog';
import DeleteCharacterModal from '@/components/character/DeleteCharacterModal';
import AssignCharacterModal from '@/components/character/AssignCharacterModal';
import ImportCharacterModal from '@/components/character/ImportCharacterModal';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import EmptyState from '@/components/common/EmptyState';
import type { Character, CharacterSummary, Campaign } from '@/types';
import Button from '@/components/ui/Button';
import { apiErrorMessage } from '@/utils/errors';
import { canEditCharacterIn } from '@/services/permissions';
import type { CharacterData } from '@/types';

export default function CharactersPage() {
  const { t } = useTranslation();
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { mascotUrl } = useTheme();

  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  /** The character just created, while the page offers what to do next with it. */
  const [justCreated, setJustCreated] = useState<Character | null>(null);
  const [selectedCharacter, setSelectedCharacter] = useState<CharacterSummary | null>(null);

  // Server resources via react-query (shared cache with DashboardPage)
  const queryClient = useQueryClient();
  const charactersQuery = useCharactersQuery();
  const campaignsQuery = useCampaignsQuery();

  const characters = charactersQuery.data ?? [];
  const campaigns = campaignsQuery.data ?? [];
  const loading = charactersQuery.isPending || campaignsQuery.isPending;
  const queryError = charactersQuery.error || campaignsQuery.error;
  const error = queryError
    ? (apiErrorMessage(queryError) || t('charactersPage.loadFailed'))
    : '';

  // Local cache mutations mirror the previous setState behavior. The list
  // holds no sheets, as the server lists it.
  const setCharactersData = (updater: (prev: CharacterSummary[]) => CharacterSummary[]) => {
    queryClient.setQueryData<CharacterSummary[]>(queryKeys.characters, (prev) => updater(prev ?? []));
  };

  const handleCharacterCreated = (newCharacter: Character, templateFailure?: TemplatePublishFailure) => {
    setCharactersData((prev) => [toCharacterSummary(newCharacter), ...prev]);
    setJustCreated(newCharacter);
    if (templateFailure) {
      // The dialog has closed, so the page says the half that did not happen.
      const reason = templateFailure.reason?.trim();
      let because = '.';
      if (reason) because = /[.!?]$/.test(reason) ? `: ${reason}` : `: ${reason}.`;
      showToast(
        t('charactersPage.templateFailed', { name: newCharacter.name, because }),
        'warning'
      );
      return;
    }
    showSuccess(t('charactersPage.created'));
  };

  const [viewingCharacter, setViewingCharacter] = useState<Character | null>(null);

  // Clicking a card opens the sheet to READ. Editing is a deliberate second
  // step from the Edit button on the sheet — the same shape as opening a
  // character from the campaign roster, and it means glancing at your own
  // character can no longer drop you into a form you have to back out of.
  //
  // The list carries no sheets, so the sheet is fetched each time it opens,
  // which also means it always shows the character as last saved.
  const handleView = async (character: CharacterSummary) => {
    try {
      setViewingCharacter(await characterService.getCharacter(character.id));
    } catch (err) {
      showToast(apiErrorMessage(err) || t('charactersPage.openFailed'), 'error');
    }
  };

  const handleEdit = (character: CharacterSummary) => {
    navigate(`/characters/${character.id}/edit`);
  };

  const handleCopy = async (character: CharacterSummary) => {
    try {
      const copiedCharacter = await characterService.copyCharacter(character.id);
      setCharactersData((prev) => [toCharacterSummary(copiedCharacter), ...prev]);
      showSuccess(t('charactersPage.copied', { name: character.name }));
    } catch (err) {
      showToast(apiErrorMessage(err) || t('charactersPage.copyFailed'), 'error');
    }
  };

  const handleDeleteClick = (character: CharacterSummary) => {
    setSelectedCharacter(character);
    setShowDeleteModal(true);
  };

  const handleDeleteConfirm = async (characterId: string) => {
    // Errors propagate to the modal, which handles the display
    await characterService.deleteCharacter(characterId);
    setCharactersData((prev) => prev.filter((c) => c.id !== characterId));
    showSuccess(t('charactersPage.deleted'));
    setShowDeleteModal(false);
    setSelectedCharacter(null);
  };

  const handleAssignClick = (character: CharacterSummary) => {
    setSelectedCharacter(character);
    setShowAssignModal(true);
  };

  const handleAssignConfirm = async (characterId: string, campaignId: string | null) => {
    // Errors propagate to the modal, which handles the display
    let updatedCharacter: Character;

    if (campaignId) {
      updatedCharacter = await characterService.assignCharacter(characterId, campaignId);
      const campaign = campaigns.find((c) => c.id === campaignId);
      showSuccess(t('charactersPage.assignedTo', { name: campaign?.name || t('charactersPage.campaignFallback') }));
    } else {
      updatedCharacter = await characterService.unassignCharacter(characterId);
      showSuccess(t('charactersPage.unassigned'));
    }

    // Update character in list
    setCharactersData((prev) =>
      prev.map((c) => (c.id === characterId ? toCharacterSummary(updatedCharacter) : c))
    );

    setShowAssignModal(false);
    setSelectedCharacter(null);
  };

  // The sheet is fetched for the export, since the list carries none.
  const handleExport = async (character: CharacterSummary) => {
    try {
      characterService.exportCharacterJSON(await characterService.getCharacter(character.id));
      showSuccess(t('charactersPage.exported', { name: character.name }));
    } catch (err) {
      showToast(apiErrorMessage(err) || t('charactersPage.exportFailed'), 'error');
    }
  };

  const handleImport = async (data: { name: string; gameSystem: string | null; data: CharacterData }) => {
    // Errors propagate to the modal, which handles the display
    const importedCharacter = await characterService.createCharacter({
      name: data.name,
      data: data.data,
      gameSystem: data.gameSystem as import('@/types').GameSystem | null,
    });

    setCharactersData((prev) => [toCharacterSummary(importedCharacter), ...prev]);
    showSuccess(t('charactersPage.imported', { name: data.name }));
  };

  const handleLogout = async () => {
    await logout();
  };

  const showSuccess = (message: string) => {
    showToast(message, 'success');
  };

  // Get campaign for a character
  const getCharacterCampaign = (character: CharacterSummary): Campaign | null => {
    if (!character.campaignId) return null;
    return campaigns.find((c) => c.id === character.campaignId) || null;
  };

  return (
    <div className="min-h-page bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
      {/* Header */}
      <header className="bg-moss-green/10 border-b border-moss-green/20 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Wraps so the buttons drop below the title on a phone narrower
              than both, as the dashboard's header does. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-6">
            {/* Left: Logo + Title */}
            <div className="flex items-center gap-4">
              <button
                onClick={() => navigate('/dashboard')}
                className="p-2 rounded-lg bg-moss-green/10 hover:bg-moss-green/20 transition-colors"
              >
                <img src={mascotUrl} alt="QuestForge VTT" className="w-10 h-10 object-contain" />
              </button>
              <div>
                <h1 className="text-3xl font-bold text-brand-ink font-heading">
                  {t('charactersPage.title')}
                </h1>
                <p className="text-sm text-warm-gray">
                  {t('charactersPage.subtitle')}
                </p>
              </div>
            </div>

            {/* Right: Actions */}
            <div className="flex items-center gap-3">
              <Button
                onClick={() => navigate('/dashboard')}
                variant="secondary" className="flex items-center gap-2"
              >
                <span className="hidden sm:inline">{t('charactersPage.backToDashboard')}</span>
                <span className="sm:hidden">{t('session.back')}</span>
              </Button>

              <Button
                onClick={handleLogout}
                variant="danger" className="flex items-center gap-2"
                aria-label={t('dashboard.logoutLabel')}
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t('dashboard.logout')}</span>
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="space-y-8">


          {/* Create Character Section */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mb-6">
              <h2 className="text-2xl font-semibold text-brand-ink font-heading">
                {t('dashboard.characters.title')}
                {!loading && (
                  <span className="text-lg text-warm-gray ml-2">
                    ({characters.length})
                  </span>
                )}
              </h2>
              <div className="flex items-center gap-3">
                <Button
                  onClick={() => setShowImportModal(true)}
                  variant="secondary" className="flex items-center gap-2"
                >
                  <Upload className="w-5 h-5" />
                  {t('charactersPage.import')}
                </Button>
                <Button
                  onClick={() => setShowCreateModal(true)}
                  className="flex items-center gap-2"
                >
                  <Plus className="w-5 h-5" />
                  {t('dashboard.characters.create')}
                </Button>
              </div>
            </div>

            {/* Error Message */}
            {error && (
              <div className="mb-6 bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
                <p className="text-sm text-danger-ink font-medium">{error}</p>
              </div>
            )}

            {/* Loading State */}
            {loading && (
              <div className="flex flex-col items-center justify-center py-16">
                <Loader2 className="w-12 h-12 text-brand-ink animate-spin mb-4" />
                <p className="text-stone-gray">{t('charactersPage.loading')}</p>
              </div>
            )}

            {/* Empty State */}
            {!loading && characters.length === 0 && (
              <EmptyState
                title={t('dashboard.characters.none')}
                description={t('charactersPage.emptyText')}
                action={
                  <Button
                    onClick={() => setShowCreateModal(true)}
                    className="inline-flex items-center gap-2"
                  >
                    <Plus className="w-5 h-5" />
                    {t('charactersPage.createFirst')}
                  </Button>
                }
              />
            )}

            {/* Character Grid */}
            {!loading && characters.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {characters.map((character) => (
                  <CharacterCard
                    key={character.id}
                    character={character}
                    campaign={getCharacterCampaign(character)}
                    onView={handleView}
                    onEdit={handleEdit}
                    canEdit={user ? canEditCharacterIn(user, character, getCharacterCampaign(character)) : false}
                    onCopy={handleCopy}
                    onDelete={handleDeleteClick}
                    onAssign={handleAssignClick}
                    onExport={handleExport}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Character Stats (if characters exist) */}
          {!loading && characters.length > 0 && (
            <section className="glass-panel p-6">
              <h3 className="text-lg font-semibold text-brand-ink mb-4">
                {t('dashboard.stats.title')}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="text-center p-4 rounded-lg bg-moss-green/5">
                  <p className="text-3xl font-bold text-brand-ink">
                    {characters.filter((c) => c.campaignId).length}
                  </p>
                  <p className="text-sm text-warm-gray mt-1">{t('charactersPage.assigned')}</p>
                </div>
                <div className="text-center p-4 rounded-lg bg-spirit-purple/5">
                  <p className="text-3xl font-bold text-spirit-ink">
                    {characters.filter((c) => !c.campaignId).length}
                  </p>
                  <p className="text-sm text-warm-gray mt-1">{t('charactersPage.unassignedStat')}</p>
                </div>
                <div className="text-center p-4 rounded-lg bg-warm-amber/5">
                  <p className="text-3xl font-bold text-accent-ink">
                    {characters.filter((c) => c.gameSystem).length}
                  </p>
                  <p className="text-sm text-warm-gray mt-1">{t('charactersPage.withSystem')}</p>
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* Modals */}
      {viewingCharacter && (
        <CharacterSheetViewerModal
          character={viewingCharacter}
          campaign={getCharacterCampaign(viewingCharacter)}
          onClose={() => setViewingCharacter(null)}
          onCharacterChanged={(stored) =>
            setCharactersData((prev) => prev.map((c) => (c.id === stored.id ? toCharacterSummary(stored) : c)))
          }
        />
      )}

      <NewCharacterModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={handleCharacterCreated}
      />

      {justCreated && (
        <CharacterCreatedDialog
          name={justCreated.name}
          onOpenSheet={() => {
            setViewingCharacter(justCreated);
            setJustCreated(null);
          }}
          onGoToCampaign={justCreated.campaignId ? () => navigate(`/campaigns/${justCreated.campaignId}`) : undefined}
          onClose={() => setJustCreated(null)}
        />
      )}

      <DeleteCharacterModal
        isOpen={showDeleteModal}
        character={selectedCharacter}
        campaign={selectedCharacter ? getCharacterCampaign(selectedCharacter) : null}
        onClose={() => {
          setShowDeleteModal(false);
          setSelectedCharacter(null);
        }}
        onConfirm={handleDeleteConfirm}
      />

      <AssignCharacterModal
        isOpen={showAssignModal}
        character={selectedCharacter}
        currentCampaign={selectedCharacter ? getCharacterCampaign(selectedCharacter) : null}
        onClose={() => {
          setShowAssignModal(false);
          setSelectedCharacter(null);
        }}
        onConfirm={handleAssignConfirm}
      />

      {showImportModal && (
        <ImportCharacterModal
          onClose={() => setShowImportModal(false)}
          onImport={handleImport}
          existingCharacterNames={characters.map((c) => c.name)}
        />
      )}
    </div>
  );
}
