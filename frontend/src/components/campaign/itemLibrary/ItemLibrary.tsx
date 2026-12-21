/**
 * ItemLibrary
 * The GM's slide-over with the campaign's own items: search them by name,
 * create and edit them (ItemEditor), duplicate them, and archive them. An
 * archived item leaves the list; the copies characters carry keep working.
 */

import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Gem, Loader2, Pencil, Search, Archive } from 'lucide-react';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { kindLabel, rarityLabel } from '@/utils/itemEffectText';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import type { CampaignItem } from '@/types/campaignItems';
import ItemEditor from './ItemEditor';
import { LUCIDE_ICONS } from './IconPicker';

const SEARCH_DELAY_MS = 300;

export interface ItemLibraryProps {
  isOpen: boolean;
  onClose(): void;
  campaignId: string;
}

const byName = (a: CampaignItem, b: CampaignItem) => a.name.localeCompare(b.name);

export default function ItemLibrary({ isOpen, onClose, campaignId }: ItemLibraryProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<CampaignItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  /** The search the list was last loaded for, so opening is not a change to search for. */
  const searchedFor = useRef('');
  // The editor takes the list's place: null when closed, 'new', or the item.
  const [editing, setEditing] = useState<CampaignItem | 'new' | null>(null);
  const [toArchive, setToArchive] = useState<CampaignItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const trimmed = q.trim();
      const result = await api.listCampaignItems(campaignId, trimmed ? { q: trimmed } : {});
      setItems(result.items);
    } catch {
      setError(t('items.library.loadFailed'));
    } finally {
      setIsLoading(false);
    }
  }, [campaignId, t]);

  useEffect(() => {
    if (!isOpen) return;
    void load(searchedFor.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads on opening; typing searches through the debounce below
  }, [isOpen, campaignId]);

  useEffect(() => {
    if (!isOpen || query === searchedFor.current) return;
    const timer = setTimeout(() => {
      searchedFor.current = query;
      void load(query);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the search text changes, after a pause in typing
  }, [query]);

  const duplicate = async (item: CampaignItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const { item: copy } = await api.duplicateCampaignItem(campaignId, item.id);
      setItems((list) => [...list, copy].sort(byName));
    } catch (err) {
      setError(apiErrorMessage(err) || t('items.library.failed'));
    } finally {
      setBusyId(null);
    }
  };

  const archive = async (item: CampaignItem) => {
    setToArchive(null);
    setBusyId(item.id);
    setError(null);
    try {
      await api.archiveCampaignItem(campaignId, item.id);
      setItems((list) => list.filter((i) => i.id !== item.id));
    } catch (err) {
      setError(apiErrorMessage(err) || t('items.library.failed'));
    } finally {
      setBusyId(null);
    }
  };

  const saved = (item: CampaignItem) => {
    setItems((list) => [...list.filter((i) => i.id !== item.id), item].sort(byName));
    setEditing(null);
  };

  return (
    <>
      <SlideOver
        open={isOpen}
        onClose={onClose}
        side="left"
        backdropClassName="bg-black/40"
        className="max-w-md bg-paper-white shadow-2xl flex flex-col"
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
          <Gem className="w-5 h-5 text-brand-ink shrink-0" aria-hidden="true" />
          <SlideOverTitle className="flex-1 text-base font-bold text-brand-ink">{t('items.library.title')}</SlideOverTitle>
          <span className="text-xs text-stone-gray/60">{t('items.library.count', { count: items.length })}</span>
          <SlideOverClose className="btn-secondary p-1.5 shrink-0" iconClassName="w-4 h-4" title={t('items.library.close')} />
        </div>

        {editing !== null ? (
          <ItemEditor
            key={editing === 'new' ? 'new' : editing.id}
            campaignId={campaignId}
            item={editing === 'new' ? null : editing}
            onSaved={saved}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <>
            <div className="px-4 py-3 border-b border-moss-green/10 flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-gray/50" aria-hidden="true" />
                <input
                  type="search"
                  aria-label={t('items.library.search')}
                  placeholder={t('items.library.search')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="input-cozy w-full pl-8 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => setEditing('new')}
                className="text-xs text-brand-ink hover:text-brand-ink/80 whitespace-nowrap"
              >
                {t('items.library.newItem')}
              </button>
            </div>

            {error && (
              <div role="alert" className="mx-4 mt-2 text-xs text-danger-ink bg-danger/10 border border-danger/20 rounded-cozy px-3 py-2">
                {error}
              </div>
            )}

            <div className="flex-1 overflow-y-auto">
              {isLoading && items.length === 0 ? (
                <div className="flex items-center justify-center py-12 text-stone-gray">
                  <Loader2 className="w-5 h-5 animate-spin mr-2" aria-hidden="true" />
                  {t('items.library.loading')}
                </div>
              ) : items.length === 0 ? (
                <div className="text-center py-12 px-6">
                  <Gem className="w-8 h-8 text-brand-ink/30 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm text-stone-gray/70">{query.trim() ? t('items.library.noMatch') : t('items.library.empty')}</p>
                </div>
              ) : (
                <ul className="divide-y divide-moss-green/10">
                  {items.map((item) => (
                    <li key={item.id} aria-label={item.name} className="px-4 py-2.5 flex items-center gap-3">
                      <ItemGlyph icon={item.icon} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-ink-black truncate">{item.name}</div>
                        <div className="text-[10px] text-stone-gray/70">{`${kindLabel(item.kind, t)} · ${rarityLabel(item.rarity, t)}`}</div>
                      </div>
                      <RowButton label={t('items.library.edit')} onClick={() => setEditing(item)} icon={<Pencil className="w-3 h-3" aria-hidden="true" />} />
                      <RowButton
                        label={t('items.library.duplicate')}
                        onClick={() => void duplicate(item)}
                        disabled={busyId !== null}
                        icon={<Copy className="w-3 h-3" aria-hidden="true" />}
                      />
                      <RowButton
                        label={t('items.library.archive')}
                        onClick={() => setToArchive(item)}
                        disabled={busyId !== null}
                        danger
                        icon={<Archive className="w-3 h-3" aria-hidden="true" />}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </SlideOver>
      <ConfirmDialog
        isOpen={toArchive !== null}
        title={t('items.library.archiveTitle')}
        message={t('items.library.archiveMessage', { name: toArchive?.name ?? '' })}
        confirmLabel={t('items.library.archive')}
        cancelLabel={t('items.editor.cancel')}
        variant="danger"
        onConfirm={() => toArchive && void archive(toArchive)}
        onCancel={() => setToArchive(null)}
      />
    </>
  );
}

function RowButton({ label, onClick, icon, disabled = false, danger = false }: {
  label: string;
  onClick: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`flex items-center gap-1 px-2 py-1 text-[10px] rounded-cozy border transition-colors disabled:opacity-50 ${
        danger ? 'border-danger/20 text-danger-ink hover:bg-danger/10' : 'border-moss-green/20 text-brand-ink hover:bg-moss-green/10'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

/** The item's chosen icon, or the library's own. */
function ItemGlyph({ icon }: { icon: string | null }) {
  if (icon?.startsWith('local:')) {
    return <img src={`/icons/local/${icon.slice('local:'.length)}`} alt="" className="w-8 h-8 object-contain shrink-0" />;
  }
  // A lookup, not a component made here: createElement keeps the lint's static-components rule satisfied.
  const glyph = (icon?.startsWith('lucide:') && LUCIDE_ICONS[icon.slice('lucide:'.length)]) || Gem;
  return (
    <span className="w-8 h-8 rounded-full bg-moss-green/10 flex items-center justify-center shrink-0">
      {createElement(glyph, { className: 'w-4 h-4 text-brand-ink', 'aria-hidden': true })}
    </span>
  );
}
