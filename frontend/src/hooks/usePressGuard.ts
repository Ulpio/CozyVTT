import { useCallback, useRef, type MouseEvent } from 'react';

/** How long after a control gives way to another a press still belongs to the one that left. */
const PRESS_GUARD_MS = 500;

/** The same for a press the browser counts as the second or later of a run: a slow double click. */
const REPEATED_PRESS_GUARD_MS = 1000;

/**
 * Tells a press meant for a control from one meant for what stood in its
 * place just before: right after that one was pressed, left or moved, the
 * second press of a double click or tap would land on this one.
 *
 * `left` names the control last pressed or gone, or the change that moved
 * them; `strayed` is whether a press on `key` was meant for it.
 */
export function usePressGuard() {
  const last = useRef<{ key: string; at: number } | null>(null);
  const left = useCallback((key: string) => { last.current = { key, at: performance.now() }; }, []);
  const strayed = useCallback((key: string, event: MouseEvent) => (
    last.current !== null && last.current.key !== key && performance.now() - last.current.at < (event.detail > 1 ? REPEATED_PRESS_GUARD_MS : PRESS_GUARD_MS)
  ), []);
  return { left, strayed };
}
