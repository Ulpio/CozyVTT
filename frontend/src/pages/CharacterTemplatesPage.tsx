/**
 * CharacterTemplatesPage
 * Browse, publish and copy shareable starter sheets.
 *
 * Every template on the instance is visible to every user — that is the point
 * of the feature. What varies is who may *edit* one: its author, an admin, or
 * a user holding the templateEditor permission.
 */

import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Home, Plus, Search, X, Loader2, Pencil, Trash2, Copy, Upload, User as UserIcon } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useCharacterTemplatesQuery, storeCharacterInList } from '@/hooks/queries';
import { useToast } from '@/contexts/ToastContext';
import api from '@/services/api';
import type { CharacterTemplate, CharacterTemplateSummary } from '@/types';
import { canModifyTemplate } from '@/utils/templatePermissions';
import { apiErrorMessage } from '@/utils/errors';
import { GAME_SYSTEM_OPTIONS, GAME_SYSTEM_SHORT_LABELS, isGameSystem, isSupportedOrNoSystem } from '@/constants/game-systems';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/common/EmptyState';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import NewCharacterTemplateModal from '@/components/character/NewCharacterTemplateModal';
import CharacterTemplateEditorModal from '@/components/character/CharacterTemplateEditorModal';
import ImportCharacterModal from '@/components/character/ImportCharacterModal';

/**
 * A template's sheet as a new character starts from it. A Horror d100
 * template an older version stored carries the record of its own conversion:
 * those are the template's old values, so the character does not take them.
 */
function sheetForNewCharacter(template: CharacterTemplate): unknown {
  const sheet: unknown = template.data;
  if (template.gameSystem !== 'HORROR_D100' || typeof sheet !== 'object' || sheet === null || !('converted' in sheet)) return sheet;
  const { converted: _templates, ...rest } = sheet;
  return rest;
}

