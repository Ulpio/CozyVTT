// ============================================
// The held token: what is in hand, how to put it down, and the way back.
//
// A mouse puts a held token back by leaving the map, a right-click or Esc. A
// finger lifts off the map after every tap, so leaving says nothing, and a
// tablet may have no keyboard: this bar shows while a finger or a pen holds
// a token, naming it, and Put back does what Esc does. A mouse's hold shows it
// too, with the keys in words instead of the button and every press going
// through to the map: a click on a token lifts it, which nothing else said.
// It sits top-centre
// over the map, under the toolbar and clear of the details card in the
// bottom-left and the preview controls in the bottom-right. It lies over
// the GM's tool stack where the two meet, as on a narrow tablet: Put back
// is the thing to reach while a token is held.
// ============================================

import { useTranslation } from 'react-i18next';
import type { Ref } from 'react';
import { useCoarsePointer } from '@/hooks/useMediaQuery';
import Button from '@/components/ui/Button';

interface HeldTokenBarProps {
  /** The held token's name, as this viewer may see it. */
  name: string;
  /** Put the token back where it was picked up; absent for a mouse, which has Esc. */
  onPutBack?: () => void;
  /**
   * Its top, in pixels from the map's, when the toolbar is taller than one
   * row of a mouse's buttons (map/toolbarLayout.ts); otherwise top-20.
   */
  top?: number | null;
  /** The bar itself, which the map measures: the AoE panel starts under it. */
  ref?: Ref<HTMLDivElement>;
}

export default function HeldTokenBar({ name, onPutBack, top = null, ref }: HeldTokenBarProps) {
  const { t } = useTranslation();
  // A phone or a tablet, which may have no Esc to press.
  const noKeys = useCoarsePointer();
  return (
    <div
      // As wide as it needs, up to the map's width less a margin each side:
      // placed from the map's middle, it would otherwise stop at the half to
      // its right. A long name is cut short; Put back keeps its one line.
      className={`absolute top-20 left-1/2 -translate-x-1/2 z-40 glass-panel bg-parchment/95 backdrop-blur-xs shadow-lg px-3 py-2 flex items-center gap-3 w-max max-w-[calc(100%-2rem)]${onPutBack ? '' : ' pointer-events-none'}`}
      style={top !== null ? { top } : undefined}
      ref={ref}
    >
      <div className="min-w-0">
        <p className="text-sm text-stone-gray min-w-0 truncate">
          {t('heldToken.holding')}{' '}<span className="font-semibold text-brand-ink">{name}</span>
        </p>
        <p className="text-xs text-stone-gray">{t(onPutBack ? 'heldToken.howTouch' : noKeys ? 'heldToken.howMouseNoKeys' : 'heldToken.howMouse')}</p>
      </div>
      {onPutBack && (
        <Button variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" onClick={onPutBack}>
          {t('heldToken.putBack')}
        </Button>
      )}
    </div>
  );
}
