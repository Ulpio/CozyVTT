/**
 * GmFogControls
 * GM-only fog of war controls panel.
 * Carries the per-map switch: with fog on, the GM reveals or hides regions
 * by dragging a box over the map (the selection snaps to whole grid squares)
 * plus bulk reveal/hide actions; with fog off the panel says so and offers
 * nothing that would change what players see.
 */

import { useId, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type FogToolMode = 'fog-reveal' | 'fog-hide' | null;

/** How much of a map its fog leaves open: all of it, none or part. */
export type FogExtent = 'revealed' | 'hidden' | 'part';

interface GmFogControlsProps {
  /** The map the panel acts on: a question asked of one map is not answered on another. */
  mapId: string;
  fogMode: FogToolMode;
  onFogModeChange: (mode: FogToolMode) => void;
  onRevealAll: () => void;
  onHideAll: () => void;
  /** Whether manual fog applies on this map. */
  fogEnabled: boolean;
  /** How the map's fog stands now; absent until it is known. */
  fogExtent?: FogExtent;
  /** The GM ticked or unticked "Fog of war on this map". */
  onFogEnabledChange: (enabled: boolean) => void;
  /**
   * Forget what every player has seen of this map. Absent when the map has
   * no explored memory to forget (lighting off, or the setting off).
   */
  onResetExploration?: () => void;
  /**
   * Called when the panel is folded away, so the tool it holds can be put
   * down with it. Leaving a fog tool armed behind a closed panel means the
   * next drag on the map reveals or hides ground with nothing on screen
   * saying why.
   */
  onCollapse?: () => void;
}

/**
 * A Confirm? state's pulse: a ring round the button, so its label keeps its
 * contrast through the pulse (GmFogControls.test.tsx). Its colour is the fill's.
 */
function ConfirmPulse({ ring }: { ring: 'ring-brand' | 'ring-accent' }) {
  return <span aria-hidden="true" className={`absolute inset-0 rounded ring-2 ${ring} animate-pulse pointer-events-none`} />;
}

type BulkAction = 'revealAll' | 'hideAll' | 'reset';

/** How the fog stands after an action, while what it says it did is still so. */
const LEAVES: Partial<Record<BulkAction, FogExtent>> = { revealAll: 'revealed', hideAll: 'hidden' };

export default function GmFogControls({
  mapId,
  fogMode,
  onFogModeChange,
  onRevealAll,
  onHideAll,
  fogEnabled,
  fogExtent,
  onFogEnabledChange,
  onResetExploration,
  onCollapse,
}: GmFogControlsProps) {
  const { t } = useTranslation();
  // The one bulk action waiting for its second click. It waits until it is
  // confirmed or cancelled: one that lapsed by itself looked like a dead button.
  const [asking, setAsking] = useState<BulkAction | null>(null);
  /** The bulk action just done, said until the next one or until the fog changes. */
  const [done, setDone] = useState<BulkAction | null>(null);
  // Another map, or a fog tool picked: what was asked and what was done are
  // of before. Set while drawing, so no click falls between.
  const [seen, setSeen] = useState({ mapId, fogMode });
  if (seen.mapId !== mapId || seen.fogMode !== fogMode) {
    setSeen({ mapId, fogMode });
    if (seen.mapId !== mapId || fogMode) {
      setAsking(null);
      setDone(null);
    }
  }
  if (done && fogExtent && LEAVES[done] && LEAVES[done] !== fogExtent) setDone(null);
  /** The bulk actions' buttons: Cancel gives the keyboard back to the one that asked. */
  const buttons = useRef<Partial<Record<BulkAction, HTMLButtonElement | null>>>({});
  const confirmRevealAll = asking === 'revealAll';
  const confirmHideAll = asking === 'hideAll';
  const confirmReset = asking === 'reset';

  const press = (action: BulkAction, run: () => void) => {
    if (asking !== action) { setAsking(action); setDone(null); return; }
    setAsking(null);
    setDone(action);
    run();
  };
  // Folded away to begin with, like the other map tools: a GM arriving at the
  // table wants to see the map, not three open panels over it.
  const [collapsed, setCollapsed] = useState(true);
  const bodyId = useId();

  /** What the second click does, with a way back; then that it was done. */
  const bulkStatus = (actions: BulkAction[]) => (
    <div role="status" className="px-1 text-xs leading-snug text-ink">
      {asking && actions.includes(asking) && (
        <span className="flex items-center justify-between gap-2">
          <span>{t(`gmFog.${asking}ConfirmHint`)}</span>
          <button type="button" onClick={() => { buttons.current[asking]?.focus({ preventScroll: true }); setAsking(null); }} className="touch-target shrink-0 rounded px-2 py-1 font-medium text-brand-ink underline hover:bg-moss-green/10">
            {t('common.cancel')}
          </button>
        </span>
      )}
      {done && actions.includes(done) && t(`gmFog.${done}Done`)}
    </div>
  );

  return (
    <div className="flex flex-col gap-0 bg-surface/95 rounded-lg border border-moss-green/25 min-w-[160px] overflow-hidden">
      {/* Header with collapse toggle */}
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        className="touch-target w-full flex items-center justify-between px-2 py-1.5 cursor-pointer hover:bg-moss-green/10 select-none"
        onClick={() => {
          const next = !collapsed;
          setCollapsed(next);
          setAsking(null);
          setDone(null);
          if (next) onCollapse?.();
        }}
      >
        <span className="text-xs text-brand-ink font-medium uppercase tracking-wide">{t('gmFog.title')}</span>
        <span className="text-ink-muted text-xs" aria-hidden="true">{collapsed ? '▶' : '▼'}</span>
      </button>
    {!collapsed && (
      <div id={bodyId} className="flex flex-col gap-2 p-2 pt-1">

      {/* The per-map switch. Off puts an armed tool down first: a reveal box
          dragged with fog off would change nothing players can see. */}
      <label className="touch-target flex items-center gap-2 px-1 py-0.5 text-xs text-ink cursor-pointer select-none">
        <input
          type="checkbox"
          className="w-3.5 h-3.5 accent-success"
          checked={fogEnabled}
          onChange={(e) => {
            const next = e.target.checked;
            setAsking(null);
            setDone(null);
            if (!next) onFogModeChange(null);
            onFogEnabledChange(next);
          }}
          aria-label={t('gmFog.enabled')}
        />
        {t('gmFog.enabled')}
      </label>

      {!fogEnabled && (
        <p className="px-1 text-[11px] leading-snug text-ink-muted">
          {t('gmFog.offNote')}
        </p>
      )}

      {fogEnabled && (<>
      {/* Mode toggle */}
      <div className="flex gap-1">
        <button
          onClick={() => onFogModeChange(fogMode === 'fog-reveal' ? null : 'fog-reveal')}
          className={`touch-target flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-xs font-medium transition-colors ${
            fogMode === 'fog-reveal'
              ? 'bg-success/25 text-success-ink border border-success/50'
              : 'bg-surface-light/60 text-ink border border-moss-green/30 hover:bg-moss-green/10'
          }`}
          title={t('gmFog.revealHint')}
          aria-label={t('gmFog.revealLabel')}
        >
          <Eye className="w-3.5 h-3.5" />
          {t('gmFog.reveal')}
        </button>
        <button
          onClick={() => onFogModeChange(fogMode === 'fog-hide' ? null : 'fog-hide')}
          className={`touch-target flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-xs font-medium transition-colors ${
            fogMode === 'fog-hide'
              ? 'bg-accent text-accent-text'
              : 'bg-surface-light/60 text-ink border border-moss-green/30 hover:bg-moss-green/10'
          }`}
          title={t('gmFog.hideHint')}
          aria-label={t('gmFog.hideLabel')}
        >
          <EyeOff className="w-3.5 h-3.5" />
          {t('gmFog.hide')}
        </button>
      </div>

      {/* How-to hint — only while a mode is armed */}
      {fogMode && (
        <p className="px-1 text-[11px] leading-snug text-ink-muted">
          {fogMode === 'fog-reveal' ? t('gmFog.dragHintReveal') : t('gmFog.dragHintHide')}
          <span className="block mt-0.5 text-ink-muted">{t('gmFog.cancelHint')}</span>
        </p>
      )}

      {/* Bulk actions */}
      <div className="flex gap-1 pt-1 border-t border-moss-green/20">
        {/* Each Confirm? state takes dark text on its light fill, readable
            in every theme, and pulses a ring round it, never its label. */}
        <button
          ref={(el) => { buttons.current.revealAll = el; }}
          onClick={() => press('revealAll', onRevealAll)}
          className={`touch-target relative flex-1 px-2 py-1 rounded font-medium transition-colors ${
            confirmRevealAll
              ? 'bg-brand text-brand-text text-sm font-semibold'
              : 'text-xs bg-surface-light/60 text-ink border border-moss-green/30 hover:bg-success/20 hover:text-success-ink'
          }`}
          title={confirmRevealAll ? t('gmFog.revealAllConfirmHint') : t('gmFog.revealAllHint')}
          aria-label={t('gmFog.revealAllLabel')}
        >
          {confirmRevealAll && <ConfirmPulse ring="ring-brand" />}
          {confirmRevealAll ? t('gmFog.confirm') : t('gmFog.revealAll')}
        </button>
        <button
          ref={(el) => { buttons.current.hideAll = el; }}
          onClick={() => press('hideAll', onHideAll)}
          className={`touch-target relative flex-1 px-2 py-1 rounded font-medium transition-colors ${
            confirmHideAll
              ? 'bg-accent text-accent-text text-sm font-semibold'
              : 'text-xs bg-surface-light/60 text-ink border border-moss-green/30 hover:bg-accent/20 hover:text-accent-ink'
          }`}
          title={confirmHideAll ? t('gmFog.hideAllConfirmHint') : t('gmFog.hideAllHint')}
          aria-label={t('gmFog.hideAllLabel')}
        >
          {confirmHideAll && <ConfirmPulse ring="ring-accent" />}
          {confirmHideAll ? t('gmFog.confirm') : t('gmFog.hideAll')}
        </button>
      </div>
      {bulkStatus(['revealAll', 'hideAll'])}
      </>)}

      {/* Explored memory is separate from fog: it is what players' own
          vision has uncovered on a lit map, and only the GM can forget it. */}
      {onResetExploration && (
        <div className="pt-1 border-t border-moss-green/20">
          <button
            ref={(el) => { buttons.current.reset = el; }}
            onClick={() => press('reset', () => onResetExploration?.())}
            className={`touch-target relative w-full px-2 py-1 rounded font-medium transition-colors ${
              confirmReset
                ? 'bg-accent text-accent-text text-sm font-semibold'
                : 'text-xs bg-surface-light/60 text-ink border border-moss-green/30 hover:bg-accent/20 hover:text-accent-ink'
            }`}
            title={confirmReset ? t('gmFog.resetConfirmHint') : t('gmFog.resetHint')}
            aria-label={t('gmFog.reset')}
          >
            {confirmReset && <ConfirmPulse ring="ring-accent" />}
            {confirmReset ? t('gmFog.confirm') : t('gmFog.reset')}
          </button>
          {bulkStatus(['reset'])}
          <p className="px-1 mt-1 text-[10px] leading-snug text-ink-muted">
            {t('gmFog.resetNote')}
          </p>
        </div>
      )}
    </div>
    )}
    </div>
  );
}
