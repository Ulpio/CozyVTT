// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * CreatureLibrary
 * GM slide-over panel for browsing, searching, and placing creatures from the library.
 * Supports SRD creatures (global, read-only) and campaign-specific custom creatures.
 * Creatures are placed on the map via a "Place on Map" button that creates a token
 * with the creature's stats copied into the token's statBlock field.
 */

import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { DISPOSITION_PICKED, tokenPlaceholder } from '@/utils/tokenColours';
import { useState, useEffect, useEffectEvent, useCallback, useRef, type RefObject } from 'react';
import {
  X,
  Search,
  Loader2,
  BookOpen,
  Skull,
  Plus,
  Copy,
  ChevronDown,
  ChevronRight,
  MapPin,
  Star,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { optionalStorage } from '@/utils/optionalStorage';
import { placeTokens } from '@/utils/placeTokens';
import api from '@/services/api';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { byNamePt } from '@/utils/comparePt';
import { apiErrorMessage } from '@/utils/errors';
import { STAT_BLOCK_LIMITS, statBlockNumberBounds } from '@/constants/statBlockLimits';
import type { CompendiumBook, CreatureTemplate, NpcStatBlock } from '@/types';
import { TokenType, GameSystem, AssetType, TokenDisposition } from '@/types';
import {
  StatBlockViewer,
  buildCreatureStatBlock,
  ProficiencyEditor,
  FantasyD20ProficiencyEditor,
} from './npc-stat-blocks';
import { changeAbilitiesOrRating } from './npc-stat-blocks/statBlockProficiency';
import { FANTASY_D20_ATTRIBUTE_LABELS, readAttributeModifiers } from './npc-stat-blocks/fantasyD20StatBlock';
import PrintedSkillsEditor from './npc-stat-blocks/PrintedSkillsEditor';
import { creatureModel, scoreLabel, withGameSystem } from './npc-stat-blocks/creatureModel';
import NumberField from '@/components/ui/NumberField';
import { SCORE_BOX_CLASS } from './npc-stat-blocks/scoreBox';
import { ABILITY_KEYS, CHALLENGE_RATINGS, type AbilityKey } from '@/utils/rules/fifthEdition';
import { GAME_SYSTEM_SHORT_LABELS, isGameSystem, playedGameSystem } from '@/constants/game-systems';
import Button from '@/components/ui/Button';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import NoticeText from '@/components/common/NoticeText';
import { SRD_ATTRIBUTION, SRD_MODIFIED } from '@/constants/gameContentNotices';
import AssetPicker from '@/components/assets/AssetPicker';
import { extractAssetId } from '@/utils/assetUrl';
import { cn } from '@/utils/cn';
import { BackToList, useLibraryFormStep } from './libraryFormStep';

// ============================================
// Constants
// ============================================

// Challenge ratings come from the shared rules module so the filter dropdown
// and the creature form cannot drift apart — and so a CR the form offers is
// always one the proficiency-bonus table recognises.
const CR_OPTIONS = CHALLENGE_RATINGS;

const SOURCE_FILTERS = [
  { value: '', get label() { return i18n.t('creatureLibrary.allSources'); } },
  { value: 'srd', label: 'SRD 5.1' },
  { value: 'custom', get label() { return i18n.t('creatureLibrary.custom'); } },
];

/** The game system the SRD import seeds, whatever the campaign's. */
const SRD_SYSTEM_LABEL = GAME_SYSTEM_SHORT_LABELS[GameSystem.FIFTH_EDITION];

/**
 * The sentence the SRD 5.1's licence, CC BY 4.0, asks for wherever its
 * material is shown, and the line saying CozyVTT changed it: beside the
 * import, and at the foot of the library whenever it may list an SRD
 * creature. GAME_CONTENT_NOTICES.md has the full notices, and About CozyVTT
 * shows every system's credits.
 */
function SrdCredit({ className = '' }: { className?: string }) {
  return (
    <div className={`space-y-1 ${className}`}>
      <NoticeText text={SRD_ATTRIBUTION} className="text-xs text-ink-muted" />
      <NoticeText text={SRD_MODIFIED} className="text-xs text-ink-muted" />
    </div>
  );
}

/** How the GM last chose to place a creature, remembered from one opening to the next. */
interface Placement { hidden: boolean; showHp: boolean }

const PLACEMENT_KEY = 'cozyvtt-creature-placement';
const MAX_AT_ONCE = 10;

function storedPlacement(): Placement {
  try {
    const stored = JSON.parse(optionalStorage.getItem(PLACEMENT_KEY) ?? '{}') as Partial<Placement> | null;
    return { hidden: stored?.hidden === true, showHp: stored?.showHp !== false };
  } catch {
    return { hidden: false, showHp: true };
  }
}

// ============================================
// Props
// ============================================

interface CreatureLibraryProps {
  isOpen: boolean;
  onClose: () => void;
}

// ============================================
// Component
// ============================================

export default function CreatureLibrary({ isOpen, onClose }: CreatureLibraryProps) {
  const { t } = useTranslation();
  const { campaign, viewedMap } = useCampaign();
  // A campaign stored with a system CozyVTT no longer supports is one with none here.
  const campaignSystem = playedGameSystem(campaign?.gameSystem);

  // ── Search & filter state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  // The compendium's books (backend src/compendium): a creature whose source is
  // one is a book's, such as the Monster Manual's. Only the admin corrects
  // those, and nobody deletes them.
  const [books, setBooks] = useState<CompendiumBook[]>([]);
  const isAdmin = useOptionalAuth()?.user?.platformRole === 'ADMIN';
  useEffect(() => {
    Promise.resolve()
      .then(() => api.getCompendiumBooks())
      .then(setBooks)
      .catch(() => setBooks([]));
  }, []);
  const bookOf = (creature: CreatureTemplate) =>
    creature.campaignId == null ? books.find((b) => b.id === creature.source) : undefined;
  // The books other than the SRD, which has its own entry, before Custom.
  const sourceFilters = [
    ...SOURCE_FILTERS.slice(0, 2),
    ...books.filter((b) => b.id !== 'srd').map((b) => ({ value: b.id, label: b.name })),
    ...SOURCE_FILTERS.slice(2),
  ];
  const [crFilter, setCrFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  /**
   * Whether to limit the library to this campaign's game system.
   *
   * Defaults to doing so: a Horror d100 table has no use for the 5E SRD's
   * 322 monsters in its browse list. It stays a toggle rather than a hard rule
   * because only 5E ships SRD content, so a GM running anything else may
   * legitimately want to borrow a stat block as a starting point.
   */
  const [matchGameSystem, setMatchGameSystem] = useState(true);

  // ── Data state ──
  const [creatures, setCreatures] = useState<CreatureTemplate[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const LIMIT = 30;

  // ── UI state ──
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [placement, setPlacement] = useState(storedPlacement);
  const changePlacement = (next: Placement) => {
    setPlacement(next);
    optionalStorage.setItem(PLACEMENT_KEY, JSON.stringify(next));
  };
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingCreature, setEditingCreature] = useState<CreatureTemplate | null>(null);
  // The creature whose Delete button was clicked, until it is confirmed or cancelled.
  const [creatureToDelete, setCreatureToDelete] = useState<CreatureTemplate | null>(null);
  // On a narrow screen the form is a step of its own, in place of the list.
  const {
    asStep: formAsStep,
    compact,
    headingRef: formHeadingRef,
    createButtonRef: formCreateButtonRef,
    opened: formOpened,
    closed: formClosed,
  } = useLibraryFormStep(showCreateForm);

  // ── Favorites state ──
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [favoriteCreatures, setFavoriteCreatures] = useState<CreatureTemplate[]>([]);
  const [showFavorites, setShowFavorites] = useState(true);
  const [isLoadingFavorites, setIsLoadingFavorites] = useState(false);

  // ── SRD seed state ──
  const [srdCount, setSrdCount] = useState<number | null>(null);
  // Only an administrator may import the SRD creatures; the server says who.
  const [canSeed, setCanSeed] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<string | null>(null);
  // Kept apart from `error`, which every list load clears, so a failed
  // import's reason stays up when the list loads again.
  const [seedError, setSeedError] = useState<string | null>(null);

  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The search the list last loaded with. Opening the library loads the list
  // (the effect below); the search box's wait reloads it only for a search
  // that differs, where it used to fire on opening too and load it twice.
  const searchedFor = useRef(searchQuery);

  // ── Fetch creatures ──
  const fetchCreatures = useCallback(async (resetOffset = false) => {
    if (!campaign) return;
    setIsLoading(true);
    setError(null);

    const newOffset = resetOffset ? 0 : offset;
    if (resetOffset) setOffset(0);

    try {
      const result = await api.listCreatures(campaign.id, {
        search: searchQuery || undefined,
        source: sourceFilter || undefined,
        cr: crFilter || undefined,
        // A campaign with no system set has nothing to match against, so it
        // always sees everything.
        gameSystem: matchGameSystem ? (campaignSystem ?? undefined) : undefined,
        limit: LIMIT,
        offset: newOffset,
      });
      // The server pages by name in its own collation, which sends accented
      // names last; what has arrived is shown in the Portuguese order.
      if (resetOffset) {
        setCreatures([...result.creatures].sort(byNamePt));
      } else {
        setCreatures((prev) => (newOffset === 0 ? [...result.creatures] : [...prev, ...result.creatures]).sort(byNamePt));
      }
      setTotal(result.total);
    } catch {
      setError(t('creatureLibrary.loadFailed'));
    } finally {
      setIsLoading(false);
    }
  }, [campaign, offset, searchQuery, sourceFilter, crFilter, matchGameSystem, campaignSystem, t]);

  // Fetch on open and when filters change
  useEffect(() => {
    if (!isOpen || !campaign) return;
    searchedFor.current = searchQuery;
    fetchCreatures(true);
    // Also check seed status and load favorites
    api.getSeedStatus(campaign.id)
      .then((s) => { setSrdCount(s.srdCount); setCanSeed(s.canSeed === true); })
      .catch(() => {}); // non-critical
    setIsLoadingFavorites(true);
    api.listCreatureFavorites(campaign.id)
      .then((res) => {
        setFavoriteIds(new Set(res.favoriteIds));
        setFavoriteCreatures([...res.creatures].sort(byNamePt));
      })
      .catch(() => {})
      .finally(() => setIsLoadingFavorites(false));
    // matchGameSystem belongs here with the other filters: without it, toggling
    // between this campaign's system and all systems changed the dropdown but
    // never refetched the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fetches on opening and on a filter change; typing searches through the debounce below
  }, [isOpen, campaign?.id, sourceFilter, crFilter, matchGameSystem]);

  // Debounced search
  useEffect(() => {
    if (!isOpen || searchQuery === searchedFor.current) return;
    clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => {
      searchedFor.current = searchQuery;
      fetchCreatures(true);
    }, 300);
    return () => clearTimeout(searchTimeoutRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the search text changes, after a pause in typing
  }, [searchQuery]);

  // ── Seed SRD creatures ──
  const handleSeedSrd = useCallback(async () => {
    if (!campaign || isSeeding) return;
    setIsSeeding(true);
    setSeedResult(null);
    setSeedError(null);

    try {
      const result = await api.seedSrdCreatures(campaign.id);
      const updatedNote = result.updated ? t('creatureLibrary.seedUpdated', { updated: result.updated }) : '';
      setSeedResult(
        t('creatureLibrary.seeded', { created: result.created, updatedNote, skipped: result.skipped })
      );
      setSrdCount((result.alreadyExisted || 0) + result.created);
      // Refresh the list
      fetchCreatures(true);
    } catch (err) {
      setSeedError(apiErrorMessage(err) || t('creatureLibrary.seedFailed'));
    } finally {
      setIsSeeding(false);
    }
  }, [campaign, isSeeding, t, fetchCreatures]);

  // ── Place creature on map ──
  const handlePlace = useCallback(async (creature: CreatureTemplate, quantity: number) => {
    if (!campaign || !viewedMap) return;
    setPlacingId(creature.id);
    setError(null);

    const position = {
      x: Math.floor(viewedMap.width / 2),
      y: Math.floor(viewedMap.height / 2),
    };

    // HP from the creature's stat block; creatures saved before HP was tracked
    // fall back to 10, which the GM can adjust via NpcQuickEditor
    const hpMax = creature.statBlock?.hpMax ?? 10;

    try {
      const tokenPayload = {
        name: creature.name,
        imageUrl: creature.imageUrl || '',
        position,
        size: creature.size || { width: 1, height: 1 },
        type: TokenType.NPC,
        displayMode: creature.displayMode || 'pog',
        disposition: creature.disposition,
        hp: { current: hpMax, max: hpMax, temp: 0 },
        showHpBar: placement.showHp,
        visible: !placement.hidden,
        controlledBy: null,
        conditions: [],
        notes: '',
        initiative: null,
        statBlock: creature.statBlock,
        creatureTemplateId: creature.id,
      };

      const { placed, error: failure } = await placeTokens(campaign.id, viewedMap, Array.from({ length: quantity }, () => tokenPayload));
      if (placed.length === quantity) return;
      const reason = apiErrorMessage(failure);
      setError(placed.length === 0
        ? reason || t('creatureLibrary.placeFailed')
        : `${t('creatureLibrary.placedSome', { placed: placed.length, total: quantity })} ${reason ?? ''}`.trim());
    } finally {
      setPlacingId(null);
    }
  }, [campaign, t, viewedMap, placement]);

  // ── Duplicate creature ──
  const handleDuplicate = useCallback(async (creatureId: string) => {
    if (!campaign) return;
    try {
      const duplicate = await api.duplicateCreature(campaign.id, creatureId);
      setCreatures((prev) => [duplicate, ...prev]);
      setTotal((prev) => prev + 1);
    } catch (err) {
      setError(apiErrorMessage(err) || t('creatureLibrary.duplicateFailed'));
    }
  }, [campaign, t]);

  // ── Delete creature ──
  const handleDelete = useCallback(async (creatureId: string) => {
    if (!campaign) return;
    setCreatureToDelete(null);
    try {
      await api.deleteCreature(campaign.id, creatureId);
      setCreatures((prev) => prev.filter((c) => c.id !== creatureId));
      // A favourite goes from Favorites too, whichever list it was deleted from.
      setFavoriteCreatures((prev) => prev.filter((c) => c.id !== creatureId));
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        next.delete(creatureId);
        return next;
      });
      setTotal((prev) => prev - 1);
      if (expandedId === creatureId) setExpandedId(null);
    } catch (err) {
      setError(apiErrorMessage(err) || t('creatureLibrary.deleteFailed'));
    }
  }, [campaign, expandedId, t]);

  // ── Edit creature (opens form with pre-filled data) ──
  // A wide screen folds the row away to make room for the form under the
  // list. On a narrow one the list is out of sight while the form is open,
  // and the row stays open so its Edit button can take focus back.
  const handleEdit = useCallback((creature: CreatureTemplate, opener: HTMLElement) => {
    setEditingCreature(creature);
    setShowCreateForm(true);
    if (!compact) setExpandedId(null);
    formOpened(opener);
  }, [compact, formOpened]);

  const closeForm = useCallback(() => {
    setShowCreateForm(false);
    setEditingCreature(null);
    formClosed();
  }, [formClosed]);

  // ── Handle edit completion ──
  const handleEdited = useCallback((updated: CreatureTemplate) => {
    setCreatures((prev) => prev.map((c) => c.id === updated.id ? updated : c));
    setFavoriteCreatures((prev) => prev.map((c) => c.id === updated.id ? updated : c));
    closeForm();
  }, [closeForm]);

  // ── Toggle favorite ──
  const handleToggleFavorite = useCallback(async (creatureId: string) => {
    if (!campaign) return;
    try {
      const { favorited } = await api.toggleCreatureFavorite(campaign.id, creatureId);
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (favorited) {
          next.add(creatureId);
        } else {
          next.delete(creatureId);
        }
        return next;
      });
      if (favorited) {
        // Add to favorites list — find from main list or fetch
        const creature = creatures.find((c) => c.id === creatureId);
        if (creature) {
          setFavoriteCreatures((prev) => [...prev, creature].sort(byNamePt));
        } else {
          // Creature might not be loaded yet — fetch it
          try {
            const fetched = await api.getCreature(campaign.id, creatureId);
            setFavoriteCreatures((prev) => [...prev, fetched].sort(byNamePt));
          } catch { /* non-critical */ }
        }
      } else {
        setFavoriteCreatures((prev) => prev.filter((c) => c.id !== creatureId));
      }
    } catch (err) {
      setError(apiErrorMessage(err) || t('creatureLibrary.favouritesFailed'));
    }
  }, [campaign, creatures, t]);

  // ── Load more ──
  const handleLoadMore = () => {
    const newOffset = offset + LIMIT;
    setOffset(newOffset);
  };

  const loadNextPage = useEffectEvent(() => fetchCreatures(false));
  useEffect(() => {
    if (offset > 0) loadNextPage();
  }, [offset]);

  const hasMore = creatures.length < total;

  // The SRD 5.1 is credited wherever its material may be shown: an SRD
  // creature in the list or under Favorites, or a custom one on an instance
  // that holds SRD creatures, as a copy of one is custom and nothing on it
  // says where it came from.
  const listed = [...creatures, ...favoriteCreatures];
  const mayListSrdCreature = listed.some((c) => c.source === 'srd') || ((srdCount ?? 0) > 0 && listed.length > 0);

  return (
    <>
    <SlideOver
      open={isOpen}
      onClose={onClose}
      side="left"
      backdropClassName="bg-black/40"
      className="max-w-md bg-paper-white shadow-2xl flex flex-col"
    >
      {/* ── Header ── */}
      <div className="flex items-center gap-3 px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
        <Skull className="w-5 h-5 text-brand-ink shrink-0" />
        <SlideOverTitle className="flex-1 text-base font-bold text-brand-ink">
          {t('creatureLibrary.title')}
        </SlideOverTitle>
        <span className="text-xs text-stone-gray/60">
          {t('creatureLibrary.count', { count: total })}
        </span>
        <SlideOverClose className="btn-secondary p-1.5 shrink-0" iconClassName="w-4 h-4" title={t('common.close')} />
      </div>

      {/* ── The list, with its search and filters: out of sight while the
          form is a step of its own, and kept mounted, so the control that
          opened the form is there to take focus back. Hidden by its class,
          which needs no help from the base styles' [hidden] rule against
          `contents`, and by the attribute, for assistive technology ── */}
      <div hidden={formAsStep} className={formAsStep ? 'hidden' : 'contents'}>
      {/* ── Search & Filters ── */}
      <div className="px-4 py-3 border-b border-moss-green/10 space-y-2">
        {/* Search bar */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-gray/50" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('creatureLibrary.search')}
            className="input-cozy w-full pl-8 text-sm"
          />
        </div>

        {/* Filter toggle */}
        <button
          onClick={() => setShowFilters(!showFilters)}
          className="touch-target flex items-center gap-1 text-xs text-brand-ink hover:text-brand-ink/80 transition-colors"
        >
          {showFilters ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          {t('creatureLibrary.filters')}
        </button>

        {/* Filter controls */}
        {showFilters && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="input-cozy text-xs flex-1"
              >
                {sourceFilters.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
              <select
                value={crFilter}
                onChange={(e) => setCrFilter(e.target.value)}
                className="input-cozy text-xs w-20"
              >
                <option value="">{t('creatureLibrary.allCr')}</option>
                {CR_OPTIONS.map((cr) => (
                  <option key={cr} value={cr}>{t('creatureLibrary.cr', { cr })}</option>
                ))}
              </select>
            </div>
            {/* Only meaningful when the campaign has a system to match. */}
            {campaignSystem && (
              <select
                aria-label={t('creatureLibrary.systemFilter')}
                value={matchGameSystem ? 'campaign' : 'all'}
                onChange={(e) => setMatchGameSystem(e.target.value === 'campaign')}
                className="input-cozy text-xs w-full"
              >
                <option value="campaign">
                  {t('creatureLibrary.systemOnly', { system: GAME_SYSTEM_SHORT_LABELS[campaignSystem] })}
                </option>
                <option value="all">{t('creatureLibrary.allSystems')}</option>
              </select>
            )}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex gap-2">
          {/* An empty form, in place of a creature's edit form that a wide
              screen may show under the list, as New Template does. */}
          <button
            ref={formCreateButtonRef}
            onClick={(e) => { setEditingCreature(null); setShowCreateForm(true); formOpened(e.currentTarget); }}
            className="touch-target flex items-center gap-1 text-xs text-brand-ink hover:text-brand-ink/80 transition-colors"
          >
            <Plus className="w-3 h-3" />{' '}{t('creatureLibrary.createCustom')}
          </button>
          {/* The label names the system it imports: this seeds the 5E
              bestiary whatever the campaign's system, which was not
              obvious from a bare "Import SRD Creatures". */}
          {srdCount === 0 && canSeed && (
            <button
              onClick={handleSeedSrd}
              disabled={isSeeding}
              className="flex items-center gap-1 text-xs text-info-ink hover:text-info-ink transition-colors"
            >
              {isSeeding ? (
                <><Loader2 className="w-3 h-3 animate-spin" />{' '}{t('creatureLibrary.seeding')}</>
              ) : (
                <><BookOpen className="w-3 h-3" />{' '}{t('creatureLibrary.importSrd', { system: SRD_SYSTEM_LABEL })}</>
              )}
            </button>
          )}
        </div>
        {seedResult && (
          <div className="text-[10px] text-success-ink bg-success/10 rounded-sm px-2 py-1">
            {seedResult}
          </div>
        )}
      </div>

      {/* ── Error ── */}
      {[error, seedError].filter(Boolean).map((message) => (
        <div key={message} className="mx-4 mt-2 text-xs text-danger-ink bg-danger/10 border border-danger/20 rounded-cozy px-3 py-2">
          {message}
        </div>
      ))}

      {/* ── Favorites Section ── */}
      {favoriteCreatures.length > 0 && (
        <div className="border-b border-moss-green/20">
          <button
            onClick={() => setShowFavorites(!showFavorites)}
            className="touch-target w-full flex items-center justify-between px-4 py-2 hover:bg-moss-green/5 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Star className="w-3.5 h-3.5 text-warning-ink fill-warning" />
              <span className="text-xs font-semibold text-stone-gray uppercase tracking-wide">
                {t('creatureLibrary.favorites')}
              </span>
              <span className="text-[10px] text-stone-gray/50">({favoriteCreatures.length})</span>
            </div>
            {showFavorites ? (
              <ChevronDown className="w-3.5 h-3.5 text-stone-gray/40" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-stone-gray/40" />
            )}
          </button>
          {showFavorites && (
            <div className="divide-y divide-moss-green/10 bg-warning/2">
              {isLoadingFavorites ? (
                <div className="flex items-center gap-2 text-stone-gray text-xs py-3 px-4">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {t('creatureLibrary.loadingFavorites')}
                </div>
              ) : (
                favoriteCreatures.map((creature) => (
                  <CreatureRow
                    key={`fav-${creature.id}`}
                    creature={creature}
                    isExpanded={expandedId === creature.id}
                    isPlacing={placingId === creature.id}
                    isFavorite={true}
                    gameSystem={campaignSystem}
                    onToggle={() => setExpandedId(expandedId === creature.id ? null : creature.id)}
                    onPlace={(quantity) => handlePlace(creature, quantity)}
                    placement={placement}
                    onPlacementChange={changePlacement}
                    placeBusy={placingId !== null}
                    onDuplicate={() => handleDuplicate(creature.id)}
                    onDelete={() => setCreatureToDelete(creature)}
                    onToggleFavorite={() => handleToggleFavorite(creature.id)}
                    onEdit={(opener) => handleEdit(creature, opener)}
                    bookName={bookOf(creature)?.name}
                    canEdit={bookOf(creature) ? isAdmin : creature.source !== 'srd'}
                    canDelete={!bookOf(creature) && creature.source !== 'srd'}
                  />
                ))
              )}
              <p className="text-[9px] text-stone-gray/40 px-4 py-1.5 italic">
                {t('creatureLibrary.favoritesPerCampaign')}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Creature List ── */}
      <div className="flex-1 overflow-y-auto">
        {isLoading && creatures.length === 0 ? (
          <div className="flex items-center justify-center py-12 text-stone-gray">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            {t('creatureLibrary.loading')}
          </div>
        ) : creatures.length === 0 ? (
          <div className="text-center py-12 px-6">
            <Skull className="w-8 h-8 text-brand-ink/30 mx-auto mb-2" />
            <p className="text-sm text-stone-gray/70">
              {searchQuery ? t('creatureLibrary.noMatch') : t('creatureLibrary.empty')}
            </p>
            {/* The likeliest reason a non-5E campaign looks empty: only
                5E ships SRD content, and the library defaults to this
                campaign's system. Say so rather than looking broken. */}
            {!searchQuery && matchGameSystem && campaignSystem && (srdCount ?? 0) > 0 && (
              <p className="mt-2 text-xs text-stone-gray/60">
                {t('creatureLibrary.showingOnly', { system: GAME_SYSTEM_SHORT_LABELS[campaignSystem] })}{' '}
                <button
                  type="button"
                  onClick={() => { setMatchGameSystem(false); setShowFilters(true); }}
                  className="underline hover:text-brand-ink"
                >
                  {t('creatureLibrary.showAllSystems')}
                </button>{' '}
                {t('creatureLibrary.toBrowseOthers')}
              </p>
            )}
            {!searchQuery && srdCount === 0 && !canSeed && (
              <p className="mt-4 text-xs text-stone-gray/60">
                {t('creatureLibrary.srdMissing', { system: SRD_SYSTEM_LABEL })}
              </p>
            )}
            {!searchQuery && srdCount === 0 && canSeed && (
              <div className="mt-4 space-y-2">
                <p className="text-xs text-stone-gray/60">
                  {t('creatureLibrary.srdOffer', { system: SRD_SYSTEM_LABEL })}
                </p>
                <Button
                  onClick={handleSeedSrd}
                  disabled={isSeeding}
                  className="text-xs py-2 px-4"
                >
                  {isSeeding ? (
                    <><Loader2 className="w-3 h-3 animate-spin inline mr-1" />{' '}{t('creatureLibrary.importing')}</>
                  ) : (
                    t('creatureLibrary.importSrdCreatures', { system: SRD_SYSTEM_LABEL })
                  )}
                </Button>
                <SrdCredit />
              </div>
            )}
            {!searchQuery && (srdCount === null || srdCount > 0) && (
              <p className="text-xs text-stone-gray/50 mt-1">
                {t('creatureLibrary.tryFilters')}
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-moss-green/10">
            {creatures.map((creature) => (
              <CreatureRow
                key={creature.id}
                creature={creature}
                isExpanded={expandedId === creature.id}
                isPlacing={placingId === creature.id}
                isFavorite={favoriteIds.has(creature.id)}
                gameSystem={campaignSystem}
                onToggle={() => setExpandedId(expandedId === creature.id ? null : creature.id)}
                onPlace={(quantity) => handlePlace(creature, quantity)}
                placement={placement}
                onPlacementChange={changePlacement}
                placeBusy={placingId !== null}
                onDuplicate={() => handleDuplicate(creature.id)}
                onDelete={() => setCreatureToDelete(creature)}
                onToggleFavorite={() => handleToggleFavorite(creature.id)}
                onEdit={(opener) => handleEdit(creature, opener)}
                bookName={bookOf(creature)?.name}
                canEdit={bookOf(creature) ? isAdmin : creature.source !== 'srd'}
                canDelete={!bookOf(creature) && creature.source !== 'srd'}
              />
            ))}

            {/* Load more */}
            {hasMore && (
              <div className="p-4 text-center">
                <Button
                  onClick={handleLoadMore}
                  disabled={isLoading}
                  variant="secondary" className="text-xs"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
                      {t('common.loading')}
                    </>
                  ) : (
                    t('creatureLibrary.loadMore', { shown: creatures.length, total })
                  )}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      {mayListSrdCreature && (
        <SrdCredit className="px-4 py-2 border-t border-moss-green/10" />
      )}
      </div>{/* the list */}

      {formAsStep && <BackToList onClick={closeForm} />}

      {/* ── Create / Edit Custom Form: under the list, or in its place on a
          narrow screen ── */}
      {showCreateForm && (
        // Keyed on the creature being edited so switching directly from
        // one creature to another remounts the form. handleEdit leaves
        // showCreateForm true, so without this the form kept the previous
        // creature's field state and saving wrote those stats onto the
        // newly selected creature.
        <CreatureForm
          key={editingCreature?.id ?? 'new'}
          campaignId={campaign?.id || ''}
          gameSystem={campaignSystem}
          editingCreature={editingCreature}
          asStep={formAsStep}
          headingRef={formHeadingRef}
          onCreated={(creature) => {
            setCreatures((prev) => [creature, ...prev]);
            setTotal((prev) => prev + 1);
            closeForm();
          }}
          onEdited={handleEdited}
          onCancel={closeForm}
        />
      )}
    </SlideOver>
    <ConfirmDialog
      isOpen={creatureToDelete !== null}
      title={t('creatureLibrary.deleteTitle')}
      message={t('creatureLibrary.deleteMessage', { name: creatureToDelete?.name ?? '' })}
      confirmLabel={t('creatureLibrary.delete')}
      variant="danger"
      onConfirm={() => creatureToDelete && handleDelete(creatureToDelete.id)}
      onCancel={() => setCreatureToDelete(null)}
    />
    </>
  );
}

// ============================================
// Creature Row
// ============================================

interface CreatureRowProps {
  creature: CreatureTemplate;
  isExpanded: boolean;
  isPlacing: boolean;
  isFavorite: boolean;
  gameSystem: GameSystem | null;
  onToggle: () => void;
  onPlace: (quantity: number) => Promise<void>;
  placement: Placement;
  onPlacementChange: (next: Placement) => void;
  /** A creature is on its way to the map, this one or another: the next waits, so both do not pick the same square. */
  placeBusy: boolean;
  onDuplicate: () => void;
  onDelete: () => void;
  onToggleFavorite: () => void;
  /** Called with the Edit button, which takes focus back when the form's step closes. */
  onEdit: (opener: HTMLElement) => void;
  /** The book the creature comes from, when it is a book's (the Monster Manual's, say). */
  bookName?: string;
  /** Whether to offer Edit: a campaign's own creature, or a book's for the admin. */
  canEdit: boolean;
  /** Whether to offer Delete: a campaign's own creature only. */
  canDelete: boolean;
}

function CreatureRow({
  creature,
  isExpanded,
  isPlacing,
  isFavorite,
  gameSystem,
  onToggle,
  onPlace,
  placement,
  onPlacementChange,
  placeBusy,
  onDuplicate,
  onDelete,
  onToggleFavorite,
  onEdit,
  bookName,
  canEdit,
  canDelete,
}: CreatureRowProps) {
  const { t } = useTranslation();
  const statBlock = creature.statBlock as NpcStatBlock;

  return (
    <div>
      {/* Summary row. The star is a button of its own, laid over the row's
          button in the gap left for it: a button inside a button is not valid
          HTML, and a screen reader read the two as one control. */}
      <div className="relative hover:bg-moss-green/5 transition-colors">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isExpanded}
          className="w-full text-left px-4 py-2.5 flex items-center gap-3"
        >
          {/* Creature avatar — image if available, colored initial otherwise */}
          {creature.imageUrl ? (
            <img
              src={creature.imageUrl}
              alt={creature.name}
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-moss-green/20"
            />
          ) : (
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 font-bold text-sm ${tokenPlaceholder('npc', creature.disposition)}`}
            >
              {creature.name.charAt(0).toUpperCase()}
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-ink-black truncate">{creature.name}</div>
            <div className="text-[10px] text-stone-gray/60 flex gap-2">
              {/* A rating kept from before on a creature of a system with none (creatureModel) stays stored, unshown. */}
              {creature.challengeRating && creatureModel(creature.gameSystem) !== 'printed' && <span>{t('creatureLibrary.cr', { cr: creature.challengeRating })}</span>}
              {statBlock.creatureType && <span className="truncate">{statBlock.creatureType}</span>}
            </div>
          </div>

          {/* Source badge */}
          <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
            creature.source === 'srd'
              ? 'bg-info/10 text-info-ink'
              : 'bg-moss-green/10 text-brand-ink'
          }`}>
            {bookName && creature.source !== 'srd' ? bookName : creature.source === 'srd' ? 'SRD' : t('creatureLibrary.customBadge')}
          </span>

          {/* Room for the favourite star: a finger's width on a touch screen. */}
          <span className="w-4.5 pointer-coarse:w-11 shrink-0" aria-hidden="true" />

          {/* Expand icon */}
          {isExpanded ? (
            <ChevronDown className="w-4 h-4 text-stone-gray/40 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-stone-gray/40 shrink-0" />
          )}
        </button>

        {/* Favorite star, over the room left for it: the row's right padding,
            the chevron and the gap before it come to 2.75rem. */}
        <button
          type="button"
          onClick={onToggleFavorite}
          className="touch-target absolute top-1/2 right-11 -translate-y-1/2 inline-flex items-center justify-center p-0.5 rounded-sm hover:bg-warning/10 transition-colors"
          title={isFavorite ? t('creatureLibrary.unfavorite') : t('creatureLibrary.favorite')}
          aria-label={isFavorite ? t('creatureLibrary.unfavorite') : t('creatureLibrary.favorite')}
        >
          <Star className={`w-3.5 h-3.5 transition-colors ${
            isFavorite
              ? 'text-warning-ink fill-warning'
              : 'text-stone-gray/30 hover:text-warning-ink'
          }`} />
        </button>
      </div>

      {/* Expanded details */}
      {isExpanded && (
        <div className="px-4 pb-3 space-y-2">
          <PlaceControls isPlacing={isPlacing} busy={placeBusy} onPlace={onPlace} placement={placement} onPlacementChange={onPlacementChange} />

          {/* Action buttons */}
          <div className="flex gap-2">
            {canEdit && (
              <button
                onClick={(e) => onEdit(e.currentTarget)}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-moss-green/20 text-brand-ink hover:bg-moss-green/10 transition-colors"
                title={t('creatureLibrary.editTitle')}
              >
                <Pencil className="w-3 h-3" />{' '}{t('creatureLibrary.edit')}
              </button>
            )}
            <button
              onClick={onDuplicate}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-moss-green/20 text-stone-gray hover:border-moss-green/40 transition-colors"
              title={t('creatureLibrary.duplicateTitle')}
            >
              <Copy className="w-3 h-3" />{' '}{t('creatureLibrary.duplicate')}
            </button>
            {canDelete && (
              <button
                onClick={onDelete}
                aria-label={t('creatureLibrary.deleteNamed', { name: creature.name })}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-danger/20 text-danger-ink hover:bg-danger/10 transition-colors"
              >
                <Trash2 className="w-3 h-3" />{' '}{t('creatureLibrary.delete')}
              </button>
            )}
          </div>

          {/* Stat block viewer */}
          <div className="glass-panel p-3 max-h-80 overflow-y-auto">
            <StatBlockViewer
              statBlock={statBlock}
              tokenName={creature.name}
              gameSystem={gameSystem}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** Place on Map, with how many and how they go in. Drawn anew each time a row is opened, so the count starts at one. */
function PlaceControls({ isPlacing, busy, onPlace, placement, onPlacementChange }: { isPlacing: boolean; busy: boolean } & Pick<CreatureRowProps, 'onPlace' | 'placement' | 'onPlacementChange'>) {
  const { t } = useTranslation();
  const [quantity, setQuantity] = useState(1);
  const place = async () => {
    await onPlace(quantity);
    setQuantity(1);
  };
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <select
          aria-label={t('creatureLibrary.quantity')}
          title={t('creatureLibrary.quantity')}
          value={quantity}
          onChange={(e) => setQuantity(Number(e.target.value))}
          disabled={busy}
          className="input-cozy w-16 shrink-0 py-1 text-xs"
        >
          {Array.from({ length: MAX_AT_ONCE }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <button
          onClick={() => void place()}
          disabled={busy}
          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-cozy bg-moss-green/10 text-brand-ink border border-moss-green/30 hover:bg-moss-green/15 transition-colors font-medium"
        >
          {isPlacing ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <MapPin className="w-3 h-3" />
          )}
          {isPlacing ? t('creatureLibrary.placing') : t('creatureLibrary.place')}
        </button>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={placement.hidden}
            onChange={(e) => onPlacementChange({ ...placement, hidden: e.target.checked })}
            className="rounded-sm"
          />
          <span className="text-xs text-stone-gray">{t('creatureLibrary.placeHidden')}</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={placement.showHp}
            onChange={(e) => onPlacementChange({ ...placement, showHp: e.target.checked })}
            className="rounded-sm"
          />
          <span className="text-xs text-stone-gray">{t('creatureLibrary.showHp')}</span>
        </label>
      </div>
    </div>
  );
}

// ============================================
// Name/Description pair list — reusable for traits, actions, etc.
// ============================================

function NameDescriptionList({
  label,
  items,
  onChange,
}: {
  label: string;
  items: Array<{ name: string; description: string }>;
  onChange: (items: Array<{ name: string; description: string }>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-[10px] text-stone-gray font-medium">{label}</label>
        <button
          type="button"
          onClick={() => onChange([...items, { name: '', description: '' }])}
          disabled={items.length >= STAT_BLOCK_LIMITS.maxListEntries}
          className="text-[10px] text-brand-ink hover:text-brand-ink/80 flex items-center gap-0.5 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Plus className="w-2.5 h-2.5" />{' '}{t('creatureLibrary.add')}
        </button>
      </div>
      {items.map((item, i) => (
        <div key={i} className="flex gap-1.5 items-start">
          <div className="flex-1 space-y-1">
            <input
              type="text"
              value={item.name}
              onChange={(e) => {
                const updated = [...items];
                updated[i] = { ...updated[i], name: e.target.value };
                onChange(updated);
              }}
              placeholder={t('statBlock.entryNameShort')}
              maxLength={STAT_BLOCK_LIMITS.maxEntryNameLength}
              className="input-cozy w-full text-[11px]"
            />
            <textarea
              value={item.description}
              onChange={(e) => {
                const updated = [...items];
                updated[i] = { ...updated[i], description: e.target.value };
                onChange(updated);
              }}
              placeholder={t('statBlock.entryDescriptionShort')}
              maxLength={STAT_BLOCK_LIMITS.maxEntryDescriptionLength}
              rows={2}
              className="input-cozy w-full text-[11px] resize-y"
            />
          </div>
          <button
            type="button"
            onClick={() => onChange(items.filter((_, idx) => idx !== i))}
            className="p-1 text-danger-ink hover:text-danger-ink shrink-0 mt-0.5"
            title={t('statBlock.remove')}
            aria-label={t('statBlock.remove')}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ============================================
// Creature Form — Create & Edit
// ============================================

interface CreatureFormProps {
  campaignId: string;
  gameSystem: GameSystem | null;
  editingCreature: CreatureTemplate | null;
  /** The form is a step of its own, in the list's place: it fills the panel. */
  asStep: boolean;
  /** For the heading, which takes focus as the step opens. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  onCreated: (creature: CreatureTemplate) => void;
  onEdited: (creature: CreatureTemplate) => void;
  onCancel: () => void;
}

function CreatureForm({ campaignId, gameSystem, editingCreature, asStep, headingRef, onCreated, onEdited, onCancel }: CreatureFormProps) {
  const { t } = useTranslation();
  const isEdit = !!editingCreature;
  const sb = editingCreature?.statBlock;

  // ── Basic fields ──
  const [name, setName] = useState(editingCreature?.name ?? '');
  const [creatureType, setCreatureType] = useState(editingCreature?.creatureType ?? sb?.creatureType ?? '');
  const [alignment, setAlignment] = useState(editingCreature?.alignment ?? sb?.alignment ?? '');
  const [cr, setCr] = useState(editingCreature?.challengeRating ?? sb?.challengeRating ?? '');
  const [ac, setAc] = useState(sb?.ac ?? 10);
  const [speed, setSpeed] = useState(sb?.speed ?? '30 ft.');
  const [hpMax, setHpMax] = useState(sb?.hpMax ?? 10);
  const [str, setStr] = useState(sb?.abilities?.str ?? 10);
  const [dex, setDex] = useState(sb?.abilities?.dex ?? 10);
  const [con, setCon] = useState(sb?.abilities?.con ?? 10);
  const [int, setInt] = useState(sb?.abilities?.int ?? 10);
  const [wis, setWis] = useState(sb?.abilities?.wis ?? 10);
  const [cha, setCha] = useState(sb?.abilities?.cha ?? 10);
  const [disposition, setDisposition] = useState<TokenDisposition>(
    editingCreature?.disposition ?? TokenDisposition.HOSTILE
  );

  // ── Image field ──
  const [imageUrl, setImageUrl] = useState(editingCreature?.imageUrl ?? '');

  // ── Advanced stat block fields ──
  const [showAdvanced, setShowAdvanced] = useState(isEdit && !!(sb?.traits?.length || sb?.actions?.length));
  const [traits, setTraits] = useState<Array<{ name: string; description: string }>>(sb?.traits ?? []);
  const [actions, setActions] = useState<Array<{ name: string; description: string }>>(sb?.actions ?? []);
  const [bonusActions, setBonusActions] = useState<Array<{ name: string; description: string }>>(sb?.bonusActions ?? []);
  const [reactions, setReactions] = useState<Array<{ name: string; description: string }>>(sb?.reactions ?? []);
  const [legendaryActions, setLegendaryActions] = useState<Array<{ name: string; description: string }>>(sb?.legendaryActions ?? []);
  const [damageVulnerabilities, setDamageVulnerabilities] = useState(sb?.damageVulnerabilities ?? '');
  const [damageResistances, setDamageResistances] = useState(sb?.damageResistances ?? '');
  const [damageImmunities, setDamageImmunities] = useState(sb?.damageImmunities ?? '');
  const [conditionImmunities, setConditionImmunities] = useState(sb?.conditionImmunities ?? '');
  const [senses, setSenses] = useState(sb?.senses ?? '');
  const [languages, setLanguages] = useState(sb?.languages ?? '');

  // Saves, skills and their proficiency metadata are edited together by
  // ProficiencyEditor, which works on a whole stat block. Holding just those
  // three fields here keeps the rest of the form's flat state untouched.
  const [proficiencyFields, setProficiencyFields] = useState<
    Pick<NpcStatBlock, 'savingThrows' | 'skills' | 'proficiencies'>
  >({
    savingThrows: sb?.savingThrows,
    skills: sb?.skills,
    proficiencies: sb?.proficiencies,
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Fantasy d20 rates creatures by Level rather than Challenge Rating, and
  // stores printed modifiers instead of deriving them; Horror d100 has no
  // rating at all, and stores what is typed.
  const model = creatureModel(gameSystem);
  const isFantasyD20 = model === 'fantasyD20';
  const { minScore, maxScore } = statBlockNumberBounds(gameSystem);
  const [level, setLevel] = useState<number | undefined>(sb?.level);

  // The stat block the proficiency editor sees: live ability scores and CR from
  // this form (both feed the derived bonuses) plus the proficiency state above.
  const workingStatBlock: NpcStatBlock = {
    ac,
    hpMax,
    speed,
    abilities: { str, dex, con, int, wis, cha },
    challengeRating: cr || undefined,
    level,
    ...proficiencyFields,
  };

  // Ability scores and CR feed every derived save and skill, so a change
  // moves them, as in the token editor: the form used to show the new totals
  // and save the old ones. Only 5E works anything out from them.
  const changeNumbers = (changes: Partial<Pick<NpcStatBlock, 'abilities' | 'challengeRating'>>) => {
    if (model !== 'derived') return;
    const next = changeAbilitiesOrRating(workingStatBlock, changes);
    setProficiencyFields({ savingThrows: next.savingThrows, skills: next.skills, proficiencies: next.proficiencies });
  };
  const scoreSetters: Record<AbilityKey, (value: number) => void> = {
    str: setStr, dex: setDex, con: setCon, int: setInt, wis: setWis, cha: setCha,
  };
  const changeScore = (ability: AbilityKey, value: number) => {
    scoreSetters[ability](value);
    changeNumbers({ abilities: { ...workingStatBlock.abilities, [ability]: value } });
  };

  // A Fantasy d20 stat block holds attribute modifiers (the token editor writes
  // them, and rolls and the viewer read them); there is no score behind them.
  const [attributeModifiers, setAttributeModifiers] = useState<Record<AbilityKey, number>>(() =>
    readAttributeModifiers(sb ?? workingStatBlock)
  );


  const handleSubmit = async () => {
    if (!name.trim()) {
      setFormError(t('creatureLibrary.nameRequired'));
      return;
    }
    setIsSubmitting(true);
    setFormError(null);

    // Merge the proficiency edits over the source before assembling, so the
    // carry-forward below sees the current saves and skills. The stat block is
    // named for the campaign's game system, as the creature is.
    const source = withGameSystem({ ...sb, ...proficiencyFields }, gameSystem);
    const statBlock = buildCreatureStatBlock({ ...source, level, ...(isFantasyD20 ? { attributeModifiers } : {}) }, {
      ac,
      hpMax,
      speed,
      abilities: { str, dex, con, int, wis, cha },
      creatureType,
      alignment,
      challengeRating: cr,
      traits,
      actions,
      bonusActions,
      reactions,
      legendaryActions,
      damageVulnerabilities,
      damageResistances,
      damageImmunities,
      conditionImmunities,
      senses,
      languages,
    });

    // A creature stored with a system this build does not know keeps it. The
    // form plays it as none, and sending that would store none in its place.
    const keepStoredSystem = editingCreature?.gameSystem != null && !isGameSystem(editingCreature.gameSystem);
    const payload = {
      name: name.trim(),
      ...(keepStoredSystem ? {} : { gameSystem }),
      challengeRating: cr || null,
      creatureType: creatureType || null,
      alignment: alignment || null,
      imageUrl: imageUrl || null,
      statBlock,
      size: editingCreature?.size ?? { width: 1, height: 1 },
      disposition,
      displayMode: editingCreature?.displayMode ?? 'pog' as const,
    };

    try {
      if (isEdit && editingCreature) {
        const updated = await api.updateCreature(campaignId, editingCreature.id, payload);
        onEdited(updated);
      } else {
        const creature = await api.createCreature(campaignId, payload);
        onCreated(creature);
      }
    } catch (err) {
      setFormError(apiErrorMessage(err) || (isEdit ? t('creatureLibrary.updateFailed') : t('creatureLibrary.createFailed')));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={cn(
        'bg-parchment/40 p-4 space-y-3 overflow-y-auto',
        asStep ? 'flex-1 min-h-0' : 'border-t border-moss-green/20 max-h-[70vh]'
      )}
    >
      <div className="flex items-center justify-between">
        <h3 ref={headingRef} tabIndex={-1} className="text-xs font-semibold text-brand-ink uppercase tracking-wide">
          {isEdit ? t('creatureLibrary.formEdit') : t('creatureLibrary.formCreate')}
        </h3>
        {/* As a step, Back to the list above the form does this. */}
        {!asStep && (
          <button onClick={onCancel} aria-label={t('creatureLibrary.closeForm')} className="text-stone-gray hover:text-stone-gray/80 p-0.5">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {formError && (
        <div className="text-xs text-danger-ink bg-danger/10 rounded-sm px-2 py-1">{formError}</div>
      )}

      {/* Name */}
      <div>
        <label className="text-[10px] text-stone-gray block mb-0.5">{t('creatureLibrary.name')}</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('creatureLibrary.namePlaceholder')}
          maxLength={STAT_BLOCK_LIMITS.maxNameLength}
          className="input-cozy w-full text-sm"
        />
      </div>

      {/* Image — browse the campaign's token assets or upload a new one.
          Uploads go through the same endpoint as before, so magic-byte
          validation and the campaign scope are unchanged. */}
      <AssetPicker
        label={t('creatureLibrary.tokenImage')}
        type={AssetType.TOKEN}
        campaignId={campaignId}
        selectedAssetId={extractAssetId(imageUrl)}
        onSelect={(asset) => setImageUrl(asset ? asset.id : '')}
        columns={5}
        searchPlaceholder={t('creatureLibrary.searchImages')}
        emptyMessage={t('creatureLibrary.noImages')}
      />

      {/* Type & Alignment */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.creatureType')}</label>
          <input
            type="text"
            value={creatureType}
            onChange={(e) => setCreatureType(e.target.value)}
            placeholder={t('creatureLibrary.typePlaceholder')}
            maxLength={STAT_BLOCK_LIMITS.maxCreatureTypeLength}
            className="input-cozy w-full text-xs"
          />
        </div>
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.alignment')}</label>
          <input
            type="text"
            value={alignment}
            onChange={(e) => setAlignment(e.target.value)}
            placeholder={t('statBlock.alignmentPlaceholder')}
            maxLength={STAT_BLOCK_LIMITS.maxAlignmentLength}
            className="input-cozy w-full text-xs"
          />
        </div>
      </div>

      {/* AC, CR, HP, Speed */}
      <div className="grid grid-cols-4 gap-2">
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.ac')}</label>
          <input
            type="number"
            value={ac}
            onChange={(e) => setAc(parseInt(e.target.value, 10) || 0)}
            className="input-cozy w-full text-xs"
          />
        </div>
        {isFantasyD20 ? (
          <div>
            <label className="text-[10px] text-stone-gray block mb-0.5" htmlFor="creature-level">{t('statBlock.level')}</label>
            <input
              id="creature-level"
              type="number"
              min={-1}
              max={30}
              value={level ?? ''}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                setLevel(Number.isFinite(parsed) ? parsed : undefined);
              }}
              placeholder="5"
              className="input-cozy w-full text-xs text-center"
            />
          </div>
        ) : model === 'derived' ? (
          <div>
            <label className="text-[10px] text-stone-gray block mb-0.5" htmlFor="creature-cr">{t('statBlock.cr')}</label>
            {/* A select, not free text: CR determines the proficiency bonus, so a
                typo would silently change every derived save and skill. */}
            <select
              id="creature-cr"
              value={cr}
              onChange={(e) => {
                setCr(e.target.value);
                changeNumbers({ challengeRating: e.target.value || undefined });
              }}
              className="input-cozy w-full text-xs"
            >
              <option value="">—</option>
              {CR_OPTIONS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.hpMaxLabel')}</label>
          <input
            type="number"
            value={hpMax}
            onChange={(e) => setHpMax(Math.max(1, parseInt(e.target.value, 10) || 1))}
            min={1}
            className="input-cozy w-full text-xs"
          />
        </div>
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.speed')}</label>
          <input
            type="text"
            value={speed}
            onChange={(e) => setSpeed(e.target.value)}
            maxLength={STAT_BLOCK_LIMITS.maxSpeedLength}
            className="input-cozy w-full text-xs"
          />
        </div>
      </div>

      {/* Ability scores, or a Fantasy d20 creature's attribute modifiers */}
      {isFantasyD20 ? (
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.attributeModifiers')}</label>
          <div className="grid grid-cols-6 gap-1.5">
            {ABILITY_KEYS.map((ability) => (
              <div key={ability} className="text-center">
                <label className="text-[8px] font-bold text-brand-ink block">{FANTASY_D20_ATTRIBUTE_LABELS[ability]}</label>
                <input
                  type="number"
                  value={attributeModifiers[ability]}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    setAttributeModifiers((prev) => ({ ...prev, [ability]: Number.isFinite(parsed) ? parsed : 0 }));
                  }}
                  className={SCORE_BOX_CLASS}
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.abilityScores')}</label>
          <div className="grid grid-cols-6 gap-1.5">
            {ABILITY_KEYS.map((ability) => (
              <div key={ability} className="text-center">
                <label className="text-[8px] font-bold text-brand-ink block">{scoreLabel(gameSystem, ability)}</label>
                <NumberField
                  aria-label={scoreLabel(gameSystem, ability)}
                  min={minScore}
                  max={maxScore}
                  fallback={null}
                  value={workingStatBlock.abilities[ability]}
                  onChange={(value) => changeScore(ability, value)}
                  className={SCORE_BOX_CLASS}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Saves & skills: in 5E derived from the ability scores and CR
          above, elsewhere typed as printed. This form had no fields for these
          at all, which is why editing a duplicated SRD creature used to delete
          them. */}
      <div>
        <label className="text-[10px] text-stone-gray block mb-1">{model === 'printed' ? t('statBlock.skills') : <>{t('statBlock.savesAndSkills')}</>}</label>
        {model === 'printed' ? (
          <PrintedSkillsEditor
            statBlock={workingStatBlock}
            gameSystem={gameSystem}
            onChange={(updated) =>
              setProficiencyFields({
                savingThrows: updated.savingThrows,
                skills: updated.skills,
                proficiencies: updated.proficiencies,
              })
            }
          />
        ) : isFantasyD20 ? (
          <FantasyD20ProficiencyEditor
            statBlock={workingStatBlock}
            onChange={(updated) =>
              setProficiencyFields({
                savingThrows: updated.savingThrows,
                skills: updated.skills,
                proficiencies: updated.proficiencies,
              })
            }
          />
        ) : (
          <ProficiencyEditor
            statBlock={workingStatBlock}
            onChange={(updated) =>
              setProficiencyFields({
                savingThrows: updated.savingThrows,
                skills: updated.skills,
                proficiencies: updated.proficiencies,
              })
            }
          />
        )}
      </div>

      {/* Disposition */}
      <div>
        <label className="text-[10px] text-stone-gray block mb-0.5">{t('creatureLibrary.disposition')}</label>
        <div className="flex gap-2">
          {([
            { d: TokenDisposition.FRIENDLY, label: t('creatureLibrary.friendly'), color: 'teal' },
            { d: TokenDisposition.NEUTRAL, label: t('creatureLibrary.neutral'), color: 'amber' },
            { d: TokenDisposition.HOSTILE, label: t('creatureLibrary.hostile'), color: 'red' },
          ]).map(({ d, label, color }) => (
            <button
              key={d}
              type="button"
              onClick={() => setDisposition(d)}
              className={`flex-1 py-1 text-[10px] rounded-cozy border transition-all ${
                disposition === d
                  ? color === 'teal'  ? DISPOSITION_PICKED.friendly
                  : color === 'amber' ? DISPOSITION_PICKED.neutral
                  :                    DISPOSITION_PICKED.hostile
                  : 'border-moss-green/20 hover:border-moss-green/40 text-stone-gray'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Advanced Stats (collapsible) ── */}
      <div className="border-t border-moss-green/10 pt-2">
        <button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex items-center gap-1 text-[10px] text-brand-ink hover:text-brand-ink/80 font-medium"
        >
          {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          {t('creatureLibrary.advanced')}
        </button>

        {showAdvanced && (
          <div className="mt-2 space-y-3">
            {/* Text fields — damage/conditions/senses/languages */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.damageVulnerabilities')}</label>
                <input type="text" value={damageVulnerabilities} onChange={(e) => setDamageVulnerabilities(e.target.value)} placeholder={t('creatureLibrary.vulnerabilitiesPlaceholder')} maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.damageResistances')}</label>
                <input type="text" value={damageResistances} onChange={(e) => setDamageResistances(e.target.value)} placeholder={t('creatureLibrary.resistancesPlaceholder')} maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.damageImmunities')}</label>
                <input type="text" value={damageImmunities} onChange={(e) => setDamageImmunities(e.target.value)} placeholder={t('creatureLibrary.immunitiesPlaceholder')} maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.conditionImmunities')}</label>
                <input type="text" value={conditionImmunities} onChange={(e) => setConditionImmunities(e.target.value)} placeholder={t('creatureLibrary.conditionsPlaceholder')} maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.senses')}</label>
                <input type="text" value={senses} onChange={(e) => setSenses(e.target.value)} placeholder={t('creatureLibrary.sensesPlaceholder')} maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label className="text-[10px] text-stone-gray block mb-0.5">{t('statBlock.languages')}</label>
                <input type="text" value={languages} onChange={(e) => setLanguages(e.target.value)} placeholder={t('creatureLibrary.languagesPlaceholder')} maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
            </div>

            {/* Name/description lists — traits, actions, etc. */}
            <NameDescriptionList label={t('statBlock.traits')} items={traits} onChange={setTraits} />
            <NameDescriptionList label={t('statBlock.actions')} items={actions} onChange={setActions} />
            <NameDescriptionList label={t('statBlock.bonusActions')} items={bonusActions} onChange={setBonusActions} />
            <NameDescriptionList label={t('statBlock.reactions')} items={reactions} onChange={setReactions} />
            <NameDescriptionList label={t('statBlock.legendaryActions')} items={legendaryActions} onChange={setLegendaryActions} />
          </div>
        )}
      </div>

      {/* Submit */}
      <div className="flex gap-2 pt-1">
        <Button
          onClick={handleSubmit}
          disabled={isSubmitting || !name.trim()}
          className="flex-1 text-xs py-2"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
              {isEdit ? t('creatureLibrary.saving') : t('creatureLibrary.creating')}
            </>
          ) : (
            isEdit ? t('creatureLibrary.saveChanges') : t('creatureLibrary.createCreature')
          )}
        </Button>
        <Button onClick={onCancel} variant="secondary" className="text-xs py-2 px-4">
          {t('common.cancel')}
        </Button>
      </div>

      {!isEdit && (
        <p className="text-[9px] text-stone-gray/50">
          {t('creatureLibrary.advancedHint')}
        </p>
      )}
    </div>
  );
}
