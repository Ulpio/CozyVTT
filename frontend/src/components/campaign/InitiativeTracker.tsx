/**
 * Initiative Tracker
 * Displays and controls combat turn order for all campaign participants.
 *
 * GM sees: full controls (add/remove combatants, set/roll initiative, next turn, end combat)
 * Players see: read-only ordered list with current turn highlighted
 *
 * Architecture:
 * - Server holds canonical CombatState in memory (initiativeState.ts)
 * - Any mutation emits the full updated state back to all campaign members via 'initiative.state'
 * - CampaignPage's useInitiativeSync() owns the subscription and mirrors that
 *   state into the game store; this panel and the map's active-token ring are
 *   both readers. Mutations still emit straight from here.
 */

import React, { useState, useEffect, useEffectEvent, useLayoutEffect, useRef, useCallback, useId } from 'react';
import {
  Swords,
  ChevronDown,
  ChevronUp,
  Play,
  SkipForward,
  XCircle,
  Plus,
  Trash2,
  Dices,
  Shield,
  Skull,
  User,
  GripVertical,
  Eye,
  ArrowUp,
  ArrowDown,
  Undo2,
  Moon,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useAuth } from '@/contexts/AuthContext';
import { useTokenListIgnoringMovement, useCombatState, usePeekTokenId, useCharacterHp, useGameStore } from '@/stores/gameStore';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useToast } from '@/contexts/ToastContext';
import { tableRollOf, useTableRoll } from '@/hooks/useTableRoll';
import { useCoarsePointer } from '@/hooks/useMediaQuery';
import { useLongPress } from '@/hooks/useLongPress';
import { showRowWhileDraggedByGrip } from '@/utils/rowDrag';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import CharacterContextMenu from '@/components/campaign/CharacterContextMenu';
import type { FlatMenuItem } from '@/components/ui/menu';
import CharacterRollPicker from '@/components/campaign/CharacterRollPicker';
import NpcRollPicker from '@/components/campaign/NpcRollPicker';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';

import type { Character, CharacterCheck, CombatantEntry, CheckToken, Token } from '@/types';
import { TokenType } from '@/types';
import { tokenDisplayName, tokenPublicName, characterRollPublicName } from '@/utils/tokenDisplayName';
import { controlsToken } from '@/utils/tokenOwnership';
import { campaignHasCharacter, canRollTokenCharacter } from '@/utils/tokenCharacter';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { playedGameSystem } from '@/constants/game-systems';
import { useTranslation } from 'react-i18next';
import { useReducedMotionConfig } from 'framer-motion';
import { feetToMetresLabel, type TurnSpend } from '@/utils/turnEconomy';
import { actionErrorKey } from '@/utils/actionTargeting';
import { advanceTurn } from '@/utils/advanceTurn';
import { addCombatants } from '@/utils/addCombatants';
import { visibleTokenHp } from './map/tokenHitTest';
import EndTurnButton from '@/components/campaign/EndTurnButton';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dispositionColor(entry: CombatantEntry): string {
  if (entry.type === 'player') return 'text-brand-ink';
  if (entry.disposition === 'friendly') return 'text-brand-ink';
  if (entry.disposition === 'hostile') return 'text-danger-ink';
  return 'text-stone-gray';
}

function dispositionIcon(entry: CombatantEntry) {
  if (entry.type === 'player') return <User className="w-3 h-3" />;
  if (entry.disposition === 'hostile') return <Skull className="w-3 h-3" />;
  return <Shield className="w-3 h-3" />;
}

// ---------------------------------------------------------------------------
// AddCombatantModal — GM picks a map token to add to initiative, or adds the
// shown creatures and characters all at once
// ---------------------------------------------------------------------------

/** What each kind of token is called where a list names it (keys under initiative.tokenType). */
const TOKEN_TYPE_KEYS = {
  [TokenType.PLAYER]: 'initiative.tokenType.player',
  [TokenType.NPC]: 'initiative.tokenType.npc',
  [TokenType.OBJECT]: 'initiative.tokenType.object',
} as const;

interface AddCombatantModalProps {
  open: boolean;
  tokens: Token[];
  combatantIds: Set<string>;
  /** A creature at 0 hit points, which "Add all" leaves out. */
  isDown: (token: Token) => boolean;
  /** "Add all" is on its way: nothing else is added until it ends. */
  addingAll: boolean;
  onAdd: (token: Token) => void;
  onAddAll: (tokens: Token[]) => void;
  onClose: () => void;
}

