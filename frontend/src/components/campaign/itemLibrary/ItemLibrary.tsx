/**
 * ItemLibrary
 * The GM's slide-over with the campaign's own items: search them by name,
 * filter them by type and rarity, create and edit them (ItemEditor), give them to a character, duplicate them,
 * and archive them. An archived item leaves the list for a list of its own,
 * where it can be restored; the copies characters carry keep working. An item
 * just saved is brought into view and marked. The example items (ExampleItems)
 * take the list's place too, and one copied from there is a new item of the list.
 * Leaving the editor with unsaved changes asks first, whichever way out is taken.
 * From `lg` up the panel is wide: a row's actions are on its line, and the editor has two columns.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore, Copy, Gem, Gift, Loader2, Pencil, Search } from 'lucide-react';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { byNamePt } from '@/utils/comparePt';
import { cn } from '@/utils/cn';
import { useCampaign } from '@/contexts/CampaignContext';
import { useToast } from '@/contexts/ToastContext';
import { describeEffect, kindLabel, rarityLabel } from '@/utils/itemEffectText';
import Button from '@/components/ui/Button';
import { ITEM_KINDS, RARITIES, type LibraryItemKind, type Rarity } from '@/utils/itemEffects';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import type { CampaignItem, CampaignItemInput } from '@/types/campaignItems';
import ExampleItems from './ExampleItems';
import GiveToCharacterDialog from './GiveToCharacterDialog';
import ItemEditor from './ItemEditor';
import { ItemGlyph } from './ItemGlyph';

const SEARCH_DELAY_MS = 300;

/** How many of an item's effects its row writes out. */
const EFFECTS_SHOWN = 2;

/** What the list is asked for: the name searched, the filters ('' lets any through) and which of the two lists. */
interface Asked {
  q: string;
  kind: LibraryItemKind | '';
  rarity: Rarity | '';
  archived: boolean;
}

/** The list with `item` in it once, as it is now. */
const withItem = (list: CampaignItem[], item: CampaignItem) => [...list.filter((i) => i.id !== item.id), item].sort(byNamePt);

export interface ItemLibraryProps {
  isOpen: boolean;
  onClose(): void;
  campaignId: string;
}

