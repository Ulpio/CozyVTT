/**
 * The text of an input that shows a distance kept in feet in the language's
 * unit (utils/distanceUnit). The text stays as typed until the input is left,
 * when it settles on the distance it was read as: 4 m, held to whole squares,
 * is 4.5 m.
 */

import { useEffect, useRef, useState } from 'react';
import { feetToShown, shownToFeet } from '@/utils/distanceUnit';

interface DistanceText {
  text: string;
  type: (next: string) => void;
  /** Shows the kept distance again. */
  settle: (feet?: number | null) => void;
}

const textOf = (feet: number | null | undefined) => (feet == null ? '' : String(feetToShown(feet)));

/**
 * With `within`, a distance typed is only ever reported inside it: one below
 * the least is on its way to another (the "1" of "12") or a mistake, and is
 * not reported; one above the most is reported as the most.
 */
export function useDistanceText(feet: number | null | undefined, onChange: (feet: number) => void, squares = false, within?: { min?: number; max?: number }): DistanceText {
  const [text, setText] = useState(textOf(feet));
  // What the text was last read as, so a change from elsewhere is told from one's own.
  const reported = useRef(feet);

  useEffect(() => {
    if (feet !== reported.current) setText(textOf(feet));
    reported.current = feet;
  }, [feet]);

  return {
    text,
    type: (next) => {
      setText(next);
      if (next.trim() === '' || !Number.isFinite(Number(next))) return;
      let read = shownToFeet(Number(next), squares);
      if (within?.min !== undefined && read < within.min) return;
      if (within?.max !== undefined && read > within.max) read = within.max;
      if (read === reported.current) return;
      reported.current = read;
      onChange(read);
    },
    settle: (kept = feet) => setText(textOf(kept)),
  };
}
