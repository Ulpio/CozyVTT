/**
 * The mark beside a sheet value that library items changed, and where the
 * change comes from: the value on the sheet, the one with items and the
 * items' names. On a save or a skill it also tells the advantage or the
 * disadvantage items give, which the server adds when it is rolled.
 *
 * It opens with the mouse over it, and with a click, a tap, Enter or Space,
 * which keep it open until the next press, a press elsewhere, Escape or a
 * scroll. The mark stands inside rows that roll when pressed, so its presses
 * go no further, nor do those on the panel, which React hands to the row too.
 * The panel is drawn on the body (components/ui/FloatingLayer.tsx),
 * where the sheet's scrolling box does not cut it.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import FloatingLayer from '@/components/ui/FloatingLayer';
import type { EffectiveChange, EffectiveRollMode } from '@/types/campaignItems';

interface ItemEffectMarkProps {
  /** What the value is, as the sheet names it. */
  name: string;
  change: EffectiveChange | undefined;
  modes?: EffectiveRollMode[];
  /** How the sheet writes the value. */
  format?: (value: number) => string;
}

/** How far inside the screen's edge the panel stays, and from the mark. */
const EDGE_PX = 8;
const GAP_PX = 4;

const itemNames = (sources: EffectiveChange['sources']) => [...new Set(sources.map((s) => s.itemName))].join(', ');

export function ItemEffectMark({ name, change, modes = [], format }: ItemEffectMarkProps) {
  return change || modes.length > 0 ? <Mark name={name} change={change} modes={modes} format={format} /> : null;
}

function Mark({ name, change, modes, format = String }: ItemEffectMarkProps & { modes: EffectiveRollMode[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<'hover' | 'pressed' | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const items = change && itemNames(change.sources);
  const modeWords = modes.map((m) => t(`actionCard.${m.mode}`));

  // Under the mark, over it where there is no room below; measured before it is painted.
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return;
    const at = button.current.getBoundingClientRect();
    const { width, height } = panel.current.getBoundingClientRect();
    const below = at.bottom + GAP_PX;
    setPlace({
      left: Math.max(EDGE_PX, Math.min(at.left, window.innerWidth - width - EDGE_PX)),
      top: below + height > window.innerHeight - EDGE_PX ? Math.max(EDGE_PX, at.top - GAP_PX - height) : below,
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onPress = (e: PointerEvent) => {
      if (e.target instanceof Node && (button.current?.contains(e.target) || panel.current?.contains(e.target))) return;
      close();
    };
    // Before the dialog the sheet is in, which stays open.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={modes.length > 0 ? t('sheet5e.itemEffects.openMode', { name, modes: modeWords.join(', ') }) : t('sheet5e.itemEffects.open', { name })}
        aria-expanded={open !== null}
        aria-describedby={open ? id : undefined}
        // Not the title of the row it stands in, which tells how to roll.
        title=""
        onPointerDown={(e) => e.stopPropagation()}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen((now) => now ?? 'hover'); }}
        onPointerLeave={() => setOpen((now) => (now === 'hover' ? null : now))}
        onBlur={() => setOpen(null)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((now) => (now === 'pressed' ? null : 'pressed'));
        }}
        className="touch-target inline-flex shrink-0 cursor-help items-center justify-center rounded-full focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="inline-flex items-center gap-0.5 rounded-full border border-spirit/40 bg-spirit/10 px-1.5 text-xs font-medium text-spirit-ink">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {[...(change ? [t('sheet5e.itemEffects.mark')] : []), ...modeWords].join(' · ')}
        </span>
      </button>
      {open && (
        <FloatingLayer>
          <div
            ref={panel}
            id={id}
            role="tooltip"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-60 max-w-[min(18rem,calc(100vw-1rem))] space-y-1 rounded-lg border border-ink/10 bg-paper px-3 py-2 text-left text-sm text-ink shadow-xl wrap-break-word"
            style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}
          >
            <p className="font-semibold">{name}</p>
            {change && <p>{t('sheet5e.itemEffects.values', { from: format(change.from), to: format(change.to) })}</p>}
            {items && <p>{t('sheet5e.itemEffects.from', { items })}</p>}
            {modes.map((m, i) => <p key={m.mode}>{`${modeWords[i]} (${itemNames(m.sources)})`}</p>)}
          </div>
        </FloatingLayer>
      )}
    </>
  );
}