export default function ItemLibrary({ isOpen, onClose, campaignId }: ItemLibraryProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { campaign } = useCampaign();
  const [items, setItems] = useState<CampaignItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  /** Whether the list is the whole answer to what is asked for now, neither on its way nor failed. */
  const [listed, setListed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Asked['kind']>('');
  const [rarity, setRarity] = useState<Asked['rarity']>('');
  /** What the list was last loaded for: opening is not a change to search for, and a list to read again is this one. */
  const lastAsked = useRef<Asked>({ q: '', kind: '', rarity: '', archived: false });
  const searchBox = useRef<HTMLInputElement>(null);
  // The editor takes the list's place: null when closed, 'new', the item, or what a new one starts as.
  const [editing, setEditing] = useState<CampaignItem | 'new' | { start: CampaignItemInput } | null>(null);
  /** Whether the examples take the list's place. */
  const [examples, setExamples] = useState(false);
  const examplesButton = useRef<HTMLButtonElement>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  /** What waits for the answer about unsaved changes: back to the list, or out of the library. */
  const [leaving, setLeaving] = useState<'list' | 'library' | null>(null);
  const [toGive, setToGive] = useState<CampaignItem | null>(null);
  /** Whether the archived items are the ones listed. */
  const [archived, setArchived] = useState(false);
  /** The item just saved, marked in the list. */
  const [savedId, setSavedId] = useState<string | null>(null);
  /** Whether it is still to be brought into view: once, or a search that finds it again would take the focus. */
  const toShow = useRef(false);
  const showSaved = useCallback((row: HTMLLIElement | null) => {
    if (!row || !toShow.current) return;
    toShow.current = false;
    row.scrollIntoView?.({ block: 'center' });
    // The view it was saved from is gone, and the focus with it.
    row.focus({ preventScroll: true });
  }, []);
  const markSaved = (item: CampaignItem) => {
    toShow.current = true;
    setSavedId(item.id);
  };
  const [toArchive, setToArchive] = useState<CampaignItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Each load is numbered and only the newest answer is shown: the two lists can answer out of order.
  const loadSeq = useRef(0);
  /** The items that left the list since it was last asked for: an answer on its way may still have them. */
  const gone = useRef(new Set<string>());
  /** `made`, an item just saved, is in the list whatever the answer says: the filters may leave it out. */
  const load = useCallback(async (asked: Asked, made?: CampaignItem) => {
    const seq = ++loadSeq.current;
    lastAsked.current = asked;
    gone.current.clear();
    setIsLoading(true);
    setListed(false);
    setError(null);
    try {
      const trimmed = asked.q.trim();
      const result = await api.listCampaignItems(campaignId, {
        ...(trimmed ? { q: trimmed } : {}),
        ...(asked.kind ? { kind: asked.kind } : {}),
        ...(asked.rarity ? { rarity: asked.rarity } : {}),
        ...(asked.archived ? { archived: true } : {}),
      });
      if (seq !== loadSeq.current) return;
      const all = made ? withItem(result.items, made) : [...result.items].sort(byNamePt);
      setItems(all.filter((i) => !gone.current.has(i.id)));
      setListed(true);
    } catch {
      if (seq === loadSeq.current) setError(t('items.library.loadFailed'));
    } finally {
      if (seq === loadSeq.current) setIsLoading(false);
    }
  }, [campaignId, t]);

  useEffect(() => {
    if (!isOpen) return;
    void load(lastAsked.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads on opening; typing searches through the debounce below
  }, [isOpen, campaignId]);

  useEffect(() => {
    if (!isOpen || query === lastAsked.current.q) return;
    const timer = setTimeout(() => {
      void load({ q: query, kind, rarity, archived });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the search text changes, after a pause in typing; a filter or the other list asks at once, and drops a search still waiting
  }, [query, kind, rarity, archived]);

  /** Changes what is asked for and asks at once, with the search as it is typed. */
  const ask = (change: Partial<Asked>) => {
    const next: Asked = { q: query, kind, rarity, archived, ...change };
    setQuery(next.q);
    setKind(next.kind);
    setRarity(next.rarity);
    setArchived(next.archived);
    void load(next);
  };

  /** Puts an item just saved in the list and asks for it again: an answer still on its way was given without the item. */
  const add = (item: CampaignItem, asked = lastAsked.current) => {
    if (asked.archived) return;
    setItems((list) => withItem(list, item));
    void load(asked, item);
  };

  /** Takes an item out of the list it was in: the active one when archived, the archived one when restored. */
  const takeOut = (id: string, fromArchived: boolean) => {
    if (lastAsked.current.archived !== fromArchived) {
      // The other list is shown since, and may have been read before the item was in it.
      void load(lastAsked.current);
      return;
    }
    gone.current.add(id);
    setItems((list) => list.filter((i) => i.id !== id));
  };

  const showArchived = (next: boolean) => {
    setItems([]);
    ask({ archived: next });
  };

  const filtering = query.trim() !== '' || kind !== '' || rarity !== '';
  const reset = () => {
    ask({ q: '', kind: '', rarity: '' });
    // Its button goes with the filters.
    searchBox.current?.focus();
  };

  /** Why the list is empty. */
  const emptyReason = () => {
    if (!filtering) return t(archived ? 'items.library.noArchived' : 'items.library.empty');
    const asked = [
      ...(query.trim() ? [t('items.library.withName', { name: query.trim() })] : []),
      ...(kind ? [t('items.library.withKind', { kind: kindLabel(kind, t) })] : []),
      ...(rarity ? [t('items.library.withRarity', { rarity: rarityLabel(rarity, t) })] : []),
    ];
    const last = asked.pop();
    const what = asked.length > 0 ? t('items.library.withBoth', { first: asked.join(', '), last }) : last;
    return t(archived ? 'items.library.noArchivedMatch' : 'items.library.noMatch', { what });
  };

  const restore = async (item: CampaignItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      await api.restoreCampaignItem(campaignId, item.id);
      takeOut(item.id, true);
      showToast(t('items.library.restored', { name: item.name }), 'success');
    } catch (err) {
      setError(apiErrorMessage(err) || t('items.library.failed'));
    } finally {
      setBusyId(null);
    }
  };

  const duplicate = async (item: CampaignItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const { item: copy } = await api.duplicateCampaignItem(campaignId, item.id);
      add(copy);
      showToast(t('items.library.duplicated', { name: copy.name }), 'success');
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
      takeOut(item.id, false);
      showToast(t('items.library.archived', { name: item.name }), 'success');
    } catch (err) {
      setError(apiErrorMessage(err) || t('items.library.failed'));
    } finally {
      setBusyId(null);
    }
  };

  const edit = (item: CampaignItem | 'new') => {
    setSavedId(null);
    setEditing(item);
  };

  const closeEditor = () => {
    setEditing(null);
    setDirty(false);
    setLeaving(null);
  };

  const saved = (item: CampaignItem) => {
    add(item);
    markSaved(item);
    setExamples(false);
    closeEditor();
    showToast(t('items.library.saved', { name: item.name }), 'success');
  };

  /** Shows the item copied from an example, whatever the list was asked for. */
  const copied = (item: CampaignItem) => {
    setQuery('');
    setKind('');
    setRarity('');
    add(item, { q: '', kind: '', rarity: '', archived });
    markSaved(item);
    setExamples(false);
    showToast(t('items.examples.copied', { name: item.name }), 'success');
  };

  const leaveExamples = () => {
    setExamples(false);
    // Once the list is back.
    requestAnimationFrame(() => examplesButton.current?.focus());
  };

  const leave = (to: 'list' | 'library') => {
    closeEditor();
    if (to === 'library') {
      setExamples(false);
      onClose();
    }
  };

  const askToLeave = (to: 'list' | 'library') => {
    // A save on the way ends here first: it closes the editor, or shows why it failed.
    if (saving) return;
    if (editing !== null && dirty) setLeaving(to);
    else leave(to);
  };

  return (
    <>
      <SlideOver
        open={isOpen}
        onClose={() => askToLeave('library')}
        side="left"
        backdropClassName="bg-black/40"
        className="max-w-md lg:max-w-5xl bg-paper-white shadow-2xl flex flex-col"
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
          <Gem className="w-5 h-5 text-brand-ink shrink-0" aria-hidden="true" />
          <SlideOverTitle className="flex-1 text-base font-bold text-brand-ink">{t('items.library.title')}</SlideOverTitle>
          {!filtering && listed && <span className="text-xs text-stone-gray/60">{t('items.library.count', { count: items.length })}</span>}
          <SlideOverClose className="btn-secondary p-1.5 shrink-0" iconClassName="w-4 h-4" title={t('items.library.close')} />
        </div>

        {editing !== null ? (
          <ItemEditor
            key={editing !== 'new' && 'id' in editing ? editing.id : 'new'}
            campaignId={campaignId}
            item={editing !== 'new' && 'id' in editing ? editing : null}
            start={editing !== 'new' && 'start' in editing ? editing.start : undefined}
            showWeight={campaign?.detailLevel !== 'FLEXIBLE'}
            onSaved={saved}
            onCancel={() => askToLeave('list')}
            onDirtyChange={setDirty}
            onSavingChange={setSaving}
          />
        ) : examples ? (
          <ExampleItems campaignId={campaignId} onBack={leaveExamples} onCopied={copied} onEdit={(start) => setEditing({ start })} />
        ) : (
          <>
            <div className="px-4 py-3 border-b border-moss-green/10 flex flex-wrap items-center gap-2">
              <div className="relative basis-full lg:basis-64 lg:flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-gray/50" aria-hidden="true" />
                <input
                  ref={searchBox}
                  type="search"
                  aria-label={t('items.library.search')}
                  placeholder={t('items.library.search')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="input-cozy w-full pl-8 text-sm"
                />
              </div>
              <select aria-label={t('items.library.filterKind')} value={kind} onChange={(e) => ask({ kind: e.target.value as Asked['kind'] })} className="input-cozy min-w-0 flex-1 text-xs lg:w-auto lg:flex-none">
                <option value="">{t('items.library.anyKind')}</option>
                {ITEM_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k, t)}</option>)}
              </select>
              <select aria-label={t('items.library.filterRarity')} value={rarity} onChange={(e) => ask({ rarity: e.target.value as Asked['rarity'] })} className="input-cozy min-w-0 flex-1 text-xs lg:w-auto lg:flex-none">
                <option value="">{t('items.library.anyRarity')}</option>
                {RARITIES.map((r) => <option key={r} value={r}>{rarityLabel(r, t)}</option>)}
              </select>
              <button
                type="button"
                aria-pressed={archived}
                onClick={() => showArchived(!archived)}
                className={cn(
                  'flex items-center gap-1 px-2 py-1 text-xs rounded-cozy border transition-colors',
                  archived ? 'border-brand bg-brand/15 font-semibold text-brand-ink' : 'border-moss-green/20 text-brand-ink hover:bg-moss-green/10'
                )}
              >
                <Archive className="w-3 h-3" aria-hidden="true" />
                {t('items.library.showArchived')}
              </button>
              {!archived && (
                <div className="ml-auto flex gap-2">
                  <Button ref={examplesButton} size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => setExamples(true)}>{t('items.examples.title')}</Button>
                  <Button size="sm" className="whitespace-nowrap" onClick={() => edit('new')}>{t('items.library.newItem')}</Button>
                </div>
              )}
              {/* Always there, so that what a filter leaves is read out. */}
              <div className={cn('flex basis-full items-center gap-3 text-xs', !filtering && 'sr-only')}>
                <span role="status" className="text-stone-gray">{filtering && listed ? t('items.library.found', { count: items.length }) : ''}</span>
                {filtering && (
                  <button type="button" onClick={reset} className="text-brand-ink underline hover:text-brand-ink/80">{t('items.library.reset')}</button>
                )}
              </div>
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
              ) : items.length === 0 && !listed ? null : items.length === 0 ? (
                <div className="text-center py-12 px-6">
                  <Gem className="w-8 h-8 text-brand-ink/30 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm text-stone-gray/70 break-words">{emptyReason()}</p>
                  {!filtering && !archived && (
                    <>
                      <p className="mt-1 text-xs text-stone-gray/70">{t('items.examples.offer')}</p>
                      <Button size="sm" className="mt-3" onClick={() => setExamples(true)}>{t('items.examples.see')}</Button>
                    </>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-moss-green/10">
                  {items.map((item) => (
                    <li key={item.id} ref={item.id === savedId ? showSaved : undefined} tabIndex={item.id === savedId ? -1 : undefined} aria-label={item.name} className={cn('px-4 py-2.5 flex items-start gap-3', item.id === savedId && 'bg-brand/10 focus:outline-hidden')}>
                      <ItemGlyph icon={item.icon} />
                      <div className="flex-1 min-w-0 lg:flex lg:items-start lg:gap-4">
                        <div className="lg:flex-1 lg:min-w-0">
                          <div className="text-sm font-medium text-ink-black break-words">{item.name}</div>
                          <div className="text-[10px] lg:text-xs text-stone-gray/70">{`${kindLabel(item.kind, t)} · ${rarityLabel(item.rarity, t)}`}</div>
                          {item.effects.slice(0, EFFECTS_SHOWN).map((effect) => <p key={effect.id} className="mt-0.5 text-xs text-ink-secondary break-words">{describeEffect(effect, t)}</p>)}
                          {item.effects.length > EFFECTS_SHOWN && <p className="text-xs text-ink-muted">{t('items.library.moreEffects', { count: item.effects.length - EFFECTS_SHOWN })}</p>}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5 lg:mt-0 lg:shrink-0 lg:flex-nowrap">
                          {archived ? (
                            <RowButton
                              label={t('items.library.restore')}
                              onClick={() => void restore(item)}
                              disabled={busyId !== null}
                              icon={<ArchiveRestore className="w-3 h-3" aria-hidden="true" />}
                            />
                          ) : (
                            <>
                              <RowButton label={t('items.library.edit')} onClick={() => edit(item)} icon={<Pencil className="w-3 h-3" aria-hidden="true" />} />
                              <RowButton label={t('items.library.give')} onClick={() => setToGive(item)} icon={<Gift className="w-3 h-3" aria-hidden="true" />} />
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
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </SlideOver>
      {toGive && <GiveToCharacterDialog item={toGive} onClose={() => setToGive(null)} />}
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
      <ConfirmDialog
        isOpen={leaving !== null}
        title={t('items.editor.discardTitle')}
        message={t('items.editor.discardMessage')}
        confirmLabel={t('items.editor.discard')}
        cancelLabel={t('items.editor.keepEditing')}
        variant="warning"
        onConfirm={() => leaving && leave(leaving)}
        onCancel={() => setLeaving(null)}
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
      className={`flex items-center gap-1 whitespace-nowrap px-2 py-1 text-[10px] lg:text-xs rounded-cozy border transition-colors disabled:opacity-50 ${
        danger ? 'border-danger/20 text-danger-ink hover:bg-danger/10' : 'border-moss-green/20 text-brand-ink hover:bg-moss-green/10'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