export default function CharacterTemplatesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [systemFilter, setSystemFilter] = useState('');
  const [mineOnly, setMineOnly] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editing, setEditing] = useState<CharacterTemplate | null>(null);
  const [deleting, setDeleting] = useState<CharacterTemplateSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [usingId, setUsingId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const templatesQuery = useCharacterTemplatesQuery({
    search: search || undefined,
    gameSystem: systemFilter || undefined,
    mine: mineOnly || undefined,
  });

  const templates = templatesQuery.data?.templates ?? [];

  /** Mirrors the server rule — see utils/templatePermissions. */
  const canModify = (template: CharacterTemplateSummary) => canModifyTemplate(user, template);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['character-templates'] });

  /** Open the editor on a template, fetched with its sheet: the list carries none. */
  const handleEdit = async (summary: CharacterTemplateSummary) => {
    setOpeningId(summary.id);
    try {
      setEditing(await api.getCharacterTemplate(summary.id));
    } catch {
      showToast(t('characterTemplates.openFailed'), 'error');
    } finally {
      setOpeningId(null);
    }
  };

  /** Copy a template into a character owned by the current user. */
  const handleUse = async (summary: CharacterTemplateSummary) => {
    setUsingId(summary.id);
    try {
      // The list carries no sheets, so the template is fetched with its own.
      const template = await api.getCharacterTemplate(summary.id);
      const created = await api.createCharacter({
        name: template.name,
        gameSystem: template.gameSystem ?? undefined,
        data: sheetForNewCharacter(template) as never,
        tokenImageUrl: template.tokenImageUrl ?? undefined,
      });
      storeCharacterInList(queryClient, created.character);
      showToast(t('characterTemplates.createdFrom', { name: created.character.name }), 'success');
      navigate(`/characters/${created.character.id}/edit`);
    } catch (err) {
      // The server says why, such as an account already at its most characters.
      showToast(apiErrorMessage(err) || t('characterTemplates.useFailed'), 'error');
    } finally {
      setUsingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    try {
      await api.deleteCharacterTemplate(deleting.id);
      showToast(t('characterTemplates.deleted'), 'success');
      setDeleting(null);
      refresh();
    } catch {
      showToast(t('characterTemplates.deleteFailed'), 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="min-h-page bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
      <div className="bg-moss-green/10 border-b border-moss-green/20">
        <div className="max-w-7xl mx-auto px-6 py-6">
          {/* The buttons go under the title where both do not fit. */}
          <div data-page-header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-4">
              <Button
                onClick={() => navigate('/dashboard')}
                variant="secondary"
                className="flex items-center gap-2"
                title={t('assets.backTitle')}
              >
                <Home className="w-5 h-5" />
                <span className="hidden sm:inline">{t('assets.dashboard')}</span>
              </Button>
              <div className="min-w-0">
                <h1 className="text-2xl sm:text-3xl font-bold text-brand-ink mb-2">{t('characterTemplates.title')}</h1>
                <p className="text-stone-gray">
                  {t('characterTemplates.subtitle')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {/* A character export is a sheet plus a game system, which is
                  exactly what a template holds — including one exported from a
                  different instance. */}
              <Button
                onClick={() => setShowImport(true)}
                variant="secondary"
                className="flex items-center gap-2"
                title={t('characterTemplates.importHint')}
              >
                <Upload className="w-5 h-5" />
                <span className="hidden sm:inline">{t('characterTemplates.import')}</span>
              </Button>
              <Button onClick={() => setShowCreate(true)} className="flex items-center gap-2">
                <Plus className="w-5 h-5" />
                <span>{t('characterTemplates.newTemplate')}</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      <main id="main-content" className="max-w-7xl mx-auto px-6 py-8">
        {/* Filters */}
        <div className="bg-parchment/50 border border-moss-green/20 rounded-xl p-4 mb-6">
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-gray/60" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('characterTemplates.searchPlaceholder')}
                aria-label={t('characterTemplates.searchLabel')}
                className="input-cozy w-full pl-9 pr-9"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  aria-label={t('assets.clearSearch')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-gray/60 hover:text-brand-ink"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              value={systemFilter}
              onChange={(e) => setSystemFilter(e.target.value)}
              aria-label={t('characterTemplates.filterLabel')}
              className="input-cozy lg:w-64"
            >
              <option value="">{t('characterTemplates.allSystems')}</option>
              {GAME_SYSTEM_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              <option value="flexible">{t('characterTemplates.flexibleNoSystem')}</option>
            </select>

            <label className="flex items-center gap-2 text-sm text-stone-gray cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={mineOnly}
                onChange={(e) => setMineOnly(e.target.checked)}
                className="accent-moss-green"
              />
              {t('characterTemplates.onlyMine')}
            </label>
          </div>
        </div>

        {templatesQuery.isPending ? (
          <div className="flex items-center justify-center py-16 text-stone-gray">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            {t('characterTemplates.loading')}
          </div>
        ) : templatesQuery.error ? (
          <EmptyState
            title={t('characterTemplates.loadFailed')}
            description={t('assets.checkConnection')}
            action={<Button onClick={() => templatesQuery.refetch()}>{t('common.tryAgain')}</Button>}
          />
        ) : templates.length === 0 ? (
          <EmptyState
            title={search || systemFilter || mineOnly ? t('characterTemplates.noMatch') : t('characterTemplates.none')}
            description={
              search || systemFilter || mineOnly
                ? t('characterTemplates.tryFilters')
                : t('characterTemplates.noneHint')
            }
            action={
              !(search || systemFilter || mineOnly) && (
                <Button onClick={() => setShowCreate(true)} className="inline-flex items-center gap-2">
                  <Plus className="w-4 h-4" />
                  {t('characterTemplates.newTemplate')}
                </Button>
              )
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {templates.map((template) => (
              <article
                key={template.id}
                className="bg-parchment/50 border border-moss-green/20 rounded-xl p-4 shadow-md hover:shadow-xl transition-shadow flex flex-col"
              >
                <div className="flex items-start gap-3 mb-3">
                  <div className="w-12 h-12 rounded-lg bg-moss-green/10 border border-moss-green/30 flex items-center justify-center overflow-hidden shrink-0">
                    {template.tokenImageUrl ? (
                      <img
                        src={template.tokenImageUrl}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <UserIcon className="w-5 h-5 text-brand-ink/40" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h2 className="font-semibold text-brand-ink truncate">{template.name}</h2>
                    <p className="text-xs text-warm-gray truncate">
                      {template.gameSystem
                        ? isGameSystem(template.gameSystem) ? GAME_SYSTEM_SHORT_LABELS[template.gameSystem] : t('gameSystems.unsupported')
                        : t('gameSystems.flexible')}
                      {' · '}
                      {template.createdBy?.displayName ?? t('characterTemplates.unknownAuthor')}
                    </p>
                  </div>
                </div>

                {template.description && (
                  <p className="text-sm text-stone-gray mb-4 line-clamp-3">{template.description}</p>
                )}

                <div className="flex items-center gap-2 mt-auto pt-2">
                  {/* A template of a system CozyVTT no longer supports makes no character. */}
                  {isSupportedOrNoSystem(template.gameSystem) && (
                    <Button
                      onClick={() => handleUse(template)}
                      loading={usingId === template.id}
                      className="flex items-center gap-1.5 flex-1"
                    >
                      <Copy className="w-4 h-4" />
                      {t('characterTemplates.use')}
                    </Button>
                  )}

                  {canModify(template) && (
                    <>
                      <Button
                        onClick={() => handleEdit(template)}
                        loading={openingId === template.id}
                        variant="secondary"
                        iconOnly
                        aria-label={t('characterTemplates.editOf', { name: template.name })}
                        title={t('characterTemplates.editHint')}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        onClick={() => setDeleting(template)}
                        variant="secondary"
                        iconOnly
                        aria-label={t('characterTemplates.deleteOf', { name: template.name })}
                        title={t('characterTemplates.deleteHint')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </main>

      {showCreate && (
        <NewCharacterTemplateModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            refresh();
          }}
        />
      )}

      {showImport && (
        <ImportCharacterModal
          mode="template"
          existingCharacterNames={templates.map((t) => t.name)}
          onClose={() => setShowImport(false)}
          onImport={async ({ name, gameSystem, data, description }) => {
            await api.createCharacterTemplate({ name, gameSystem, data, description });
            showToast(t('characterTemplates.publishedFromFile'), 'success');
            refresh();
          }}
        />
      )}

      {editing && (
        <CharacterTemplateEditorModal
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}

      <ConfirmDialog
        isOpen={deleting !== null}
        title={t('characterTemplates.deleteTitle')}
        message={
          deleting
            ? t('characterTemplates.deleteBody', { name: deleting.name })
            : ''
        }
        confirmLabel={t('characterTemplates.delete')}
        isLoading={isDeleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
