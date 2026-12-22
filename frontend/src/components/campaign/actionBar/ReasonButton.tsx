// ============================================
// A button that is off and can say why. With a `reason` it stays in the tab
// order and takes presses (aria-disabled, not disabled): a tap, a click or the
// keyboard's focus shows the reason over it, and nothing is done. A mouse
// still reads it by resting on the button, and a screen reader with the
// button's name (its title). The bubble is drawn on the body, so neither the
// bar's menus nor the sheet they are in cut it off.
// ============================================

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent } from 'react';
import FloatingLayer from '@/components/ui/FloatingLayer';

interface ReasonButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Why it cannot be pressed now; without one it is a plain button. */
  reason?: string;
}

/** How long the reason stays after a press, where no blur comes to take it away. */
const SHOWN_MS = 5000;
/** The bubble's widest, and its distance from the screen's edges, in px. */
const WIDTH = 240;
const EDGE = 8;

export default function ReasonButton({ reason, disabled, title, onClick, children, ...rest }: ReasonButtonProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; bottom: number; nonce: number } | null>(null);

  const show = () => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    const half = WIDTH / 2 + EDGE;
    const middle = box.left + box.width / 2;
    setAt((prev) => ({ left: Math.max(half, Math.min(window.innerWidth - half, middle)), bottom: window.innerHeight - box.top + 6, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  useEffect(() => {
    if (!at) return;
    const hide = () => setAt(null);
    const timer = setTimeout(hide, SHOWN_MS);
    // Drawn over the page, it does not follow what scrolls under it.
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [at]);

  return (
    <>
      <button
        ref={button}
        type="button"
        {...rest}
        disabled={disabled && reason === undefined}
        aria-disabled={disabled || reason !== undefined || undefined}
        title={reason ?? title}
        onClick={reason === undefined ? onClick : (e: MouseEvent) => { e.preventDefault(); show(); }}
        onFocus={reason === undefined ? undefined : show}
        onBlur={() => setAt(null)}
      >
        {children}
      </button>
      {reason !== undefined && at && (
        <FloatingLayer>
          <span
            role="tooltip"
            style={{ left: at.left, bottom: at.bottom, maxWidth: WIDTH }}
            className="pointer-events-none fixed z-9998 w-max -translate-x-1/2 rounded-lg bg-ink px-2.5 py-1 text-center text-xs font-medium text-canvas shadow-lg"
          >
            {reason}
          </span>
        </FloatingLayer>
      )}
    </>
  );
}
