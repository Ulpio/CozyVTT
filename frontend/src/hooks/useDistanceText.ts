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

export function useDistanceText(feet: number | null | undefined, onChange: (feet: number) => void, squares = false): DistanceText {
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
      const read = shownToFeet(Number(next), squares);
      if (read === reported.current) return;
      reported.current = read;
      onChange(read);
    },
    settle: (kept = feet) => setText(textOf(kept)),
  };
}