function AddCombatantModal({ open, tokens, combatantIds, isDown, addingAll, onAdd, onAddAll, onClose }: AddCombatantModalProps) {
  const { t: tr } = useTranslation();
  const outside = tokens.filter((t) => !combatantIds.has(t.id));
  const available = outside.filter((t) => t.visible);
  const objects = available.filter((t) => t.type === TokenType.OBJECT);
  const down = available.filter((t) => t.type !== TokenType.OBJECT && isDown(t));
  const everyone = available.filter((t) => !objects.includes(t) && !down.includes(t));
  const offersAll = everyone.length > 1 || addingAll;
  const hiddenCount = outside.length - available.length;

  return (
    <Modal open={open} onClose={onClose} title={tr('initiative.addCombatant')} size="sm">
      {(offersAll || hiddenCount > 0) && (
        <div className="mb-3 space-y-2">
          {offersAll && (
            <Button size="sm" className="w-full aria-disabled:opacity-50" aria-disabled={addingAll || undefined} onClick={() => { if (!addingAll) onAddAll(everyone); }}>
              {addingAll ? tr('initiative.addingAll', { left: everyone.length }) : tr('initiative.addAll', { total: everyone.length })}
            </Button>
          )}
          <div className="space-y-0.5 text-xs text-stone-gray">
            {hiddenCount > 0 && <p>{tr('initiative.addAllHidden', { count: hiddenCount })}</p>}
            {offersAll && down.length > 0 && <p>{tr('initiative.addAllDown', { count: down.length })}</p>}
            {offersAll && objects.length > 0 && <p>{tr('initiative.addAllObjects', { count: objects.length })}</p>}
          </div>
        </div>
      )}
      <div className="space-y-2 max-h-80 overflow-y-auto">
        {available.length === 0 ? (
          <p className="text-sm text-stone-gray text-center py-4">
            {tr('initiative.allInInitiative')}
          </p>
        ) : (
          available.map((token) => (
            <button
              key={token.id}
              type="button"
              aria-disabled={addingAll || undefined}
              onClick={() => { if (addingAll) return; onAdd(token); onClose(); }}
              className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-moss-green/10 transition-colors text-left aria-disabled:opacity-50"
            >
              {token.imageUrl ? (
                <img
                  src={token.imageUrl}
                  alt=""
                  className="w-8 h-8 rounded-full object-cover border border-moss-green/20 shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-stone-gray/20 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-stone-gray" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="font-medium text-sm text-brand-ink truncate">{token.name}</div>
                <div className="text-xs text-stone-gray">
                  {tr(TOKEN_TYPE_KEYS[token.type ?? TokenType.NPC])}
                  {token.disposition ? <> · <span className="capitalize">{tr(`initiative.disposition.${token.disposition}`)}</span></> : null}
                </div>
              </div>
              {/*
                No initiative is shown here on purpose. A token keeps its last
                rolled value, but adding it to the order no longer carries that
                value in — a combatant joins as "—" and takes its place when
                something rolls. Advertising the old number on the button that
                adds it promised something the tracker would not deliver.
              */}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// CombatantRow
// ---------------------------------------------------------------------------

/** How long after the list was last scrolled by hand a passing turn leaves it alone. */
const HAND_SCROLL_MS = 600;
const justScrolled = (at: number): boolean => Date.now() - at < HAND_SCROLL_MS;

/** What moved a combatant one place, which keeps the cursor after the move. */
type MoveControl = 'grip' | 'up' | 'down';

/** The panel's menus, of which one is open at a time. */
type PanelMenu = 'combatant' | 'giveBack' | 'partyRest';

interface CombatantRowProps {
  entry: CombatantEntry;
  isActive: boolean;
  /** Above the current combatant without having acted in this round: it is up before the round ends. */
  stillToAct: boolean;
  /** This token is being pointed at — from this list, or from the map. */
  isPeeked: boolean;
  isGM: boolean;
  /** The primary pointer is a finger: the GM drags the row by its grip only. */
  coarsePointer: boolean;
  /**
   * Whether this viewer may roll initiative for this combatant. True for the GM
   * on every row, and for a player only on a token they control — so a player
   * sees one die, beside their own name.
   */
  canRoll: boolean;
  mapId: string | null;
  isDragOver: boolean;
  /** Id of the hidden hint that tells a keyboard user how the grip moves a row. */
  reorderHintId: string;
  onSetInitiative: (tokenId: string, value: number | null) => void;
  onRoll: (tokenId: string) => void;
  onRemove: (tokenId: string) => void;
  onDragStart: (e: React.DragEvent, tokenId: string) => void;
  onDragOver: (e: React.DragEvent, tokenId: string) => void;
  onDrop: (e: React.DragEvent, tokenId: string) => void;
  onDragEnd: () => void;
  /** Move this combatant one place up (-1) or down (1), from the control named, which keeps the cursor. */
  onMove: (tokenId: string, step: -1 | 1, from: MoveControl) => void;
  /** First and last in the order: Up and Down go no further. */
  isFirst: boolean;
  isLast: boolean;
  /** Right-clicking the row, or a finger's long-press on it, offers this viewer something: the sheet, rolls, or both. */
  hasMenu: boolean;
  /** What this viewer was sent of the combatant's turn (a player only their own; the GM all); none outside a fight. */
  spend?: TurnSpend;
  /** The GM's "Give back" menu is open on this row. */
  givingBack: boolean;
  onOpenGiveBack: (tokenId: string, x: number, y: number, byKeyboard: boolean) => void;
  /** Double-clicking the row opens the combatant's character sheet. */
  hasSheet: boolean;
  /** Open the row's menu at a point; `byKeyboard` puts the cursor in it. */
  onOpenMenu: (tokenId: string, x: number, y: number, byKeyboard: boolean) => void;
  onOpenSheet: (tokenId: string) => void;
}

interface MoveButtonsProps {
  tokenId: string;
  name: string;
  isFirst: boolean;
  isLast: boolean;
  onMove: CombatantRowProps['onMove'];
  className: string;
}

/** The grip's Up and Down arrow keys, as buttons. */
function MoveButtons({ tokenId, name, isFirst, isLast, onMove, className }: MoveButtonsProps) {
  const { t } = useTranslation();
  return (
    <>
      <button
        type="button"
        data-move-token={tokenId}
        data-move="up"
        onClick={() => onMove(tokenId, -1, 'up')}
        disabled={isFirst}
        aria-label={t('initiative.moveUpLabel', { name })}
        title={t('initiative.moveUp')}
        className={className}
      >
        <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        data-move-token={tokenId}
        data-move="down"
        onClick={() => onMove(tokenId, 1, 'down')}
        disabled={isLast}
        aria-label={t('initiative.moveDownLabel', { name })}
        title={t('initiative.moveDown')}
        className={className}
      >
        <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </>
  );
}

/**
 * Where a right-click opens the menu. One from the keyboard (the menu key, or
 * Shift+F10) has no pointer position, so the menu opens under the element.
 */
function menuPoint(e: React.MouseEvent): { x: number; y: number; byKeyboard: boolean } {
  if (e.clientX === 0 && e.clientY === 0) {
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    return { x: rect.left, y: rect.bottom, byKeyboard: true };
  }
  return { x: e.clientX, y: e.clientY, byKeyboard: false };
}

// ---------------------------------------------------------------------------
// The turn on a row: pips for Action, Bonus and Reaction, the movement made,
// and the GM's "Give back" menu
// ---------------------------------------------------------------------------

type RestorePart = 'action' | 'bonus' | 'reaction' | 'movement' | 'attack' | 'interaction';
const RESTORE_PARTS: RestorePart[] = ['action', 'bonus', 'reaction', 'movement', 'attack', 'interaction'];

function TurnPips({ spend }: { spend: TurnSpend }) {
  const { t } = useTranslation();
  const pips: Array<[string, boolean]> = [
    [t('actionBar.turn.action'), spend.action],
    [t('actionBar.turn.bonus'), spend.bonus],
    [t('actionBar.turn.reaction'), spend.reaction],
  ];
  return (
    <div className="flex items-center gap-1 text-xs text-stone-gray" data-testid="combatant-turn">
      {pips.map(([label, used]) => (
        <span
          key={label}
          role="img"
          aria-label={t(used ? 'actionBar.turn.pipUsed' : 'actionBar.turn.pipFree', { name: label })}
          title={label}
          className={`inline-block size-2 rounded-full border border-brand ${used ? 'bg-transparent opacity-50' : 'bg-brand'}`}
        />
      ))}
      {spend.movedFeet > 0 && <span className="tabular-nums">{t('actionBar.turn.movedMetres', { metres: feetToMetresLabel(spend.movedFeet) })}</span>}
    </div>
  );
}

function CombatantRow({
  entry, isActive, stillToAct, isPeeked, isGM, coarsePointer, canRoll, isDragOver, reorderHintId,
  onSetInitiative, onRoll, onRemove,
  onDragStart, onDragOver, onDrop, onDragEnd, onMove, isFirst, isLast,
  hasMenu, hasSheet, onOpenMenu, onOpenSheet, spend, givingBack, onOpenGiveBack,
}: CombatantRowProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [inputVal, setInputVal] = useState(entry.initiative !== null ? String(entry.initiative) : '');
  const inputRef = useRef<HTMLInputElement>(null);
  const valueButtonRef = useRef<HTMLButtonElement>(null);
  // Enter and Escape hand the cursor back to the value; a click elsewhere
  // (the input's blur) leaves it where the click put it.
  const refocusValue = useRef(false);
  const name = tokenDisplayName(entry);
  // A finger held on the row opens its menu, as a right-click does; the grip
  // and an input being typed in never long-press.
  const longPress = useLongPress((at) => onOpenMenu(entry.tokenId, at.clientX, at.clientY, false));
  // On a touch screen the row drags by its grip only, so the long-press is
  // free to open the menu: an iPad's own drag would otherwise lift the row
  // at about the same moment.
  const rowDrags = isGM && !coarsePointer;

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
    } else if (refocusValue.current) {
      refocusValue.current = false;
      valueButtonRef.current?.focus();
    }
  }, [editing]);

  // Sync external changes (e.g. another GM updates value)
  useEffect(() => {
    if (!editing) setInputVal(entry.initiative !== null ? String(entry.initiative) : '');
  }, [entry.initiative, editing]);

  function commitEdit() {
    setEditing(false);
    const parsed = parseInt(inputVal, 10);
    const newVal = isNaN(parsed) ? null : parsed;
    if (newVal !== entry.initiative) {
      onSetInitiative(entry.tokenId, newVal);
    }
  }

  return (
    <div
      data-combatant-row={entry.tokenId}
      aria-current={isActive ? 'true' : undefined}
      draggable={rowDrags}
      onDragStart={isGM ? (e) => {
        showRowWhileDraggedByGrip(e);
        onDragStart(e, entry.tokenId);
      } : undefined}
      onDragOver={isGM ? (e) => onDragOver(e, entry.tokenId) : undefined}
      onDrop={isGM ? (e) => onDrop(e, entry.tokenId) : undefined}
      onDragEnd={isGM ? onDragEnd : undefined}
      onMouseEnter={() => useGameStore.getState().setPeekToken(entry.tokenId, 'tracker')}
      onMouseLeave={() => useGameStore.getState().setPeekToken(null, 'tracker')}
      onPointerDown={hasMenu ? longPress.onPointerDown : undefined}
      onPointerMove={hasMenu ? longPress.onPointerMove : undefined}
      onPointerUp={hasMenu ? longPress.onPointerUp : undefined}
      onPointerCancel={hasMenu ? longPress.onPointerCancel : undefined}
      // With nothing to offer, the browser keeps its own menu, as it does in
      // a value being typed. Android's own long-press is the hook's.
      onContextMenu={hasMenu ? (e) => {
        if ((e.target as Element).closest('input')) return;
        if (longPress.takeContextMenu(e)) return;
        e.preventDefault();
        const at = menuPoint(e);
        onOpenMenu(entry.tokenId, at.x, at.y, at.byKeyboard);
      } : undefined}
      // The value, the die, the bin and the grip keep their own clicks.
      onDoubleClick={hasSheet ? (e) => {
        if ((e.target as Element).closest('input, button:not([data-combatant-name])')) return;
        onOpenSheet(entry.tokenId);
      } : undefined}
      // Two lines beside the picture: the name with the value, then the hit
      // points and the turn with the buttons, so neither takes the name's
      // room in a narrow rail. On a touch screen, where each button is 44
      // pixels, the buttons have a third line to themselves.
      // No text selection or callout from a held finger; a value being
      // typed stays selectable.
      className={`group/combatant grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-x-1.5 py-1 px-1.5 rounded-lg transition-colors select-none [-webkit-touch-callout:none] [&_input]:select-text ${
        isDragOver
          ? 'border-t-2 border-moss-green'
          : isActive
            ? 'bg-warm-amber/20 border border-warm-amber/40'
            : isPeeked
              // Mirrors the map: hovering a token there tints its row here.
              ? 'bg-moss-green/10 border border-moss-green/40'
              : 'hover:bg-moss-green/5 border border-transparent'
      } ${rowDrags ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      {/* Drag handle (GM) or active dot (players). The handle also takes the
          Up and Down arrow keys, which move the row one place. It drags with
          every pointer, and is the only part of the row a finger drags. */}
      {isGM
        ? (
          <button
            type="button"
            data-grip-token={entry.tokenId}
            data-drag-grip
            draggable
            aria-label={t('initiative.moveLabel', { name })}
            aria-describedby={reorderHintId}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                // The map nudges selected walls on these keys at the window.
                e.preventDefault();
                e.stopPropagation();
                onMove(entry.tokenId, e.key === 'ArrowUp' ? -1 : 1, 'grip');
              }
            }}
            className="row-span-2 shrink-0 touch-target inline-flex items-center justify-center rounded-sm cursor-grab active:cursor-grabbing focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/50"
          >
            <GripVertical className="w-3.5 h-3.5 text-stone-gray/40 hover:text-stone-gray transition-colors" aria-hidden="true" />
          </button>
        )
        : <div className={`row-span-2 w-1.5 h-1.5 rounded-full shrink-0 ${isActive ? 'bg-warm-amber' : 'bg-transparent'}`} />
      }

      {/* Token image, with the disposition in its corner */}
      <div className="relative row-span-2 shrink-0">
        {entry.imageUrl ? (
          <img
            src={entry.imageUrl}
            alt={name}
            // A picture is a drag of its own to a browser: on a touch screen
            // only the grip drags.
            draggable={coarsePointer ? false : undefined}
            className={`w-8 h-8 rounded-full object-cover shrink-0 border-2 ${
              isActive ? 'border-warm-amber' : 'border-moss-green/20'
            }`}
          />
        ) : (
          <div className={`w-8 h-8 rounded-full bg-stone-gray/20 flex items-center justify-center shrink-0 border-2 ${
            isActive ? 'border-warm-amber' : 'border-stone-gray/20'
          }`}>
            <User className="w-4 h-4 text-stone-gray" />
          </div>
        )}
        <span className={`absolute -bottom-1 -right-1 rounded-full bg-soft-cream p-0.5 ${dispositionColor(entry)}`}>
          {dispositionIcon(entry)}
        </span>
        {/* With a mouse, the GM's Up and Down buttons cover the picture while
            a button in the row has the keyboard's focus, so they take no room
            and nothing moves when they show. A mouse click gives a button no
            visible focus, so it brings no arrows; on a touch screen they sit
            beside the die. They stay in the tab order while unseen, and show
            as the Tab key reaches them. */}
        {isGM && !coarsePointer && (
          <div className="absolute inset-x-0 -inset-y-1 z-10 flex flex-col rounded-sm bg-soft-cream opacity-0 pointer-events-none group-has-[button:focus-visible]/combatant:opacity-100 group-has-[button:focus-visible]/combatant:pointer-events-auto">
            <MoveButtons
              tokenId={entry.tokenId}
              name={name}
              isFirst={isFirst}
              isLast={isLast}
              onMove={onMove}
              className="flex-1 inline-flex items-center justify-center rounded-sm text-stone-gray hover:bg-moss-green/10 hover:text-brand-ink transition-colors disabled:opacity-40 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/50"
            />
          </div>
        )}
      </div>

      {/* The name, cut short before it pushes the value out */}
      <div data-row-line="name" className="col-span-2 flex min-w-0 items-center justify-between gap-1.5">
        {hasMenu ? (
          // A button, so the menu opens from a click, a tap or the keyboard,
          // under the name. From the keyboard (a click with no mouse button
          // count) the cursor goes into the menu. The second click of a
          // double-click opens nothing: the double-click opens the sheet.
          <button
            type="button"
            data-combatant-name={entry.tokenId}
            title={hasSheet ? t('initiative.menuWithSheet') : t('initiative.menuRollsOnly')}
            onClick={(e) => {
              if (e.detail > 1) return;
              const rect = e.currentTarget.getBoundingClientRect();
              onOpenMenu(entry.tokenId, rect.left, rect.bottom, e.detail === 0);
            }}
            className={`block min-w-0 touch-target text-left text-sm font-medium truncate rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/50 ${isActive ? 'text-accent-ink' : 'text-brand-ink'}`}
          >
            {name}
          </button>
        ) : (
          <div className={`min-w-0 text-sm font-medium truncate ${isActive ? 'text-accent-ink' : 'text-brand-ink'}`}>
            {name}
          </div>
        )}
        {/* Initiative value — editable for GM */}
        <div className="shrink-0 text-right">
          {isGM && editing ? (
            <input
              ref={inputRef}
              type="number"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              onBlur={commitEdit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { refocusValue.current = true; commitEdit(); }
                if (e.key === 'Escape') { refocusValue.current = true; setEditing(false); }
              }}
              aria-label={t('initiative.valueLabel', { name })}
              className="w-12 text-center text-sm font-bold bg-paper/70 text-ink border border-warm-amber/50 rounded-sm px-1 py-0.5 focus:outline-hidden focus:ring-1 focus:ring-warm-amber"
            />
          ) : isGM ? (
            <button
              ref={valueButtonRef}
              type="button"
              className={`touch-target min-w-6 text-right text-sm font-bold cursor-pointer rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/50 ${isActive ? 'text-accent-ink' : 'text-stone-gray'}`}
              onClick={() => setEditing(true)}
              aria-label={t('initiative.valueEditLabel', { name, value: entry.initiative !== null ? entry.initiative : t('initiative.valueNone') })}
              title={t('initiative.valueEditTitle')}
            >
              {entry.initiative !== null ? entry.initiative : '—'}
            </button>
          ) : (
            <span className={`text-sm font-bold cursor-default ${isActive ? 'text-accent-ink' : 'text-stone-gray'}`}>
              {entry.initiative !== null ? entry.initiative : '—'}
            </span>
          )}
        </div>
      </div>

      {/* The hit points and the turn. The buttons beside them stay on the
          right with nothing here. */}
      <div data-row-line="facts" className="col-start-3 flex min-w-0 flex-wrap items-center gap-x-1.5 pointer-coarse:col-span-2">
        {entry.hp && (
          <div className="text-xs text-stone-gray whitespace-nowrap">
            {t('initiative.hp', { current: entry.hp.current, max: entry.hp.max })}
          </div>
        )}
        {spend && <TurnPips spend={spend} />}
        {stillToAct && <div className="text-xs font-medium text-accent-ink">{t('initiative.stillToAct')}</div>}
      </div>

      {/* Actions. Rolling and removing are gated separately: a player may roll
          for their own combatant, but only the GM decides who is in the fight. */}
      {(canRoll || isGM) && (
        <div className="flex shrink-0 items-center gap-0.5 justify-self-end pointer-coarse:col-span-full">
          {/* The grip's Up and Down arrow keys, as buttons, where a finger is
              the pointer: a drag by touch may not work in every browser. */}
          {isGM && coarsePointer && (
            <MoveButtons
              tokenId={entry.tokenId}
              name={name}
              isFirst={isFirst}
              isLast={isLast}
              onMove={onMove}
              className="p-1 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 text-stone-gray hover:text-brand-ink transition-colors disabled:opacity-40"
            />
          )}
          {isGM && spend && (
            <button
              type="button"
              data-give-back={entry.tokenId}
              aria-haspopup="menu"
              aria-expanded={givingBack}
              aria-label={t('actionBar.restore.menu', { name })}
              title={t('actionBar.restore.menu', { name })}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onOpenGiveBack(entry.tokenId, rect.left, rect.bottom, e.detail === 0);
              }}
              className="p-1 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 text-stone-gray hover:text-brand-ink transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          {canRoll && (
            <button
              type="button"
              onClick={() => onRoll(entry.tokenId)}
              aria-label={t('initiative.rollLabel', { name })}
              title={isGM ? t('initiative.rollGm') : t('initiative.rollOwn')}
              className="p-1 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 text-stone-gray hover:text-brand-ink transition-colors"
            >
              <Dices className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          {isGM && (
            <button
              type="button"
              onClick={() => onRemove(entry.tokenId)}
              aria-label={t('initiative.removeLabel', { name })}
              title={t('initiative.remove')}
              className="p-1 touch-target inline-flex items-center justify-center rounded-sm hover:bg-danger/10 text-stone-gray hover:text-danger-ink transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main InitiativeTracker component
// ---------------------------------------------------------------------------

export default function InitiativeTracker() {
  const { userRole, currentMap, viewedMap, campaign } = useCampaign();
  const { user } = useAuth();
  const { showToast } = useToast();
  const { t } = useTranslation();
  // Initiative reads token names/ids, not coordinates — skip move re-renders.
  const tokens = useTokenListIgnoringMovement();
  const { socket } = useWebSocket();
  const tableRoll = useTableRoll(socket);
  // Combat state is mirrored into the game store by useInitiativeSync(), which
  // CampaignPage owns — the map's active-token ring reads the same snapshot,
  // and the subscription no longer dies with this panel.
  const combatState = useCombatState();
  // Cross-highlight: set when a row here is hovered, and when a token is
  // hovered on the map. Either way the matching row tints.
  const peekTokenId = usePeekTokenId();
  const [collapsed, setCollapsed] = useState(false);
  const compact = useCompactLayout();
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [askUnrolled, setAskUnrolled] = useState(false);

  // Drag-to-reorder state (GM only)
  const dragTokenId = useRef<string | null>(null);
  const [dragOverTokenId, setDragOverTokenId] = useState<string | null>(null);
  // A move of one place: what the live region last said, and which control
  // of which row takes the cursor back once the list has re-rendered in its
  // new order.
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  const refocusAfterMove = useRef<{ tokenId: string; from: MoveControl } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** What scrolls in the panel: the list and what stands under it. */
  const scrollerRef = useRef<HTMLDivElement>(null);
  const reorderHintId = useId();

  const isGM = userRole === 'GM';
  // The table's map, where a combatant is unless its entry says otherwise,
  // and the map on screen, whose tokens the Add list offers: a GM preparing
  // a map adds its tokens to the order from there.
  const mapId = currentMap?.id ?? null;
  const viewedMapId = viewedMap?.id ?? null;
  const coarsePointer = useCoarsePointer();

  // ── A combatant's sheet and rolls ────────────────────────────────────────
  //
  // What the map's right-click menu offers about a token's character, by the
  // same rules (utils/tokenCharacter), and the GM a creature's rolls. The
  // sheet is found from the combatant's entry, which names its character
  // wherever its token stands; the rolls need the token itself, so only one
  // on the map on screen offers them.

  // `opening` counts the menus opened, so each is a menu of its own, placed
  // at its point: a long-press on another row brings no mousedown to close
  // the one open.
  // Drawn on the body, where the scrolling list cannot cut one off: a
  // combatant's own menu, what the GM gives back of its turn, and the party's
  // rest, which is no combatant's.
  const [menu, setMenu] = useState<{ of: PanelMenu; tokenId: string; x: number; y: number; byKeyboard: boolean; opening: number } | null>(null);
  const menuOpenings = useRef(0);
  const openMenu = (of: PanelMenu, tokenId: string, x: number, y: number, byKeyboard: boolean) => {
    menuOpenings.current += 1;
    setMenu({ of, tokenId, x, y, byKeyboard, opening: menuOpenings.current });
  };
  const [sheet, setSheet] = useState<{ character: Character; tokenId: string } | null>(null);
  const [characterRolls, setCharacterRolls] = useState<{ tokenId: string; characterId: string; x: number; y: number } | null>(null);
  const [creatureRolls, setCreatureRolls] = useState<{ tokenId: string; x: number; y: number } | null>(null);
  const membership = campaign?.memberships?.find((m) => m.userId === user?.id);

  const tokenOf = (tokenId: string): Token | undefined => tokens.find((t) => t.id === tokenId);
  const combatantOf = (tokenId: string): CombatantEntry | undefined => combatState.combatants.find((c) => c.tokenId === tokenId);
  const offersSheet = (entry: CombatantEntry | undefined): boolean => !!entry && campaignHasCharacter(campaign, entry.characterId);
  const offersCharacterRolls = (token: Token | undefined): boolean => !!token && canRollTokenCharacter(user, campaign, token);
  // As on the map: a creature's rolls are the GM's, and a token bound to a
  // character rolls from the sheet whatever its type says.
  const offersCreatureRolls = (token: Token | undefined): boolean =>
    !!token && isGM && !token.characterId && (token.type ?? TokenType.NPC) === TokenType.NPC;

  /**
   * What a combatant's menu offers this viewer, in order. A row has a menu
   * when this holds anything, so its right-click, long-press and name open
   * exactly the menus there are. A roll picker opens where the menu is open.
   */
  const combatantMenuItems = (entry: CombatantEntry): FlatMenuItem[] => {
    const items: FlatMenuItem[] = [];
    if (offersSheet(entry)) {
      items.push({ kind: 'command', id: 'view-sheet', icon: Eye, label: t('initiative.viewSheet'), run: () => { void openSheet(entry.tokenId); } });
    }
    const token = tokenOf(entry.tokenId);
    if (token && (offersCharacterRolls(token) || offersCreatureRolls(token))) {
      items.push({
        kind: 'command', id: 'roll', icon: Dices, label: t('initiative.roll'),
        run: () => {
          if (!menu) return;
          const { x, y } = menu;
          if (offersCharacterRolls(token) && token.characterId) {
            setCharacterRolls({ tokenId: token.id, characterId: token.characterId, x, y });
          } else {
            setCreatureRolls({ tokenId: token.id, x, y });
          }
        },
      });
    }
    return items;
  };

  /** A combatant's token on the table's map, which the GM keeps while preparing another. */
  const tableTokenOf = (tokenId: string): Token | undefined => currentMap?.tokens?.find((t) => t.id === tokenId);

  const openSheet = async (tokenId: string) => {
    const characterId = combatantOf(tokenId)?.characterId;
    if (!characterId) return;
    try {
      const { character } = await api.getCharacter(characterId);
      setSheet({ character, tokenId });
    } catch (err) {
      showToast(apiErrorMessage(err) || t('initiative.sheetOpenFailed'), 'error');
    }
  };

  const closeMenu = () => {
    const opened = menu;
    setMenu(null);
    // From the keyboard, the cursor goes back to the button it came from.
    if (!opened?.byKeyboard) return;
    const id = CSS.escape(opened.tokenId);
    const from = opened.of === 'partyRest' ? '[data-party-rest]' : opened.of === 'giveBack' ? `[data-give-back="${id}"]` : `[data-combatant-name="${id}"]`;
    scrollerRef.current?.querySelector<HTMLElement>(from)?.focus();
  };

  /**
   * Who may roll for a given combatant: the GM for anyone, a player only for a
   * token they control. `controlledBy` is the same field that decides who may
   * move a token, so the die appears exactly where the player already has
   * authority. The server enforces the same rule — this only decides whether to
   * draw the button.
   */
  const canRollFor = useCallback((tokenId: string) => {
    if (isGM) return true;
    // Only before the fight starts: the order is not renegotiated during it.
    // The server enforces the same rule, and that a spectator controls no
    // token.
    if (combatState.active) return false;
    return tokens.some((t) => t.id === tokenId && controlsToken(t, user?.id, userRole));
  }, [isGM, user, userRole, combatState.active, tokens]);

  /** A player has a combatant of their own that still has no initiative value. */
  const playerNeedsToRoll = !isGM && combatState.combatants.some(
    (c) => c.initiative === null && canRollFor(c.tokenId)
  );

  // ── GM Actions ───────────────────────────────────────────────────────────

  const handleAddToken = useCallback((token: Token) => {
    if (!socket || !viewedMapId) return;
    socket.emitInitiativeAdd({ tokenId: token.id, mapId: viewedMapId });
  }, [socket, viewedMapId]);

  const characterHp = useCharacterHp();
  // A ref as well: a second press can come before the first is drawn.
  const addingAllRef = useRef(false);
  const [addingAll, setAddingAll] = useState(false);
  const handleAddAll = async (chosen: Token[]) => {
    if (!socket || !viewedMapId || addingAllRef.current) return;
    addingAllRef.current = true;
    setAddingAll(true);
    const added = await addCombatants(socket, chosen.map((token) => token.id), viewedMapId);
    addingAllRef.current = false;
    setAddingAll(false);
    if (added === chosen.length) {
      setShowAddModal(false);
      showToast(t('initiative.addedAll', { count: added }), 'success');
    } else showToast(t('initiative.addedSome', { added, total: chosen.length }), 'error');
  };

  const handleRemove = useCallback((tokenId: string) => {
    if (!socket) return;
    socket.emitInitiativeRemove({ tokenId });
  }, [socket]);

  /**
   * The map a combatant's token is on. An entry follows its token to another
   * map, so the one the table is showing is only the fallback.
   */
  const mapOf = useCallback((tokenId: string): string | null =>
    combatState.combatants.find((c) => c.tokenId === tokenId)?.mapId ?? mapId,
  [combatState.combatants, mapId]);
  /**
   * The rolls of a combatant on a map the table is not on go to the GM
   * alone: its name, or what it rolls, would tell the players of a map
   * being prepared. As the server does with its initiative roll.
   */
  const rollFor = (tokenId: string) => (expression: string, purpose: string, characterName?: string, check?: CharacterCheck) =>
    tableRoll({ ...tableRollOf(expression, purpose, characterName, check), ...(mapOf(tokenId) !== mapId ? { secret: true } : {}) });

  /**
   * The token a sheet or a roll picker was opened from, for its checks. A
   * player whose token has left the screen rolls as the character.
   */
  const checkTokenOf = (tokenId: string): CheckToken | undefined => {
    const onMap = mapOf(tokenId);
    return onMap && (isGM || tokenOf(tokenId)) ? { tokenId, mapId: onMap } : undefined;
  };

  const handleSetInitiative = useCallback((tokenId: string, value: number | null) => {
    const onMap = mapOf(tokenId);
    if (!socket || !onMap) return;
    socket.emitInitiativeSet({ tokenId, mapId: onMap, value });
  }, [socket, mapOf]);

  const handleRollForToken = useCallback((tokenId: string) => {
    const onMap = mapOf(tokenId);
    if (!socket || !onMap) return;

    // No expression is sent. The server derives initiative from the combatant's
    // character sheet or stat block — it holds both, and this panel holds
    // neither. It also means a roll from here and a roll from the map's
    // right-click menu produce the same number by construction.
    //
    // This used to send a flat `1d20` for everything, so a Dexterity 20 rogue
    // rolled exactly what a Dexterity 8 wizard did.
    const token = tokens.find((t) => t.id === tokenId);
    socket.emitInitiativeRoll({ tokenId, mapId: onMap, characterName: token ? tokenPublicName(token) : undefined });
  }, [socket, mapOf, tokens]);

  const handleRestore = useCallback((tokenId: string, what: RestorePart) => {
    socket?.emitCombatRestore({ tokenId, what });
  }, [socket]);

  /** Whether a token is of the party: of type player, or bound to a character that a member who is not the GM owns. */
  const isPartyToken = (() => {
    const playerIds = new Set(campaign?.memberships?.filter((m) => m.role !== 'GM').map((m) => m.userId));
    const ownerOf = new Map(campaign?.characters?.map((c) => [c.id, c.userId]));
    return (token: Token): boolean => {
      const owner = token.characterId ? ownerOf.get(token.characterId) : undefined;
      return token.type === TokenType.PLAYER || (owner !== undefined && playerIds.has(owner));
    };
  })();

  /**
   * The characters of the party's tokens on the table's map, once each.
   */
  const partyCharacterIds = (() => {
    const ids: string[] = [];
    for (const token of currentMap?.tokens ?? []) {
      if (token.characterId && !ids.includes(token.characterId) && isPartyToken(token)) ids.push(token.characterId);
    }
    return ids;
  })();
  /** A creature with no hit points left. A character of the party at 0 is still in the fight, and has turns. */
  const isDown = (token: Token): boolean => {
    const hp = isPartyToken(token) ? null : visibleTokenHp(token, characterHp, isGM);
    return hp !== null && hp.current <= 0;
  };

  const [askLongRest, setAskLongRest] = useState(false);
  const [resting, setResting] = useState(false);
  const restTheParty = async (kind: 'short' | 'long') => {
    if (!socket) return;
    setResting(true);
    const answer = await socket.takeRest({ characterIds: partyCharacterIds, kind });
    setResting(false);
    setAskLongRest(false);
    if (answer.ok) showToast(t(kind === 'short' ? 'initiative.partyRest.shortDone' : 'initiative.partyRest.longDone'), 'success');
    else showToast(t(actionErrorKey(answer.error)), 'error');
  };
  const pickPartyRest = (kind: 'short' | 'long') => {
    if (kind === 'short') { void restTheParty(kind); return; }
    setAskLongRest(true);
  };

  /** The combatants with no initiative yet, for the GM's one-click roll and the question a start asks. */
  const unrolled = combatState.combatants.filter((c) => c.initiative === null);

  const startFight = () => {
    setAskUnrolled(false);
    socket?.emitInitiativeStart();
  };
  const handleStart = () => (unrolled.length > 0 ? setAskUnrolled(true) : startFight());
  const rollMissing = (start: boolean) => {
    setAskUnrolled(false);
    socket?.emitInitiativeRollMissing({ start });
  };

  const handleNext = useCallback((e: React.MouseEvent) => {
    if (socket) advanceTurn(e, socket);
  }, [socket]);

  const handleEnd = useCallback(() => {
    if (!socket) return;
    setShowEndConfirm(true);
  }, [socket]);

  const handleEndConfirmed = useCallback(() => {
    setShowEndConfirm(false);
    if (!socket) return;
    socket.emitInitiativeEnd();
  }, [socket]);

  const handleDragStart = useCallback((_e: React.DragEvent, tokenId: string) => {
    dragTokenId.current = tokenId;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, tokenId: string) => {
    e.preventDefault();
    setDragOverTokenId(tokenId);
  }, []);

  /**
   * Put one combatant at a new place in the order and send it. A drop and the
   * grip's arrow keys both come here, so both reach the server the same way.
   * Returns the moved entry and where it went, or null when nothing moved.
   */
  const reorderTo = useCallback((tokenId: string, toIndex: number) => {
    if (!socket) return null;
    const current = combatState.combatants;
    const fromIndex = current.findIndex((c) => c.tokenId === tokenId);
    if (fromIndex === -1 || toIndex < 0 || toIndex >= current.length || fromIndex === toIndex) return null;

    const reordered = [...current];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);

    // Optimistic update — the server's broadcast replaces this moments later.
    useGameStore.getState().setCombatState({ ...combatState, combatants: reordered });
    socket.emitInitiativeReorder({ orderedTokenIds: reordered.map((c) => c.tokenId) });
    return { moved, toIndex, total: reordered.length };
  }, [socket, combatState]);

  const handleDrop = useCallback((_e: React.DragEvent, targetTokenId: string) => {
    const draggedId = dragTokenId.current;
    dragTokenId.current = null;
    setDragOverTokenId(null);
    if (!draggedId || draggedId === targetTokenId) return;
    const toIndex = combatState.combatants.findIndex((c) => c.tokenId === targetTokenId);
    if (toIndex !== -1) reorderTo(draggedId, toIndex);
  }, [combatState.combatants, reorderTo]);

  /** The grip's Up and Down arrow keys, and the Up and Down buttons: one place, through the same path a drop takes. */
  const moveCombatant = useCallback((tokenId: string, step: -1 | 1, from: MoveControl) => {
    const fromIndex = combatState.combatants.findIndex((c) => c.tokenId === tokenId);
    if (fromIndex === -1) return;
    const result = reorderTo(tokenId, fromIndex + step);
    if (!result) return;
    refocusAfterMove.current = { tokenId, from };
    setMoveAnnouncement(t('initiative.movedTo', { name: tokenDisplayName(result.moved), position: result.toIndex + 1, total: result.total }));
  }, [combatState.combatants, reorderTo, t]);

  // Moving a focused row in the DOM can drop the cursor; put it back on the
  // control that moved the row, or on its grip where that control is now
  // off, at the top or the bottom.
  useLayoutEffect(() => {
    const moved = refocusAfterMove.current;
    if (!moved) return;
    refocusAfterMove.current = null;
    const id = CSS.escape(moved.tokenId);
    const button = moved.from === 'grip' ? null
      : listRef.current?.querySelector<HTMLButtonElement>(`[data-move-token="${id}"][data-move="${moved.from}"]`);
    const target = button && !button.disabled ? button : listRef.current?.querySelector<HTMLElement>(`[data-grip-token="${id}"]`);
    if (target && document.activeElement !== target) target.focus();
  }, [combatState.combatants]);

  // The combatant whose turn comes up is brought into view, with the one
  // beside it, as the turn passes; so is the current one as the list is first
  // shown. Nothing else moves the list, and a turn that passes under a hand
  // that is scrolling, dragging a row or typing a value leaves it alone: the
  // line above the list says whose turn it is. Only the list moves, never the
  // page or a sheet around it, as scrollIntoView might.
  const handScrolledAt = useRef(0);
  const scrolledByHand = () => { handScrolledAt.current = Date.now(); };
  const reducedMotion = useReducedMotionConfig();
  const listShown = compact || !collapsed;
  const turnTokenId = combatState.active ? combatState.currentTokenId : null;
  const followedTurn = useRef<string | null>(null);
  const showTurn = useEffectEvent((tokenId: string, smooth: boolean) => {
    const scroller = scrollerRef.current;
    const row = scroller?.querySelector(`[data-combatant-row="${CSS.escape(tokenId)}"]`);
    if (!scroller || !row || dragTokenId.current !== null || justScrolled(handScrolledAt.current)) return;
    if (document.activeElement instanceof HTMLInputElement && scroller.contains(document.activeElement)) return;
    const box = scroller.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    const above = at.top - at.height - box.top;
    const below = at.bottom + at.height - box.bottom;
    const by = above < 0 ? above : Math.max(0, below);
    const top = Math.max(0, scroller.scrollTop + by);
    if (top !== scroller.scrollTop) scroller.scrollTo({ top, behavior: smooth && !reducedMotion ? 'smooth' : 'auto' });
  });
  useEffect(() => {
    if (!listShown || turnTokenId === null) {
      followedTurn.current = null;
      return;
    }
    showTurn(turnTokenId, followedTurn.current !== null);
    followedTurn.current = turnTokenId;
  }, [listShown, turnTokenId]);

  const handleDragEnd = useCallback(() => {
    dragTokenId.current = null;
    setDragOverTokenId(null);
  }, []);

  // ── Derived ──────────────────────────────────────────────────────────────

  const combatantIds = new Set(combatState.combatants.map((c) => c.tokenId));
  const currentIndex = combatState.active ? combatState.combatants.findIndex((c) => c.tokenId === combatState.currentTokenId) : -1;
  const currentCombatant = combatState.combatants[currentIndex];
  /** Who has acted is only said by a server that keeps it. */
  const isStillToAct = (tokenId: string, index: number) =>
    index < currentIndex && combatState.acted !== undefined && !combatState.acted.includes(tokenId);

  // ── Render ───────────────────────────────────────────────────────────────

  const hasCombatants = combatState.combatants.length > 0;
  /** Where the fight is: its round, or how many are ready before it starts. */
  const statusBadges = (
    <>
      {combatState.active && (
        <span className="text-xs font-bold text-accent-ink bg-warm-amber/10 border border-warm-amber/20 rounded-sm px-1.5 py-0.5">
          {t('initiative.round', { round: combatState.round })}
        </span>
      )}
      {hasCombatants && !combatState.active && (
        <span className="text-xs text-stone-gray bg-stone-gray/10 rounded-sm px-1.5 py-0.5">
          {t('initiative.ready', { count: combatState.combatants.length })}
        </span>
      )}
    </>
  );

  return (
    <>
      {/* No taller than its place: the list scrolls inside, between the turn's
          line and the turn's buttons, which stay in view. */}
      <div className="flex max-h-full flex-col bg-soft-cream border border-moss-green/20 rounded-xl shadow-xs overflow-hidden">
        {isGM && (
          <>
            <p id={reorderHintId} className="sr-only">
              {t('initiative.reorderHint')}
            </p>
            <p role="status" aria-live="polite" className="sr-only">{moveAnnouncement}</p>
          </>
        )}
        {/* Header. The compact layout's sheet names the panel already, and
            folding the tracker there would only hide it: the round, or the
            count ready, stands alone. */}
        {compact ? (
          (combatState.active || hasCombatants) && (
            <div className="flex shrink-0 items-center gap-2 px-3 pt-3">
              {statusBadges}
            </div>
          )
        ) : (
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
          className="w-full shrink-0 flex items-center justify-between px-4 py-3 bg-parchment/40 hover:bg-parchment/60 transition-colors"
        >
          <div className="flex items-center gap-2">
            <Swords className="w-4 h-4 text-brand-ink" />
            <span className="font-semibold text-brand-ink text-sm">{t('initiative.title')}</span>
            {statusBadges}
          </div>
          {collapsed ? (
            <ChevronDown className="w-4 h-4 text-stone-gray" />
          ) : (
            <ChevronUp className="w-4 h-4 text-stone-gray" />
          )}
        </button>
        )}

        {(compact || !collapsed) && (
          <>
            {/* Active turn banner */}
            {combatState.active && currentCombatant && (
              <div className="mx-2 mt-2 flex shrink-0 items-center gap-2 px-3 py-1.5 bg-warm-amber/10 border border-warm-amber/30 rounded-lg">
                <div className="w-2 h-2 rounded-full bg-warm-amber animate-pulse shrink-0" />
                <span className="text-xs font-semibold text-accent-ink truncate">
                  {t('initiative.turnOf', { name: tokenDisplayName(currentCombatant) })}
                </span>
              </div>
            )}

            {/* A player's own turn: they end it themselves. */}
            <EndTurnButton className="mx-2 mt-2 shrink-0" />

            {/* What scrolls: the list, and what is not needed on every turn. */}
            <div
              ref={scrollerRef}
              onWheel={scrolledByHand}
              onTouchMove={scrolledByHand}
              // The scroll bar itself, not something in the list.
              onPointerDown={(e) => { if (e.target === e.currentTarget) scrolledByHand(); }}
              className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-2"
            >
              {/* Combatant list */}
              {hasCombatants ? (
                <div ref={listRef} className="space-y-1">
                  {combatState.combatants.map((entry, index) => (
                    <CombatantRow
                      key={entry.tokenId}
                      isFirst={index === 0}
                      isLast={index === combatState.combatants.length - 1}
                      entry={entry}
                      isActive={combatState.active && entry.tokenId === combatState.currentTokenId}
                      stillToAct={isStillToAct(entry.tokenId, index)}
                      isPeeked={entry.tokenId === peekTokenId}
                      isGM={isGM}
                      coarsePointer={coarsePointer}
                      canRoll={canRollFor(entry.tokenId)}
                      mapId={mapId}
                      isDragOver={isGM && dragOverTokenId === entry.tokenId}
                      reorderHintId={reorderHintId}
                      onSetInitiative={handleSetInitiative}
                      onRoll={handleRollForToken}
                      onRemove={handleRemove}
                      onDragStart={handleDragStart}
                      onDragOver={handleDragOver}
                      onDrop={handleDrop}
                      onDragEnd={handleDragEnd}
                      onMove={moveCombatant}
                      spend={combatState.active ? combatState.spend?.[entry.tokenId] : undefined}
                      givingBack={menu?.of === 'giveBack' && menu.tokenId === entry.tokenId}
                      onOpenGiveBack={(tokenId, x, y, byKeyboard) => openMenu('giveBack', tokenId, x, y, byKeyboard)}
                      hasMenu={combatantMenuItems(entry).length > 0}
                      hasSheet={offersSheet(entry)}
                      onOpenMenu={(tokenId, x, y, byKeyboard) => openMenu('combatant', tokenId, x, y, byKeyboard)}
                      onOpenSheet={(tokenId) => {
                        // A double-click on the name: its first click opened the menu.
                        setMenu(null);
                        void openSheet(tokenId);
                      }}
                    />
                  ))}
                </div>
              ) : (
                <div className="text-center py-4 text-stone-gray">
                  <Swords className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  <p className="text-xs">{t('initiative.empty')}</p>
                  {isGM && (
                    <p className="text-xs mt-1">{t('initiative.emptyHint')}</p>
                  )}
                </div>
              )}

              {/* GM controls */}
              {isGM && (
                <div className="space-y-2 pt-1 border-t border-moss-green/10">
                  {/* Add combatant */}
                  {viewedMapId && (
                    <button
                      onClick={() => setShowAddModal(true)}
                      className="w-full flex items-center justify-center gap-2 py-1.5 px-3 text-xs font-medium text-brand-ink border border-dashed border-moss-green/30 rounded-lg hover:bg-moss-green/5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {t('initiative.addCombatant')}
                    </button>
                  )}

                  {/* Rest for the party: only between fights, as the server refuses one during. */}
                  {!combatState.active && (
                    <button
                      type="button"
                      data-party-rest
                      disabled={partyCharacterIds.length === 0}
                      aria-haspopup="menu"
                      aria-expanded={menu?.of === 'partyRest'}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        openMenu('partyRest', '', rect.left, rect.bottom, e.detail === 0);
                      }}
                      className="w-full flex items-center justify-center gap-2 py-1.5 px-3 text-xs font-medium text-brand-ink border border-moss-green/30 rounded-lg hover:bg-moss-green/5 transition-colors disabled:opacity-50"
                    >
                      <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                      {t('actionBar.rest.party')}
                    </button>
                  )}

                  {unrolled.length > 0 && (
                    <button
                      type="button"
                      onClick={() => rollMissing(false)}
                      className="w-full flex items-center justify-center gap-2 py-1.5 px-3 text-xs font-medium text-brand-ink border border-moss-green/30 rounded-lg hover:bg-moss-green/5 transition-colors"
                    >
                      <Dices className="w-3.5 h-3.5" aria-hidden="true" />
                      {t('initiative.rollMissing')}
                    </button>
                  )}
                </div>
              )}

              {/* Initiative hint for GM */}
              {isGM && hasCombatants && !combatState.active && (
                <p className="text-xs text-stone-gray text-center">
                  {t('initiative.gmHintBefore')}<Dices className="w-3 h-3 inline" />{t('initiative.gmHintAfter')}
                </p>
              )}

              {/* The same nudge for a player who has a combatant of their own and
                  has not rolled yet — the die is small and easy to miss. */}
              {!isGM && hasCombatants && !combatState.active && playerNeedsToRoll && (
                <p className="text-xs text-stone-gray text-center">
                  <Dices className="w-3 h-3 inline" />{t('initiative.playerHintAfter')}
                </p>
              )}
            </div>

            {/* Start / Next / End: below the list, always in view. */}
            {isGM && hasCombatants && (
              <div className="flex shrink-0 gap-2 border-t border-moss-green/20 p-2">
                {!combatState.active ? (
                  <button
                    onClick={handleStart}
                    className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-moss-green text-brand-text rounded-lg hover:bg-brand-hover transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {t('initiative.start')}
                  </button>
                ) : (
                  <>
                    <button
                      onClick={handleNext}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-accent text-accent-text rounded-lg hover:bg-accent-hover transition-colors"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      {t('initiative.next')}
                    </button>
                    <button
                      onClick={handleEnd}
                      className="flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold border border-danger/30 text-danger-ink rounded-lg hover:bg-danger/10 transition-colors"
                      aria-label={t('initiative.endTooltip')}
                      title={t('initiative.endTooltip')}
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Add combatant modal */}
      <AddCombatantModal
        open={showAddModal && viewedMapId !== null}
        tokens={tokens}
        combatantIds={combatantIds}
        isDown={isDown}
        addingAll={addingAll}
        onAdd={handleAddToken}
        onAddAll={(chosen) => void handleAddAll(chosen)}
        onClose={() => setShowAddModal(false)}
      />

      {menu && (() => {
        const place = { x: menu.x, y: menu.y, autoFocus: menu.byKeyboard, onClose: closeMenu };
        if (menu.of === 'partyRest') {
          const kinds: FlatMenuItem[] = (['short', 'long'] as const).map((kind) => ({
            kind: 'command', id: kind, label: t(`actionBar.rest.${kind}`), run: () => pickPartyRest(kind),
          }));
          return <CharacterContextMenu key={menu.opening} {...place} items={kinds} title={t('actionBar.rest.party')} />;
        }
        const entry = combatantOf(menu.tokenId);
        if (!entry) return null;
        const name = tokenDisplayName(tokenOf(menu.tokenId) ?? entry);
        if (menu.of === 'giveBack') {
          const parts: FlatMenuItem[] = RESTORE_PARTS.map((part) => ({
            kind: 'command', id: part, label: t(`actionBar.restore.${part}`), run: () => handleRestore(entry.tokenId, part),
          }));
          return <CharacterContextMenu key={menu.opening} {...place} items={parts} title={t('actionBar.restore.menu', { name })} />;
        }
        return <CharacterContextMenu key={menu.opening} {...place} items={combatantMenuItems(entry)} title={name} />;
      })()}

      {sheet && campaign && membership && (
        <CharacterSheetViewerModal
          character={sheet.character}
          campaignId={campaign.id}
          membership={membership}
          // Rolls from it reach the whole table, as from Roll... below,
          // or the GM alone for a combatant on a map the table is not on.
          // Named as the map names the token, read from the table's map
          // when the GM has another on screen.
          publicName={characterRollPublicName(tokenOf(sheet.tokenId) ?? tableTokenOf(sheet.tokenId), user?.id)}
          token={checkTokenOf(sheet.tokenId)}
          secretRolls={mapOf(sheet.tokenId) !== mapId}
          onClose={() => setSheet(null)}
        />
      )}

      {characterRolls && (
        <CharacterRollPicker
          characterId={characterRolls.characterId}
          anchorX={characterRolls.x}
          anchorY={characterRolls.y}
          publicName={characterRollPublicName(tokenOf(characterRolls.tokenId), user?.id)}
          token={checkTokenOf(characterRolls.tokenId)}
          onRoll={rollFor(characterRolls.tokenId)}
          onRollInitiative={canRollFor(characterRolls.tokenId) ? () => handleRollForToken(characterRolls.tokenId) : undefined}
          onClose={() => setCharacterRolls(null)}
        />
      )}

      {creatureRolls && (() => {
        const token = tokenOf(creatureRolls.tokenId);
        if (!token) return null;
        return (
          <NpcRollPicker
            token={token}
            gameSystem={playedGameSystem(campaign?.gameSystem) ?? 'FIFTH_EDITION'}
            anchorX={creatureRolls.x}
            anchorY={creatureRolls.y}
            onRoll={rollFor(creatureRolls.tokenId)}
            onClose={() => setCreatureRolls(null)}
          />
        );
      })()}

      {/* A start with someone unrolled */}
      <Modal
        open={askUnrolled}
        onClose={() => setAskUnrolled(false)}
        title={t('initiative.unrolledTitle')}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink">{t('initiative.unrolledBody', { names: unrolled.map((c) => tokenDisplayName(c)).join(', ') })}</p>
          <div className="flex flex-col gap-2">
            <Button onClick={() => rollMissing(true)}>{t('initiative.rollMissingAndStart')}</Button>
            <Button variant="secondary" onClick={startFight}>{t('initiative.startAnyway')}</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={askLongRest}
        title={t('initiative.partyRest.longTitle')}
        message={t('initiative.partyRest.longBody', { count: partyCharacterIds.length })}
        confirmLabel={t('initiative.partyRest.takeLong')}
        variant="info"
        isLoading={resting}
        onConfirm={() => void restTheParty('long')}
        onCancel={() => setAskLongRest(false)}
      />

      {/* End combat confirmation */}
      <ConfirmDialog
        isOpen={showEndConfirm}
        title={t('initiative.endTitle')}
        message={t('initiative.endMessage')}
        confirmLabel={t('initiative.endTitle')}
        variant="danger"
        onConfirm={handleEndConfirmed}
        onCancel={() => setShowEndConfirm(false)}
      />
    </>
  );
}
