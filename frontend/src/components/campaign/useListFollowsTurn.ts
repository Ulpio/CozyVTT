// ============================================
// The initiative list goes with the turn
//
// The combatant whose turn comes up is brought into view, with the one beside
// it, as the turn passes; so is the current one as the list is first shown.
// Nothing else moves the list, and a turn that passes under a hand that is
// scrolling (by wheel, finger, scroll bar or keyboard), dragging a row or
// typing a value leaves it alone: the line above the list says whose turn it
// is. Only the list moves, never the page or a sheet around it, as
// scrollIntoView might.
// ============================================

import { useEffect, useEffectEvent, useRef, type PointerEvent, type RefObject, type UIEvent } from 'react';
import { useReducedMotionConfig } from 'framer-motion';

/** How long after the list was last scrolled by hand a passing turn leaves it alone. */
const HAND_SCROLL_MS = 600;
const justScrolled = (at: number): boolean => Date.now() - at < HAND_SCROLL_MS;

interface FollowTurn {
  /** What scrolls; its rows carry `data-combatant-row`. */
  scrollerRef: RefObject<HTMLDivElement | null>;
  shown: boolean;
  /** The combatant whose turn it is; null outside a fight. */
  turnTokenId: string | null;
  /** The combatant being dragged to another place. */
  draggedRef: RefObject<string | null>;
}

/** The scroller's own listeners, by which a hand is told from the list's own movement. */
export function useListFollowsTurn({ scrollerRef, shown, turnTokenId, draggedRef }: FollowTurn) {
  const reducedMotion = useReducedMotionConfig();
  const hand = useRef({ scrolledAt: 0, onBar: false });
  // Where the list was last sent, and how near it has come.
  const sent = useRef<{ top: number; away: number } | null>(null);
  const byHand = () => {
    sent.current = null;
    hand.current.scrolledAt = Date.now();
  };

  const followed = useRef<string | null>(null);
  const showTurn = useEffectEvent((tokenId: string, smooth: boolean) => {
    const scroller = scrollerRef.current;
    const row = scroller?.querySelector(`[data-combatant-row="${CSS.escape(tokenId)}"]`);
    if (!scroller || !row || draggedRef.current !== null) return;
    if (hand.current.onBar || justScrolled(hand.current.scrolledAt)) return;
    if (document.activeElement instanceof HTMLInputElement && scroller.contains(document.activeElement)) return;
    const box = scroller.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    const above = at.top - at.height - box.top;
    const below = at.bottom + at.height - box.bottom;
    const top = Math.max(0, scroller.scrollTop + (above < 0 ? above : Math.max(0, below)));
    if (top === scroller.scrollTop) return;
    sent.current = { top, away: Math.abs(top - scroller.scrollTop) };
    scroller.scrollTo({ top, behavior: smooth && !reducedMotion ? 'smooth' : 'auto' });
  });
  useEffect(() => {
    if (!shown || turnTokenId === null) {
      followed.current = null;
      return;
    }
    showTurn(turnTokenId, followed.current !== null);
    followed.current = turnTokenId;
  }, [shown, turnTokenId]);

  return {
    onWheel: byHand,
    onTouchMove: byHand,
    onScroll: (e: UIEvent<HTMLElement>) => {
      // On its way where it was sent, it only comes nearer (a pixel for rounding).
      const away = sent.current ? Math.abs(sent.current.top - e.currentTarget.scrollTop) : Infinity;
      if (sent.current && away <= sent.current.away + 1) sent.current.away = Math.min(away, sent.current.away);
      else byHand();
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      // The scroll bar itself, not something in the list. Its release may be
      // told only by the next move of the pointer.
      if (e.target !== e.currentTarget) return;
      byHand();
      hand.current.onBar = true;
      const released = new AbortController();
      const onRelease = (event: globalThis.PointerEvent) => {
        if (event.type === 'pointermove' && event.buttons !== 0) return;
        hand.current.onBar = false;
        released.abort();
      };
      for (const type of ['pointerup', 'pointercancel', 'pointermove'] as const) window.addEventListener(type, onRelease, { signal: released.signal });
    },
  };
}
